import { Observable, Subject } from 'rxjs';
import { Logger } from '../../../common/logger';
import { MathExtensions } from '../../../common/math-extensions';
import { IAudioPlayer } from './i-audio-player';
import { TrackModel } from '../../track/track-model';
import { PathUtils } from '../../../common/utils/path-utils';
import { DecodedAudioSource } from '../decoded-audio-source';
import { MidiSynthesisProgress } from '../midi/midi-synthesis-progress';
import { AudioEqualizer } from './audio-equalizer';
import { EqualizerServiceBase } from '../../equalizer/equalizer.service.base';
import { SettingsBase } from '../../../common/settings/settings.base';

export class LegacyAudioPlayer implements IAudioPlayer {
    private _audio: HTMLAudioElement;
    private _nextAudio: HTMLAudioElement;
    private _playbackFinished: Subject<void> = new Subject();
    private _playbackFailed: Subject<string> = new Subject();
    private _playingPreloadedTrack: Subject<TrackModel> = new Subject();
    private _audioContext: AudioContext;
    private _analyser: AnalyserNode;
    private _equalizer: AudioEqualizer;
    private _isPaused: boolean = false;
    private shouldPauseAfterStarting: boolean = false;
    private skipSecondsAfterStarting: number = 0;
    private _playRequestId: number = 0;
    private _isLoading: boolean = false;

    // CUE sheet tracks (a range of a single-file album). See docs/cue-support/LOG.md.
    // _cueRange is the range of the current track in the audio file, in seconds; undefined for normal tracks.
    // MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED: the file could not be opened or decoded.
    private static readonly mediaErrorSourceNotSupported: number = 4;
    private static readonly cueEndCheckIntervalMs: number = 50;
    private static readonly cueContinuityToleranceSeconds: number = 0.25;
    private static readonly cueOverrunPauseDelayMs: number = 1000;
    private _cueRange: { start: number; end: number } | undefined;
    private _loadedAudioPath: string = '';
    private _cueEndCheckId: ReturnType<typeof setInterval> | undefined;
    private _cueOverrunTimeoutId: ReturnType<typeof setTimeout> | undefined;
    private _cueTrackFinished: boolean = false;

    public constructor(
        private mathExtensions: MathExtensions,
        private equalizerService: EqualizerServiceBase,
        private logger: Logger,
        private settings: SettingsBase,
    ) {
        this._audio = new Audio();
        this._nextAudio = new Audio();
        this._audioContext = new AudioContext();

        this._analyser = this._audioContext.createAnalyser();
        this._analyser.fftSize = 128;

        this._equalizer = new AudioEqualizer(this._audioContext);
        this._equalizer.output.connect(this._analyser);
        this._analyser.connect(this._audioContext.destination);
        this.equalizerService.register(this._equalizer);

        // An audio element which was connected to an AudioContext is never garbage collected, not even after disconnecting it.
        // So, all tracks are played with the same 2 elements.
        for (const audio of [this._audio, this._nextAudio]) {
            this._audioContext.createMediaElementSource(audio).connect(this._equalizer.input);
        }

        try {
            // This fails during unit tests because setSinkId() does not exist on HTMLAudioElement
            // eslint-disable-next-line @typescript-eslint/ban-ts-comment
            // @ts-ignore
            // eslint-disable-next-line @typescript-eslint/no-unsafe-call
            this._audio.setSinkId('default');
        } catch (e: unknown) {
            // Suppress this error, but log it, in case it happens in production.
            this.logger.error(e, 'Could not perform setSinkId()', 'AudioPlayer', 'constructor');
        }

        this._audio.defaultPlaybackRate = 1;
        this._audio.playbackRate = 1;
        this._audio.volume = 1;
        this._audio.muted = false;

        this.setAudioOutputDeviceAsync(this.settings.preferredAudioOutputDeviceId);
    }

