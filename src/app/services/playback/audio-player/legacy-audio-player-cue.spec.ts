import { MathExtensions } from '../../../common/math-extensions';
import { SettingsMock } from '../../../testing/settings-mock';
import { TrackModel } from '../../track/track-model';
import { DecodedAudioSource } from '../decoded-audio-source';
import { LegacyAudioPlayer } from './legacy-audio-player';

jest.mock('./audio-equalizer', () => ({ AudioEqualizer: jest.fn(() => ({ input: {}, output: { connect: jest.fn() } })) }));

// Songs of a CUE sheet are ranges of one album file, whose path is /music/album.flac|3 for the third one.
describe('LegacyAudioPlayer with CUE tracks', () => {
    /** Opens files when the test says so. As in a browser, pause() rejects a play() that is still pending. */
    class FakeAudio {
        public static all: FakeAudio[] = [];
        public src: string = '';
        public currentTime: number = 0;
        public duration: number = 1000;
        public readyState: number = 0;
        public paused: boolean = true;
        public error: { code: number; message: string } | null = null;
        public onended: (() => void) | undefined;
        public setSinkId = jest.fn();
        public load = jest.fn();
        private listeners: Map<string, Set<() => void>> = new Map();
        private pendingPlays: { resolve: () => void; reject: (e: unknown) => void }[] = [];

        public play = jest.fn(() => {
            this.paused = false;

            return this.readyState >= 3
                ? Promise.resolve()
                : new Promise<void>((resolve, reject) => this.pendingPlays.push({ resolve, reject }));
        });
        public pause = jest.fn(() => {
            this.paused = true;
            this.settlePlays((x) => x.reject(new DOMException('interrupted', 'AbortError')));
        });

        public constructor() {
            FakeAudio.all.push(this);
        }

        public getAttribute(): string | null {
            return this.src === '' ? null : this.src;
        }
        public removeAttribute(): void {
            this.src = '';
            this.readyState = 0;
            this.error = null;
            this.currentTime = 0;
            this.emit('abort');
        }
        public addEventListener(name: string, listener: () => void): void {
            this.listeners.set(name, (this.listeners.get(name) ?? new Set()).add(listener));
        }
        public removeEventListener(name: string, listener: () => void): void {
            this.listeners.get(name)?.delete(listener);
        }
        public get numberOfListeners(): number {
            return [...this.listeners.values()].reduce((sum, x) => sum + x.size, 0);
        }
        public emit(name: string): void {
            [...(this.listeners.get(name) ?? [])].forEach((x) => x());
        }
        public open(): void {
            this.readyState = 4;
            this.error = null;
            this.emit('loadedmetadata');
            this.settlePlays((x) => x.resolve());
        }
        public fail(code: number = 4): void {
            this.error = { code, message: 'broken' };
            this.emit('error');
        }
        public rejectPlays(e: unknown): void {
            this.settlePlays((x) => x.reject(e));
        }
        private settlePlays(settle: (x: { resolve: () => void; reject: (e: unknown) => void }) => void): void {
            this.pendingPlays.splice(0).forEach(settle);
        }
    }

    const originalGlobals = { AudioContext: globalThis.AudioContext, Audio: globalThis.Audio };
    let connections: number;
    let player: LegacyAudioPlayer;
    let finished: number;
    let failed: string[];

    const cue = (number: number, file: string = '/music/album.flac'): TrackModel =>
        ({
            path: `${file}|${number}`,
            audioPath: file,
            isCueTrack: true,
            cueStartSeconds: (number - 1) * 100,
            cueEndSeconds: number * 100,
        }) as TrackModel;
    const normal = (path: string): TrackModel => ({ path, audioPath: path, isCueTrack: false }) as TrackModel;
    const current = (): FakeAudio => player.getAudio() as unknown as FakeAudio;
    const flushAsync = (): Promise<void> => jest.advanceTimersByTimeAsync(0);
    const playOpenedAsync = async (track: TrackModel): Promise<void> => {
        const playing: Promise<void> = player.playAsync(track);
        current().open();
        await playing;
    };

    beforeEach(() => {
        jest.useFakeTimers();
        FakeAudio.all = [];
        connections = 0;
        Object.assign(globalThis, {
            Audio: FakeAudio,
            AudioContext: jest.fn(() => ({
                createAnalyser: () => ({ connect: jest.fn() }),
                createMediaElementSource: () => {
                    connections++;
                    return { connect: jest.fn() };
                },
                setSinkId: jest.fn().mockResolvedValue(undefined),
            })),
        });
        player = new LegacyAudioPlayer(
            new MathExtensions(),
            { register: jest.fn() } as never,
            { error: jest.fn(), warn: jest.fn() } as never,
            new SettingsMock(),
        );
        finished = 0;
        failed = [];
        player.playbackFinished$.subscribe(() => finished++);
        player.playbackFailed$.subscribe((path) => failed.push(path));
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
        Object.assign(globalThis, originalGlobals);
    });

    it('should open the album file itself, never the path of the song, and never read all of it into memory', async () => {
        const resolve = jest.spyOn(DecodedAudioSource, 'resolveAsync');

        await playOpenedAsync(cue(3));

        expect(current().src).toEqual('file:////music/album.flac');
        expect([current().currentTime, player.progressSeconds, player.totalSeconds]).toEqual([200, 0, 100]);
        expect(resolve).not.toHaveBeenCalled();
    });

    it('should play all albums and songs with the same 2 audio elements, each connected once', async () => {
        for (let i = 0; i < 6; i++) {
            await playOpenedAsync(cue(1, `/music/album${i}.flac`));
            await playOpenedAsync(normal(`/music/${i}.ogg`));
        }

        expect([FakeAudio.all.length, connections]).toEqual([2, 2]);
        expect(FakeAudio.all.map((x) => x.numberOfListeners)).toEqual([0, 0]);
    });

    it('should go on with the next range of the same file without a seek or a new element', async () => {
        await playOpenedAsync(cue(1));
        const audio: FakeAudio = current();
        audio.play.mockClear();
        audio.currentTime = 100.02;
        await jest.advanceTimersByTimeAsync(50);
        expect(finished).toBe(1);

        await player.playAsync(cue(2));

        expect(current()).toBe(audio);
        expect([audio.currentTime, audio.paused, audio.play.mock.calls.length]).toEqual([100.02, false, 0]);
        await jest.advanceTimersByTimeAsync(5000);
        expect([finished, audio.paused]).toEqual([1, false]);
    });

    it('should show positions of a normal song from its own start after a CUE song', async () => {
        await playOpenedAsync(cue(3));
        await playOpenedAsync(normal('/music/b.ogg'));
        await player.skipToSecondsAsync(12);

        expect([current().currentTime, player.progressSeconds, player.totalSeconds]).toEqual([12, 12, 1000]);
        await jest.advanceTimersByTimeAsync(5000);
        expect([finished, current().paused]).toEqual([0, false]);
    });

    it('should start paused at the restored position, not play by itself, and play from there', async () => {
        const restoring: Promise<void> = player.startPausedAsync(cue(3), 42);
        current().open();
        await restoring;
        await jest.advanceTimersByTimeAsync(5000);

        expect([player.isPaused, current().paused, current().currentTime, player.progressSeconds]).toEqual([true, true, 242, 42]);

        await player.resumeAsync();
        expect([player.isPaused, current().paused, current().currentTime]).toEqual([false, false, 242]);
    });

    it('should not start by itself after a restored song was followed by another', async () => {
        const restoring: Promise<void> = player.startPausedAsync(cue(3), 42);
        await playOpenedAsync(cue(1, '/music/other.flac'));
        await restoring;

        expect([player.isPaused, current().paused, current().currentTime]).toEqual([false, false, 0]);
    });

    it('should stay paused when paused while the album file is still being opened, and keep a seek', async () => {
        const playing: Promise<void> = player.playAsync(cue(2));
        player.pause();
        await player.skipToSecondsAsync(30);
        current().open();
        await playing;

        expect([player.isPaused, current().paused, current().currentTime, failed]).toEqual([true, true, 130, []]);
    });

    it('should play when resumed while the album file is still being opened', async () => {
        const playing: Promise<void> = player.playAsync(cue(2));
        player.pause();
        await player.resumeAsync();
        current().open();
        await playing;

        expect([player.isPaused, current().paused]).toEqual([false, false]);
    });

    it('should play the song clicked last when several of an album are clicked while its file is being opened', async () => {
        const clicks: Promise<void>[] = [1, 2, 5, 3].map((x) => player.playAsync(cue(x)));
        current().open();
        await Promise.all(clicks);

        expect([current().currentTime, current().paused, failed]).toEqual([200, false, []]);
    });

    it('should try the audio protocol once, also when another song of the album was clicked meanwhile, then fail once', async () => {
        const first: Promise<void> = player.playAsync(cue(1));
        const second: Promise<void> = player.playAsync(cue(2));
        current().fail();
        await flushAsync();
        expect(current().src).toEqual('dopamine-audio://audio/?path=%2Fmusic%2Falbum.flac');
        expect(failed).toEqual([]);

        current().fail();
        await Promise.all([first, second]);
        expect(failed).toEqual(['/music/album.flac']);
    });

    it('should open the file again after it failed (the network share is back)', async () => {
        const failing: Promise<void> = player.playAsync(cue(1));
        current().fail(2);
        await failing;
        expect(failed.length).toBe(1);

        await playOpenedAsync(cue(1));

        expect([failed.length, current().paused, current().src]).toEqual([1, false, 'file:////music/album.flac']);
    });

    it('should open the file again for the next song when the connection to it was lost', async () => {
        await playOpenedAsync(cue(1));
        const lost: FakeAudio = current();
        lost.fail(2);

        await playOpenedAsync(cue(2));

        expect(current()).not.toBe(lost);
        expect([current().currentTime, current().paused, failed]).toEqual([100, false, []]);
    });

    it('should report a failure of the song clicked last, although the song clicked before it started the file', async () => {
        const first: Promise<void> = player.playAsync(cue(1));
        current().readyState = 1;
        current().emit('loadedmetadata');
        await flushAsync();
        const second: Promise<void> = player.playAsync(cue(2));
        await flushAsync();

        current().rejectPlays(new Error('The file is damaged'));
        await Promise.all([first, second]);

        expect(failed).toEqual(['/music/album.flac']);
    });

    it.each(['stop', 'another song'])('should not report a failure or play after %s while the file is being opened', async (what) => {
        const playing: Promise<void> = player.playAsync(cue(1));
        const opening: FakeAudio = current();

        if (what === 'stop') {
            player.stop();
            opening.fail(2);
        } else {
            await playOpenedAsync(normal('/music/b.ogg'));
        }
        await playing;

        expect([failed, opening.paused, opening.numberOfListeners]).toEqual([[], true, 0]);
    });

    it('should not mistake the late event of an earlier release for a failure', async () => {
        await playOpenedAsync(cue(1, '/music/a.flac'));
        await playOpenedAsync(cue(1, '/music/b.flac'));
        const playing: Promise<void> = player.playAsync(cue(1, '/music/c.flac'));
        current().emit('abort');
        current().open();
        await playing;

        expect([failed, current().paused]).toEqual([[], false]);
    });

    it('should not run into the next song when nothing takes over at the end', async () => {
        await playOpenedAsync(cue(1));
        current().currentTime = 100;
        await jest.advanceTimersByTimeAsync(1200);

        expect([finished, current().paused]).toEqual([1, true]);
    });

    it('should not report a failure when stopping interrupts the start of a song while the next one is still decoding', async () => {
        let decoded: (url: string) => void = () => {};
        jest.spyOn(DecodedAudioSource, 'resolveAsync').mockReturnValue(new Promise((resolve) => (decoded = resolve)));
        const interrupted: Promise<void> = player.playAsync(normal('/music/a.ogg'));

        player.stop();
        const next: Promise<void> = player.playAsync(normal('/music/b.flac'));
        await interrupted;
        expect(failed).toEqual([]);

        decoded('blob:b');
        await flushAsync();
        current().open();
        await next;
        expect([failed, current().src, current().paused]).toEqual([[], 'blob:b', false]);
    });

    it('should keep a seek when a song is paused while it is still decoding', async () => {
        let decoded: (url: string) => void = () => {};
        jest.spyOn(DecodedAudioSource, 'resolveAsync').mockReturnValue(new Promise((resolve) => (decoded = resolve)));
        const playing: Promise<void> = player.playAsync(normal('/music/b.flac'));
        await player.skipToSecondsAsync(60);
        player.pause();

        decoded('blob:b');
        await playing;

        expect([current().src, current().currentTime, current().paused]).toEqual(['blob:b', 60, true]);
    });
});
