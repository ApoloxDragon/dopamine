import { CrossfadeAudioPlayer } from './crossfade-audio-player';
import { MathExtensions } from '../../../common/math-extensions';
import { SettingsBase } from '../../../common/settings/settings.base';
import { EqualizerServiceBase } from '../../equalizer/equalizer.service.base';
import { Logger } from '../../../common/logger';
import { TrackModel } from '../../track/track-model';
import { DecodedAudioSource } from '../decoded-audio-source';

// The end of a song is what starts the next one, repeats it, counts it and scrobbles it. The player has two <audio> elements
// that swap roles with every crossfade, and the end must be noticed on whichever one is playing.
describe('CrossfadeAudioPlayer', () => {
    class FakeAudio {
        public static all: FakeAudio[] = [];
        public src: string = '';
        public currentTime: number = 0;
        public duration: number = 100;
        public ended: boolean = false;
        public onended: (() => void) | undefined;
        public play = jest.fn(() => Promise.resolve());
        public pause = jest.fn();
        public load = jest.fn();

        public constructor() {
            FakeAudio.all.push(this);
        }
    }

    class FakeGainValue {
        public value: number = 1;
        public scheduled: number = 0;
        public setValueAtTime = (): number => this.scheduled++;
        public linearRampToValueAtTime = (): number => this.scheduled++;
        public cancelScheduledValues = (): number => (this.scheduled = 0);
    }

    // Answers every property and call, so the audio graph can be built without a sound card.
    const node = (): unknown =>
        new Proxy(function () {}, {
            get: (_, name) => (name === 'then' ? undefined : name === 'value' || name === 'currentTime' ? 0 : node()),
            set: () => true,
            apply: () => node(),
        });

    const globals = globalThis as unknown as Record<string, unknown>;
    const original = { Audio: globals.Audio, AudioContext: globals.AudioContext };
    let finished: number;
    let started: TrackModel[];
    let player: CrossfadeAudioPlayer;
    let gains: FakeGainValue[];
    let logError: jest.Mock;

    const track = (path: string): TrackModel => ({ path }) as TrackModel;

    const crossfadeTo = async (next: TrackModel, from: FakeAudio): Promise<void> => {
        player.preloadNext(next);
        from.currentTime = from.duration - 1;
        await jest.advanceTimersByTimeAsync(500);
        await jest.advanceTimersByTimeAsync(5000);
    };

    beforeEach(async () => {
        jest.useFakeTimers();
        // The files don't exist.
        jest.spyOn(DecodedAudioSource, 'resolveAsync').mockImplementation((url: string) => Promise.resolve(url));
        FakeAudio.all = [];
        globals.Audio = FakeAudio;
        globals.AudioContext = function () {
            return new Proxy({} as Record<string, unknown>, {
                get: (_, name) => {
                    if (name !== 'createGain') {
                        return name === 'currentTime' ? 0 : node();
                    }

                    return () => {
                        const gain = new FakeGainValue();
                        gains.push(gain);
                        return { gain, connect: jest.fn(), disconnect: jest.fn() };
                    };
                },
            });
        };
        gains = [];
        logError = jest.fn();
        player = new CrossfadeAudioPlayer(
            new MathExtensions(),
            { crossfadeDuration: 5, preferredAudioOutputDeviceId: '' } as SettingsBase,
            { register: jest.fn() } as unknown as EqualizerServiceBase,
            { error: logError } as unknown as Logger,
        );
        finished = 0;
        started = [];
        player.playbackFinished$.subscribe(() => finished++);
        player.playingPreloadedTrack$.subscribe((x) => started.push(x));
        await player.playAsync(track('/music/a.flac'));
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
        Object.assign(globals, original);
    });

    it('should notice the end of a song without a crossfade', () => {
        FakeAudio.all[0].onended?.();

        expect(finished).toBe(1);
    });

    it('should keep the source of the current song, however often the next one changes', async () => {
        const resolve = jest.mocked(DecodedAudioSource.resolveAsync);
        resolve.mockClear();
        await crossfadeTo(track('/music/b.flac'), FakeAudio.all[0]);
        player.preloadNext(track('/music/c.flac'));

        expect(resolve.mock.calls).toEqual([
            ['file:////music/b.flac', 'file:////music/a.flac'],
            ['file:////music/c.flac', 'file:////music/b.flac'],
        ]);
    });

    it('should notice the end of a song that came in with a crossfade (repeat one, or the last song of the list)', async () => {
        const [first, second] = FakeAudio.all;
        const next = track('/music/b.flac');

        await crossfadeTo(next, first);
        expect([started, finished]).toEqual([[next], 0]);

        second.onended?.();
        expect(finished).toBe(1);
    });

    it('should keep noticing it after every further crossfade, once per song', async () => {
        const [first, second] = FakeAudio.all;
        await crossfadeTo(track('/music/b.flac'), first);
        await crossfadeTo(track('/music/c.flac'), second);

        second.onended?.();
        expect(finished).toBe(0);

        first.onended?.();
        expect(finished).toBe(1);
    });

    describe('when the crossfade does not go as planned', () => {
        const next = track('/music/b.flac');
        let first: FakeAudio;
        let second: FakeAudio;

        // A play() that stays pending until the test settles it. As in a browser, pause() rejects it.
        const pendingPlay = (audio: FakeAudio): { resolve: () => void; reject: (e: unknown) => void } => {
            const pending = { resolve: (): void => {}, reject: (_: unknown): void => {} };
            audio.play.mockImplementationOnce(
                () =>
                    new Promise<void>((resolve, reject) => {
                        pending.resolve = resolve;
                        pending.reject = reject;
                    }),
            );
            return pending;
        };

        const startCrossfade = async (): Promise<void> => {
            player.preloadNext(next);
            first.currentTime = first.duration - 1;
            await jest.advanceTimersByTimeAsync(500);
            expect(second.play).toHaveBeenCalledTimes(1);
        };

        const abortError = (): DOMException => new DOMException('interrupted', 'AbortError');

        beforeEach(() => {
            [first, second] = FakeAudio.all;
        });

        it('should let the current song play to its end and report it once when the next one cannot start', async () => {
            second.play.mockRejectedValueOnce(new Error('EHOSTDOWN'));
            first.pause.mockClear();
            await startCrossfade();

            expect(finished).toBe(0);
            expect(first.pause).not.toHaveBeenCalled();
            expect(logError).toHaveBeenCalledTimes(1);

            first.onended?.();
            await jest.advanceTimersByTimeAsync(20000);

            expect([finished, started]).toEqual([1, []]);
            expect(second.play).toHaveBeenCalledTimes(1);
        });

        it('should not crossfade into the failed song again when nothing new was preloaded (last song of the list)', async () => {
            second.play.mockRejectedValueOnce(new Error('EHOSTDOWN'));
            await startCrossfade();
            first.onended?.();

            await player.playAsync(next);
            first.currentTime = first.duration - 1;
            await jest.advanceTimersByTimeAsync(10000);

            expect(second.play).toHaveBeenCalledTimes(1);
            expect(started).toEqual([]);
        });

        it.each(['resolves', 'rejects'])(
            'should report the end once when it comes while the next song starts, which then %s',
            async (how) => {
                const pending = pendingPlay(second);
                await startCrossfade();

                first.onended?.();
                expect(finished).toBe(1);

                if (how === 'resolves') {
                    pending.resolve();
                } else {
                    pending.reject(new Error('EHOSTDOWN'));
                }
                await jest.advanceTimersByTimeAsync(20000);

                expect([finished, started]).toEqual([1, []]);
                expect(second.pause).toHaveBeenCalled();
            },
        );

        it.each(['stop', 'playAsync'])('should ignore a next song that starts after %s', async (what) => {
            const pending = pendingPlay(second);
            await startCrossfade();

            if (what === 'stop') {
                player.stop();
            } else {
                await player.playAsync(track('/music/z.flac'));
            }
            pending.resolve();
            await jest.advanceTimersByTimeAsync(20000);

            expect([finished, started]).toEqual([0, []]);
            expect(player.getAudio()).toBe(first);
        });

        it('should not report an error when stopping interrupts the start of the next song', async () => {
            const pending = pendingPlay(second);
            await startCrossfade();

            player.stop();
            pending.reject(abortError());
            await jest.advanceTimersByTimeAsync(0);

            expect(logError).not.toHaveBeenCalled();
        });

        it('should not let an old failed start disturb a newer crossfade', async () => {
            const pending = pendingPlay(second);
            await startCrossfade();
            await player.playAsync(track('/music/z.flac'));
            const other = track('/music/y.flac');
            player.preloadNext(other);
            first.currentTime = first.duration - 1;
            await jest.advanceTimersByTimeAsync(500);

            pending.reject(abortError());
            await jest.advanceTimersByTimeAsync(5000);

            expect(started).toEqual([other]);
            expect(player.getAudio()).toBe(second);
        });

        it.each(['stop', 'playAsync'])(
            'should not swap or announce a song when %s comes during the fade, nor stay silent',
            async (what) => {
                await startCrossfade();
                const [currentGain, nextGain] = gains.slice(-2);
                expect(currentGain.scheduled).toBe(2);

                if (what === 'stop') {
                    player.stop();
                } else {
                    await player.playAsync(track('/music/z.flac'));
                }
                await jest.advanceTimersByTimeAsync(20000);

                expect([finished, started]).toEqual([0, []]);
                expect(player.getAudio()).toBe(first);
                expect([currentGain.value, currentGain.scheduled]).toEqual([1, 0]);
                expect([nextGain.value, nextGain.scheduled]).toEqual([0, 0]);

                first.onended?.();
                expect(finished).toBe(1);
            },
        );

        it.each(['while the next song starts', 'during the fade'])(
            'should wait when paused %s, and crossfade after resuming',
            async (when) => {
                const pending = when === 'during the fade' ? undefined : pendingPlay(second);
                await startCrossfade();

                player.pause();
                pending?.reject(abortError());
                await jest.advanceTimersByTimeAsync(20000);

                expect([finished, started]).toEqual([0, []]);
                expect(second.play).toHaveBeenCalledTimes(1);
                expect(logError).not.toHaveBeenCalled();

                await player.resumeAsync();
                await jest.advanceTimersByTimeAsync(5500);

                expect(started).toEqual([next]);
                expect(player.getAudio()).toBe(second);
            },
        );

        it('should go on with the next song when paused during the fade after the current one ended', async () => {
            await startCrossfade();
            first.ended = true;
            first.onended?.();
            first.play.mockClear();
            player.pause();
            await jest.advanceTimersByTimeAsync(20000);
            expect([finished, started]).toEqual([0, []]);

            await player.resumeAsync();

            expect([finished, started]).toEqual([0, [next]]);
            expect(player.getAudio()).toBe(second);
            expect(player.isPaused).toBe(false);
            expect(first.play).not.toHaveBeenCalled();
        });

        it('should not crossfade from the last song into what was preloaded for the song before it', async () => {
            player.preloadNext(next);
            await player.playAsync(track('/music/last.flac'));
            first.currentTime = first.duration - 1;
            await jest.advanceTimersByTimeAsync(20000);

            expect(second.play).not.toHaveBeenCalled();
            first.onended?.();
            expect([finished, started]).toEqual([1, []]);
        });

        it('should report the end of a next song that is shorter than the crossfade, once', async () => {
            await startCrossfade();
            second.ended = true;
            second.onended?.();
            expect(finished).toBe(0);
            await jest.advanceTimersByTimeAsync(20000);

            expect([finished, started]).toEqual([1, [next]]);
        });

        it.each(['stop', 'playAsync'])('should not report that end when %s comes as an answer to the new song', async (what) => {
            player.playingPreloadedTrack$.subscribe(() => {
                if (what === 'stop') {
                    player.stop();
                } else {
                    void player.playAsync(track('/music/a.flac'));
                }
            });
            await startCrossfade();
            second.ended = true;
            await jest.advanceTimersByTimeAsync(5000);

            expect([finished, started]).toEqual([0, [next]]);
            expect(jest.getTimerCount()).toBe(what === 'stop' ? 0 : 1);
        });

        it.each(['while the next song starts', 'during the fade'])(
            'should stay with the current song when seeking back %s, and crossfade at its end',
            async (when) => {
                const pending = when === 'during the fade' ? undefined : pendingPlay(second);
                await startCrossfade();
                const [currentGain, nextGain] = gains.slice(-2);
                second.pause.mockClear();

                await player.skipToSecondsAsync(10);
                pending?.resolve();
                await jest.advanceTimersByTimeAsync(20000);

                expect([finished, started, first.currentTime]).toEqual([0, [], 10]);
                expect(second.pause).toHaveBeenCalled();
                expect([currentGain.value, currentGain.scheduled, nextGain.value]).toEqual([1, 0, 0]);

                first.currentTime = first.duration - 1;
                await jest.advanceTimersByTimeAsync(5500);
                expect(started).toEqual([next]);
            },
        );

        it.each([false, true])(
            'should play again when seeking back after the current song ended in the fade (paused: %p)',
            async (paused) => {
                await startCrossfade();
                first.ended = true;
                first.play.mockClear();

                if (paused) {
                    player.pause();
                }
                await player.skipToSecondsAsync(10);
                await jest.advanceTimersByTimeAsync(20000);

                expect(first.play).toHaveBeenCalledTimes(paused ? 0 : 1);
                expect(started).toEqual([]);
            },
        );

        it('should go on with the next song when seeking to the end after the current one ended', async () => {
            await startCrossfade();
            first.ended = true;
            first.play.mockClear();

            await player.skipToSecondsAsync(first.duration);
            await jest.advanceTimersByTimeAsync(5000);

            expect(first.play).not.toHaveBeenCalled();
            expect([finished, started]).toEqual([0, [next]]);
        });

        describe('and the queue, shuffle or loop mode changes', () => {
            const other = track('/music/other.flac');

            it.each([undefined, other])('should not go on with the old next song while it is still starting (new one: %p)', async (chosen) => {
                const pending = pendingPlay(second);
                await startCrossfade();

                player.preloadNext(chosen);
                pending.resolve();
                await jest.advanceTimersByTimeAsync(20000);

                expect(started).toEqual(chosen === undefined ? [] : [other]);
                expect(logError).not.toHaveBeenCalled();

                if (chosen === undefined) {
                    expect(player.getAudio()).toBe(first);
                    first.onended?.();
                    expect(finished).toBe(1);
                }
            });

            it.each([
                ['pausing and resuming', undefined],
                ['pausing and resuming', other],
                ['seeking back', undefined],
                ['seeking back', other],
            ])('should forget the old next song when %s ends the fade it was in (new one: %p)', async (how, chosen) => {
                await startCrossfade();
                player.preloadNext(chosen);

                if (how === 'seeking back') {
                    await player.skipToSecondsAsync(10);
                    first.currentTime = first.duration - 1;
                } else {
                    player.pause();
                    await player.resumeAsync();
                }
                await jest.advanceTimersByTimeAsync(20000);

                expect(started).toEqual(chosen === undefined ? [] : [other]);
            });

            it('should finish a fade that goes on, and not remember the change for a later one', async () => {
                await startCrossfade();
                player.preloadNext(other);
                await jest.advanceTimersByTimeAsync(5000);
                expect(started).toEqual([next]);

                const third = track('/music/third.flac');
                player.preloadNext(third);
                second.currentTime = second.duration - 1;
                await jest.advanceTimersByTimeAsync(500);
                await player.skipToSecondsAsync(10);
                second.currentTime = second.duration - 1;
                await jest.advanceTimersByTimeAsync(20000);
                expect(started).toEqual([next, third]);
            });
        });

        it('should not pause or move a newer song when the song to start paused was replaced while it was loading', async () => {
            let loaded: (url: string) => void = () => {};
            jest.spyOn(DecodedAudioSource, 'resolveAsync').mockReturnValueOnce(new Promise((resolve) => (loaded = resolve)));

            const restored: Promise<void> = player.startPausedAsync(track('/music/restored.flac'), 42);
            await player.playAsync(track('/music/clicked.flac'));
            loaded('file:////music/restored.flac');
            await restored;

            expect([player.isPaused, first.currentTime, first.src]).toEqual([false, 0, 'file:////music/clicked.flac']);
        });

        it('should wait when paused twice during the fade', async () => {
            await startCrossfade();
            player.pause();
            player.pause();
            await jest.advanceTimersByTimeAsync(20000);

            expect([finished, started]).toEqual([0, []]);
        });

        it('should not start the next song while paused close to the end', async () => {
            player.preloadNext(next);
            first.currentTime = first.duration - 1;
            player.pause();
            await jest.advanceTimersByTimeAsync(20000);

            expect(second.play).not.toHaveBeenCalled();
        });
    });
});