    public async setAudioOutputDeviceAsync(deviceId: string): Promise<void> {
        try {
            // setSinkId() on AudioContext is not yet part of the TS lib.dom typings.
            // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-explicit-any
            await (this._audioContext as any).setSinkId(deviceId || 'default');
        } catch (e: unknown) {
            this.logger.error(e, `Could not set audio output device '${deviceId}'`, 'LegacyAudioPlayer', 'setAudioOutputDeviceAsync');
        }
    }

    public playbackFinished$: Observable<void> = this._playbackFinished.asObservable();
    public playbackFailed$: Observable<string> = this._playbackFailed.asObservable();
    public playingPreloadedTrack$: Observable<TrackModel> = this._playingPreloadedTrack.asObservable();

    public get analyser(): AnalyserNode {
        return this._analyser;
    }

    public get isPaused(): boolean {
        return this._isPaused;
    }

    public get progressSeconds(): number {
        if (isNaN(this._audio.currentTime)) {
            return 0;
        }

        if (this._cueRange != undefined) {
            const length: number = this._cueRange.end - this._cueRange.start;
            return Math.min(Math.max(0, this._audio.currentTime - this._cueRange.start), length);
        }

        return this._audio.currentTime;
    }

    public get totalSeconds(): number {
        if (this._cueRange != undefined) {
            return this._cueRange.end - this._cueRange.start;
        }

        if (isNaN(this._audio.duration)) {
            return 0;
        }

        return this._audio.duration;
    }

    public async playAsync(track: TrackModel): Promise<void> {
        this.shouldPauseAfterStarting = false;
        this.skipSecondsAfterStarting = 0;
        await this.loadAndPlayAsync(track);
    }

    private async loadAndPlayAsync(track: TrackModel): Promise<void> {
        if (track.isCueTrack) {
            await this.playCueTrackAsync(track);
            return;
        }

        // Until the next track takes over, the progress is still that of the previous one, so _cueRange stays until then.
        this.stopCueEndCheck();
        this._cueTrackFinished = false;

        let playableAudioFilePath: string = PathUtils.createPlayableAudioFilePath(track.path);
        const playRequestId: number = ++this._playRequestId;
        MidiSynthesisProgress.waitFor(playableAudioFilePath);
        this._isPaused = false;
        this._isLoading = false;

        if (DecodedAudioSource.mayNeedDecoding(playableAudioFilePath)) {
            this._isLoading = true;
            this._audio.onended = () => {
                // Intentionally left blank
            };
            this._audio.pause();

            playableAudioFilePath = await DecodedAudioSource.resolveAsync(playableAudioFilePath);

            if (playRequestId !== this._playRequestId) {
                // A newer track was requested, or playback was stopped, while this one was decoding.
                return;
            }

            this._isLoading = false;
        }

        const audio: HTMLAudioElement = this.switchToNextAudio(playableAudioFilePath);
        this._loadedAudioPath = '';
        this._cueRange = undefined;

        try {
            if (this._isPaused) {
                // pause() was called while the track was decoding.
                this._audio.onended = () => this._playbackFinished.next();

                if (this.shouldPauseAfterStarting) {
                    await this.skipToSecondsAsync(this.skipSecondsAfterStarting);
                    this.shouldPauseAfterStarting = false;
                    this.skipSecondsAfterStarting = 0;
                }

                return;
            }

            await audio.play();

            if (playRequestId !== this._playRequestId) {
                // A newer track was requested, or playback was stopped, while this one was starting.
                return;
            }

            this._audio.onended = () => this._playbackFinished.next();

            if (this.shouldPauseAfterStarting) {
                this.pause();
            }

            if (this.shouldPauseAfterStarting || this.skipSecondsAfterStarting > 0) {
                await this.skipToSecondsAsync(this.skipSecondsAfterStarting);
                this.shouldPauseAfterStarting = false;
                this.skipSecondsAfterStarting = 0;
            }
        } catch (e: unknown) {
            if (playRequestId !== this._playRequestId) {
                // play() was aborted because a newer track was requested (it may still be decoding), or playback was stopped,
                // while this one was starting. Reporting a failure would skip the newer track.
                return;
            }

            if (this._isPaused && e instanceof DOMException && e.name === 'AbortError') {
                // play() was aborted because pause() was called while the track was starting.
                this._audio.onended = () => this._playbackFinished.next();

                if (this.shouldPauseAfterStarting) {
                    await this.skipToSecondsAsync(this.skipSecondsAfterStarting);
                    this.shouldPauseAfterStarting = false;
                    this.skipSecondsAfterStarting = 0;
                }

                return;
            }

            this.logger.error(e, `Audio src failed to load: ${this._audio.src}`, 'LegacyAudioPlayer', 'play');
            this.shouldPauseAfterStarting = false;
            this.skipSecondsAfterStarting = 0;

            this._playbackFailed.next(this._audio.src);
        }
    }

