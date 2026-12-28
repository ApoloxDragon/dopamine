import { Constants } from '../application/constants';
import { MediaSessionProxy } from './media-session-proxy';

describe('MediaSessionProxy', () => {
    const originalAudio: typeof Audio = globalThis.Audio;
    let mediaSession: { metadata: MediaMetadataInit | null };
    let proxy: MediaSessionProxy;

    beforeEach(() => {
        mediaSession = { metadata: null };
        Object.defineProperty(window.navigator, 'mediaSession', { value: mediaSession, configurable: true });
        (globalThis as any).MediaMetadata = class {
            public constructor(init: MediaMetadataInit) {
                Object.assign(this, init);
            }
        };
        URL.createObjectURL = () => 'blob:silence';

        proxy = new MediaSessionProxy();
    });

    afterEach(() => {
        globalThis.Audio = originalAudio;
        delete (window.navigator as any).mediaSession;
        delete (globalThis as any).MediaMetadata;
        delete (URL as any).createObjectURL;
    });

    describe('setMetadata', () => {
        it('should set the texts and the cover', () => {
            proxy.setMetadata('title1', 'artist1', 'album1', 'data:image/jpg;base64,AAAA');

            expect(mediaSession.metadata).toEqual({
                title: 'title1',
                artist: 'artist1',
                album: 'album1',
                artwork: [{ src: 'data:image/jpg;base64,AAAA' }],
            });
        });

        it('should set the texts without a cover while the cover is not known yet', () => {
            proxy.setMetadata('title1', 'artist1', 'album1', '');

            expect(mediaSession.metadata).toMatchObject({ title: 'title1', artwork: [] });
        });
    });

    describe('clearMetadata', () => {
        it.each([
            [undefined, Constants.emptyImage],
            ['data:logo', 'data:logo'],
        ])('should clear the texts and replace the cover (%s)', (logo, expected) => {
            proxy.setMetadata('title1', 'artist1', 'album1', 'data:image/jpg;base64,AAAA');

            proxy.clearMetadata(logo);

            expect(mediaSession.metadata).toEqual({ title: '', artist: '', album: '', artwork: [{ src: expected }] });
        });
    });

    describe('keepAliveAsync', () => {
        it('should play and pause the same silent audio each time', async () => {
            const audio = { play: jest.fn().mockResolvedValue(undefined), pause: jest.fn() };
            globalThis.Audio = jest.fn(() => audio) as any;

            await proxy.keepAliveAsync();
            await proxy.keepAliveAsync();

            expect(globalThis.Audio).toHaveBeenCalledTimes(1);
            expect([audio.play.mock.calls.length, audio.pause.mock.calls.length]).toEqual([2, 2]);
        });

        it('should not throw when the audio cannot be played', async () => {
            globalThis.Audio = jest.fn(() => ({ play: jest.fn().mockRejectedValue(new Error('no device')), pause: jest.fn() })) as any;

            await expect(proxy.keepAliveAsync()).resolves.toBeUndefined();
        });
    });
});
