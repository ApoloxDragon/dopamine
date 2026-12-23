import { CrossfadeAudioPlayer } from './crossfade-audio-player';
import { MathExtensions } from '../../../common/math-extensions';
import { SettingsBase } from '../../../common/settings/settings.base';
import { EqualizerServiceBase } from '../../equalizer/equalizer.service.base';
import { Logger } from '../../../common/logger';
import { TrackModel } from '../../track/track-model';

// The end of a song is what starts the next one, repeats it, counts it and scrobbles it. The player has two <audio> elements
// that swap roles with every crossfade, and the end must be noticed on whichever one is playing.
describe('CrossfadeAudioPlayer', () => {
    class FakeAudio {
        public static all: FakeAudio[] = [];
        public src: string = '';
        public currentTime: number = 0;
        public duration: number = 100;
        public onended: (() => void) | undefined;
        public play = jest.fn(() => Promise.resolve());
        public pause = jest.fn();
        public load = jest.fn();

        public constructor() {
            FakeAudio.all.push(this);
        }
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

    const track = (path: string): TrackModel => ({ path }) as TrackModel;

    const crossfadeTo = async (next: TrackModel, from: FakeAudio): Promise<void> => {
        player.preloadNext(next);
        from.currentTime = from.duration - 1;
        await jest.advanceTimersByTimeAsync(500);
        await jest.advanceTimersByTimeAsync(5000);
    };

    beforeEach(async () => {
        jest.useFakeTimers();
        FakeAudio.all = [];
        globals.Audio = FakeAudio;
        globals.AudioContext = function () {
            return node();
        };
        player = new CrossfadeAudioPlayer(
            new MathExtensions(),
            { crossfadeDuration: 5, preferredAudioOutputDeviceId: '' } as SettingsBase,
            { register: jest.fn() } as unknown as EqualizerServiceBase,
            { error: jest.fn() } as unknown as Logger,
        );
        finished = 0;
        started = [];
        player.playbackFinished$.subscribe(() => finished++);
        player.playingPreloadedTrack$.subscribe((x) => started.push(x));
        await player.playAsync(track('/music/a.flac'));
    });

    afterEach(() => {
        jest.useRealTimers();
        Object.assign(globals, original);
    });

    it('should notice the end of a song without a crossfade', () => {
        FakeAudio.all[0].onended?.();

        expect(finished).toBe(1);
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
});