    public async startPausedAsync(track: TrackModel, skipSeconds: number): Promise<void> {
        this.shouldPauseAfterStarting = true;
        this.skipSecondsAfterStarting = skipSeconds;

        // Synthesizing MIDI takes seconds. Waiting for it would keep the application on the loading screen.
        if (/\.midi?$/i.test(track.path)) {
            void this.loadAndPlayAsync(track);
            return;
        }

        await this.loadAndPlayAsync(track);
    }

    public stop(): void {
        MidiSynthesisProgress.waitFor(undefined);
        this._playRequestId++;
        this._isLoading = false;
        this.stopCueEndCheck();
        this._audio.currentTime = this._cueRange?.start ?? 0;
        this._audio.pause();
    }

    public pause(): void {
        this._isPaused = true;
        this._audio.pause();
    }

    public async resumeAsync(): Promise<void> {
        if (this._isLoading) {
            // The track will start playing once decoding completes.
            this.shouldPauseAfterStarting = false;
            this._isPaused = false;
            return;
        }

        await this._audio.play();
        this._isPaused = false;
    }

    public setVolume(linearVolume: number, replayGainMultiplier: number = 1): void {
        // log(0) is undefined. So we provide a minimum of 0.01.
        const logarithmicVolume: number = linearVolume > 0 ? this.mathExtensions.linearToLogarithmic(linearVolume, 0.01, 1) : 0;
        // HTMLAudioElement.volume must be in [0, 1].
        this._audio.volume = Math.min(1, logarithmicVolume * replayGainMultiplier);
    }

    public setPlaybackRate(rate: number): void {
        this._audio.defaultPlaybackRate = rate;
        this._audio.playbackRate = rate;
    }

    public readonly canPreservePitch: boolean = true;

    public setPreservesPitch(preservesPitch: boolean): void {
        // The two elements swap roles on every track change, so both need it.
        this._audio.preservesPitch = preservesPitch;
        this._nextAudio.preservesPitch = preservesPitch;
    }

    // eslint-disable-next-line @typescript-eslint/require-await
    public async skipToSecondsAsync(seconds: number): Promise<void> {
        if (this._isLoading) {
            this.skipSecondsAfterStarting = seconds;
            return;
        }

        // For CUE tracks, seconds are relative to the start of the track.
        this._audio.currentTime = (this._cueRange?.start ?? 0) + seconds;
    }

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    public preloadNext(track: TrackModel | undefined): void {
        // Not implemented as not supported by legacy audio player.
    }

    public fadeAsync(level: number, durationMs: number): Promise<void> {
        return this._equalizer.fadeAsync(level, durationMs);
    }

    public setFadeLevel(level: number): void {
        this._equalizer.setFadeLevel(level);
    }

    public getAudio(): HTMLAudioElement | undefined {
        return this._audio;
    }

