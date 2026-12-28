import fetch from 'node-fetch';
import { SettingsMock } from '../../../testing/settings-mock';
import { SensitiveInformation } from '../../application/sensitive-information';
import { DateTime } from '../../date-time';
import { Logger } from '../../logger';
import { LastfmApi } from './lastfm.api';

jest.mock('node-fetch', () => ({ __esModule: true, default: jest.fn() }));

// Requests to Last.fm tell what the user listens to, and carry the session key: they must be encrypted.
describe('LastfmApi', () => {
    const fetchMock = fetch as unknown as jest.Mock;
    const hostile = 'http://evil.example/?a=b&method=x#ñ 音楽';
    const warn = jest.fn();
    let api: LastfmApi;

    beforeEach(() => {
        fetchMock.mockReset();
        warn.mockReset();
        respond(false, 503, () => Promise.reject(new Error('Not JSON')));
        const settings = new SettingsMock();
        settings.lastFmApiKey = 'own-key';
        api = new LastfmApi(new DateTime(), settings, { warn } as unknown as Logger);
    });

    function respond(ok: boolean, status: number, json: () => Promise<unknown>): void {
        fetchMock.mockResolvedValue({ ok, status, statusText: 'Status text', json });
    }

    const requests: [string, () => Promise<unknown>][] = [
        ['auth.getMobileSession', () => api.getMobileSessionAsync('user', 'password')],
        ['artist.getInfo', () => api.getArtistInfoAsync(hostile, true, 'en')],
        ['artist.getSimilar', () => api.getSimilarArtistsAsync(hostile, true)],
        ['album.getInfo', () => api.getAlbumInfoAsync(hostile, hostile, true, 'en')],
        ['track.scrobble', () => api.scrobbleTrackAsync('key', hostile, hostile, hostile, new Date())],
        ['track.updateNowPlaying', () => api.updateTrackNowPlayingAsync('key', hostile, hostile, hostile, 100)],
        ['track.love', () => api.loveTrackAsync('key', hostile, hostile)],
        ['track.unlove', () => api.unloveTrackAsync('key', hostile, hostile)],
    ];

    it.each(requests)('should send %s encrypted, to Last.fm only', async (method, request) => {
        await request();

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const url = new URL(fetchMock.mock.calls[0][0] as string);
        expect(url.origin).toBe('https://ws.audioscrobbler.com');
        expect(url.searchParams.getAll('method')).toEqual([method]);
        expect(url.searchParams.has('sk')).toBe(false);
        expect(url.searchParams.has('password')).toBe(false);
    });

    it.each(requests)('should not try %s again without encryption when the connection fails', async (_, request) => {
        fetchMock.mockRejectedValue(Object.assign(new Error('certificate has expired'), { code: 'CERT_HAS_EXPIRED' }));

        await expect(request()).rejects.toThrow(/CERT_HAS_EXPIRED|certificate has expired/);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    // Fetch errors have the whole url in their message, and the callers write them to the log.
    it.each(['the request fails', 'the answer is not JSON'])('should not give the API key away in the error when %s', async (when) => {
        fetchMock.mockImplementation((url: string) => {
            const error = Object.assign(new Error(`request to ${url} failed`), { type: 'system' });
            return when === 'the request fails' ? Promise.reject(error) : Promise.resolve({ ok: true, json: () => Promise.reject(error) });
        });

        const error: Error = await api.getArtistInfoAsync('artist', true, 'en').then(
            () => new Error('should have failed'),
            (e: Error) => e,
        );

        expect(error.message).toBe("Last.fm request 'artist.getInfo' failed (system)");
        expect(error.stack).not.toContain('api_key');
    });

    it('should not give the session key away in the error when the answer to signing in is broken', async () => {
        fetchMock.mockResolvedValue({ ok: true, json: () => Promise.resolve().then(() => JSON.parse('{"key":SECRET}') as unknown) });

        const error: Error = await api.getMobileSessionAsync('user', 'password').then(
            () => new Error('should have failed'),
            (e: Error) => e,
        );

        expect(error.message).toBe("Last.fm request 'auth.getMobileSession' failed (SyntaxError)");
        expect(error.stack).not.toContain('SECRET');
    });

    // The app is built with the browser version of node-fetch: only an abort signal works there, a 'timeout' option is ignored.
    it.each(requests)('should give up on %s when Last.fm does not answer', async (method, request) => {
        const controller = new AbortController();
        const timeout = jest.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
        fetchMock.mockImplementation(
            (_: string, options: { signal: AbortSignal }) =>
                new Promise((_resolve, reject) =>
                    options.signal.addEventListener('abort', () => reject(new DOMException('signal timed out', 'TimeoutError'))),
                ),
        );

        try {
            const pending = request();
            controller.abort();

            await expect(pending).rejects.toThrow(`Last.fm request '${method}' failed (TimeoutError)`);
            expect(timeout).toHaveBeenCalledWith(10000);
        } finally {
            timeout.mockRestore();
        }
    });

    it('should only return encrypted image addresses', async () => {
        const image = [
            { size: 'large', '#text': 'http://lastfm.example/a.jpg' },
            { size: 'mega', '#text': 'file:///etc/passwd' },
        ];
        fetchMock.mockResolvedValue({ ok: true, json: () => Promise.resolve({ album: { image } }) });

        const album = await api.getAlbumInfoAsync('artist', 'album', true, 'en');

        expect([album.imageMega, album.largestImage()]).toEqual(['', 'https://lastfm.example/a.jpg']);
    });

    it('should look up artists and albums with the key of the user, and scrobble with our own', async () => {
        for (const [method, request] of requests) {
            fetchMock.mockClear();
            await request();

            const url = new URL(fetchMock.mock.calls[0][0] as string);
            const body = (fetchMock.mock.calls[0][1] as { body?: URLSearchParams }).body;
            const isLookup: boolean = /\.get(Info|Similar)$/.test(method);
            expect((isLookup ? url.searchParams : body!).get('api_key')).toBe(isLookup ? 'own-key' : SensitiveInformation.lastfmApiKey);
        }
    });

    describe('logging', () => {
        const messages = (): string[] => warn.mock.calls.map((x) => x[0] as string);

        it('should log a failed request whose body is not JSON', async () => {
            await api.getArtistInfoAsync('Artist', true, 'EN');

            expect(messages()).toEqual(["Request 'artist.getInfo' failed with HTTP status 503 (Status text)."]);
        });

        it('should log the Last.fm error of a failed request', async () => {
            const message = 'Pro Required - The owner of this API key must have an active Pro subscription to call this method';
            respond(false, 403, () => Promise.resolve({ error: 33, message }));

            await api.getAlbumInfoAsync('Artist', 'Album', false, 'EN');

            expect(messages()).toEqual([`Request 'album.getInfo' failed with HTTP status 403 (Status text). Last.fm error 33: ${message}`]);
        });

        it('should log a Last.fm error returned with a successful status', async () => {
            respond(true, 200, () => Promise.resolve({ error: 10, message: 'Invalid API key' }));

            expect(await api.scrobbleTrackAsync('session', 'Artist', 'Title', '', new Date())).toBe(false);

            expect(messages()).toEqual([
                "Request 'track.scrobble' failed with HTTP status 200 (Status text). Last.fm error 10: Invalid API key",
            ]);
        });

        it('should not log a successful request', async () => {
            respond(true, 200, () => Promise.resolve({ session: { key: 'key' } }));

            expect(await api.getMobileSessionAsync('user', 'password')).toBe('key');

            expect(warn).not.toHaveBeenCalled();
        });

        // What Last.fm answers is text from outside.
        it('should not write keys, passwords, extra lines or endless text to the log when the answer repeats them', async () => {
            respond(false, 403, () => Promise.resolve({ error: 4, message: `own-key my.user pass+word\n[fake] line ${'x'.repeat(5000)}` }));

            await api.getArtistInfoAsync('Artist', true, 'EN');
            await api.getMobileSessionAsync('my.user', 'pass+word');

            expect(messages()).toHaveLength(2);
            expect(messages()[0]).not.toContain('own-key');
            expect(messages()[1]).toContain('own-key *** *** [fake] line');
            messages().forEach((x) => expect(x.length).toBeLessThan(400));
        });

        it.each([null, 'text', { error: {} }, { error: 1 }, []])('should survive an odd error answer: %j', async (answer) => {
            respond(false, 500, () => Promise.resolve(answer));

            expect((await api.getArtistInfoAsync('Artist', true, 'EN')).name).toBeUndefined();
            expect(messages()).toHaveLength(1);
        });
    });

    describe('getSimilarArtistsAsync', () => {
        async function readAsync(similarartists: unknown): Promise<string[][]> {
            respond(true, 200, () => Promise.resolve({ similarartists }));

            return (await api.getSimilarArtistsAsync('Artist', true)).map((x) => [x.name, x.url, x.musicBrainzId]);
        }

        const answer = (url: string): object => ({ name: 'Similar', url, mbid: 'id' });

        it('should read similar artists', async () => {
            expect(await readAsync({ artist: [answer('https://www.last.fm/music/Similar')] })).toEqual([
                ['Similar', 'https://www.last.fm/music/Similar', 'id'],
            ]);
        });

        // A click opens this address, and the system decides with which program.
        it.each(['file:///etc/passwd', 'smb://evil.example/x', 'javascript:alert(1)', 'ms-settings:'])(
            'should not pass on an address that is not a web page: %s',
            async (url) => {
                expect(await readAsync({ artist: [answer(url)] })).toEqual([['Similar', '', 'id']]);
            },
        );

        it('should accept one artist that is not in a list, or none', async () => {
            expect(await readAsync({ artist: answer('http://www.last.fm/a') })).toEqual([['Similar', 'https://www.last.fm/a', 'id']]);
            expect(await readAsync({ artist: [] })).toEqual([]);
            expect(await readAsync({})).toEqual([]);
            expect(await readAsync(undefined)).toEqual([]);
        });
    });
});