    /**
     * Plays a CUE track: a range of a single-file album. The album file is streamed: DecodedAudioSource is never used for it,
     * because that reads whole files into memory.
     *
     * Gapless between CUE tracks: when the end of a track is reached, playbackFinished is emitted but the audio keeps
     * playing. If the next track is the adjacent range of the same file, the element is already at its start, so it is
     * neither reloaded nor seeked: the audio stays continuous and only the reported range changes.
     */
    private async playCueTrackAsync(track: TrackModel): Promise<void> {
        const playRequestId: number = ++this._playRequestId;
        const start: number = track.cueStartSeconds;
        // A file that could not be opened must be opened again: it may be on a network share that is back.
        const isSameFile: boolean =
            this._loadedAudioPath === track.audioPath &&
            this._audio.getAttribute('src') != undefined &&
            this._audio.error == undefined;

        MidiSynthesisProgress.waitFor(undefined);
        this.stopCueEndCheck();
        this._cueTrackFinished = false;
        this._isPaused = false;

        if (!isSameFile) {
            this.switchToNextAudio(PathUtils.createPlayableAudioFilePath(track.audioPath));
            this._loadedAudioPath = track.audioPath;
        }

        this._cueRange = { start, end: track.cueEndSeconds };
        const audio: HTMLAudioElement = this._audio;

        try {
            // Also for the same file: the previous request may have been replaced by this one while the file was loading.
            this._isLoading = audio.readyState < HTMLMediaElement.HAVE_METADATA;

            if (this._isLoading) {
                await this.loadMetadataAsync(audio, track.audioPath, playRequestId);
            }

            if (playRequestId !== this._playRequestId) {
                // A newer track was requested, or playback was stopped, while this one was loading.
                return;
            }

            this._isLoading = false;

            // Only seek when not already there: a track that follows the previous one in the same file plays on gaplessly.
            if (Math.abs(audio.currentTime - start) > LegacyAudioPlayer.cueContinuityToleranceSeconds) {
                audio.currentTime = start;
            }

            audio.onended = () => this.finishCueTrack();

            // Not when pause() was called while the file was loading.
            if (!this._isPaused && (audio.paused || audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA)) {
                await audio.play();
            }

            if (playRequestId !== this._playRequestId) {
                return;
            }

            if (this.shouldPauseAfterStarting) {
                this.pause();
            }

            await this.finishStartingCueTrackAsync();
        } catch (e: unknown) {
            if (playRequestId !== this._playRequestId) {
                return;
            }

            if (this._isPaused && e instanceof DOMException && e.name === 'AbortError') {
                // play() was aborted because pause() was called while the track was starting.
                await this.finishStartingCueTrackAsync();
                return;
            }

            this.logger.error(e, `CUE track failed to load: ${track.path}`, 'LegacyAudioPlayer', 'playCueTrackAsync');
            this._isLoading = false;
            this._loadedAudioPath = '';
            this.shouldPauseAfterStarting = false;
            this.skipSecondsAfterStarting = 0;

            this._playbackFailed.next(track.audioPath);
        }
    }

    private async finishStartingCueTrackAsync(): Promise<void> {
        if (this.shouldPauseAfterStarting || this.skipSecondsAfterStarting > 0) {
            await this.skipToSecondsAsync(this.skipSecondsAfterStarting);
            this.shouldPauseAfterStarting = false;
            this.skipSecondsAfterStarting = 0;
        }

        this.startCueEndCheck();
    }

    /**
     * Waits until the audio file is open. If the <audio> element cannot open it through file:// (media error 4, for
     * example a FLAC whose cover has no MIME type, which Chromium's FFmpeg refuses), it is opened once more through the
     * dopamine-audio:// protocol, which streams the same file with such metadata hidden (main/audio-protocol.js).
     */
    private async loadMetadataAsync(audio: HTMLAudioElement, audioPath: string, playRequestId: number): Promise<void> {
        try {
            await this.waitForMetadataAsync(audio);
        } catch (e: unknown) {
            const cannotOpen: boolean = audio.error?.code === LegacyAudioPlayer.mediaErrorSourceNotSupported;

            if (!cannotOpen || playRequestId !== this._playRequestId || !audio.src.startsWith('file:')) {
                throw e;
            }

            this.logger.warn(
                `Could not open '${audioPath}' directly (${audio.error?.message ?? ''}). Opening it through the audio protocol.`,
                'LegacyAudioPlayer',
                'loadMetadataAsync',
            );
            audio.src = PathUtils.createStreamingAudioFilePath(audioPath);
            await this.waitForMetadataAsync(audio);
        }
    }

    private waitForMetadataAsync(audio: HTMLAudioElement): Promise<void> {
        if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) {
            return Promise.resolve();
        }

        return new Promise<void>((resolve, reject) => {
            const cleanup = (): void => {
                audio.removeEventListener('loadedmetadata', onLoaded);
                audio.removeEventListener('error', onError);
                audio.removeEventListener('abort', onAbort);
            };
            const onLoaded = (): void => {
                cleanup();
                resolve();
            };
            const onError = (): void => {
                cleanup();
                // The media error says why (for example code 4 "format error" for a file that cannot be opened or decoded).
                const error: MediaError | null = audio.error;
                const reason: string = error != undefined ? ` (media error ${error.code}: ${error.message !== '' ? error.message : 'no message'})` : '';
                reject(new Error(`Could not load audio metadata for ${audio.src}${reason}`));
            };
            // The element was released for another track. It is used again later, so the listeners must not stay on it.
            const onAbort = (): void => {
                if (audio === this._audio) {
                    // Of an earlier release: this event comes late.
                    return;
                }

                cleanup();
                reject(new Error('Loading was aborted'));
            };

            audio.addEventListener('loadedmetadata', onLoaded);
            audio.addEventListener('error', onError);
            audio.addEventListener('abort', onAbort);
        });
    }

    private startCueEndCheck(): void {
        this.stopCueEndCheck();
        this._cueEndCheckId = setInterval(() => this.checkCueEnd(), LegacyAudioPlayer.cueEndCheckIntervalMs);
    }

    private stopCueEndCheck(): void {
        if (this._cueEndCheckId != undefined) {
            clearInterval(this._cueEndCheckId);
            this._cueEndCheckId = undefined;
        }

        if (this._cueOverrunTimeoutId != undefined) {
            clearTimeout(this._cueOverrunTimeoutId);
            this._cueOverrunTimeoutId = undefined;
        }
    }

    private checkCueEnd(): void {
        if (this._cueRange == undefined || this._cueTrackFinished || this._audio.paused) {
            return;
        }

        // The last track of the file ends at the end of the file: the 'ended' event reports that exactly.
        const fileDuration: number = this._audio.duration;
        const endsAtEndOfFile: boolean = isNaN(fileDuration) || this._cueRange.end >= fileDuration - 0.05;

        if (!endsAtEndOfFile && this._audio.currentTime >= this._cueRange.end) {
            this.finishCueTrack();
        }
    }

    private finishCueTrack(): void {
        if (this._cueTrackFinished) {
            return;
        }

        this._cueTrackFinished = true;

        // Keep playing: the next track is usually the next range of this file (gapless). If nothing takes over
        // (no next track, or the next track is in another file and failed to start), stop overrunning into the next song.
        this._cueOverrunTimeoutId = setTimeout(() => {
            if (this._cueTrackFinished) {
                this._audio.pause();
            }
        }, LegacyAudioPlayer.cueOverrunPauseDelayMs);

        this._playbackFinished.next();
    }

    /** Loads the file in the other audio element, which becomes the current one. Returns it. */
    private switchToNextAudio(source: string): HTMLAudioElement {
        // This is a workaround to fix flickering of OS media controls when switching track from the media controls
        const audio: HTMLAudioElement = this._nextAudio;
        audio.volume = this._audio.volume;
        audio.src = source;
        audio.muted = this._audio.muted;
        audio.defaultPlaybackRate = this._audio.defaultPlaybackRate;
        audio.playbackRate = this._audio.playbackRate;

        const previousAudio: HTMLAudioElement = this._audio;
        previousAudio.onended = () => {
            // Intentionally left blank
        };

        this._nextAudio = previousAudio;
        this._audio = audio;
        this.releaseAudio(previousAudio);

        return audio;
    }

    private releaseAudio(audio: HTMLAudioElement): void {
        // Free the decoder and media resources held by an element until it's used for another track.
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
    }
}
