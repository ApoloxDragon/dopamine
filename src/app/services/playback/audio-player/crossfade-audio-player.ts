import { Observable, Subject } from 'rxjs';
import { Logger } from '../../../common/logger';
import { MathExtensions } from '../../../common/math-extensions';
import { IAudioPlayer } from './i-audio-player';
import { TrackModel } from '../../track/track-model';
import { PathUtils } from '../../../common/utils/path-utils';
import { DecodedAudioSource } from '../decoded-audio-source';
import { MidiSynthesisProgress } from '../midi/midi-synthesis-progress';
import { SettingsBase } from '../../../common/settings/settings.base';
import { AudioEqualizer } from './audio-equalizer';
import { EqualizerServiceBase } from '../../equalizer/equalizer.service.base';

export class CrossfadeAudioPlayer implements IAudioPlayer {
    private _audioContext: AudioContext;

    private _currentAudio!: HTMLAudioElement;
    private _nextAudio!: HTMLAudioElement;

    private _currentSource!: MediaElementAudioSourceNode;
    private _nextSource!: MediaElementAudioSourceNode;

    private _currentGain!: GainNode;
    private _nextGain!: GainNode;

    private _masterGain!: GainNode;
    private _analyser!: AnalyserNode;
    private _equalizer!: AudioEqualizer;

    private _crossfadeTimer: NodeJS.Timeout | number | undefined;
    private _fadeTimer: NodeJS.Timeout | number | undefined;
    // The next track is starting (not audible yet).
    private _isStartingNext = false;
    // The next track is audible, and the current one is fading out.
    private _isCrossfading = false;
    private _crossfadeId = 0;
    private _isPaused = false;
    private _playRequestId = 0;
    private _isLoading = false;
    private _preloadRequestId = 0;

    private _preloadedTrack?: TrackModel;
    // The file of the current track, also when it is played from a converted or repaired copy in memory.
    private _currentPath?: string;
    // What preloadNext() asked for while the preloaded track was already audible. Needed when that crossfade is cancelled.
    private _deferredPreload?: { track: TrackModel | undefined };

    private _playbackFinished = new Subject<void>();
    private _playbackFailed = new Subject<string>();
    private _playingPreloadedTrack = new Subject<TrackModel>();

    public playbackFinished$: Observable<void> = this._playbackFinished.asObservable();
    public playbackFailed$: Observable<string> = this._playbackFailed.asObservable();
    public playingPreloadedTrack$: Observable<TrackModel> = this._playingPreloadedTrack.asObservable();

    public constructor(
        private mathExtensions: MathExtensions,

        private settings: SettingsBase,
        private equalizerService: EqualizerServiceBase,
        private logger: Logger,
    ) {
        this._audioContext = new AudioContext();

        this._masterGain = this._audioContext.createGain();
        this._analyser = this._audioContext.createAnalyser();
        this._analyser.fftSize = 128;

        this._equalizer = new AudioEqualizer(this._audioContext);
        this._masterGain.connect(this._equalizer.input);
        this._equalizer.output.connect(this._analyser);
        this._analyser.connect(this._audioContext.destination);
        this.equalizerService.register(this._equalizer);

        this.initializeAudioElements();

        this.setAudioOutputDeviceAsync(this.settings.preferredAudioOutputDeviceId);
    }

    public async setAudioOutputDeviceAsync(deviceId: string): Promise<void> {
        try {
            // setSinkId() on AudioContext is not yet part of the TS lib.dom typings.
            // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-explicit-any
            await (this._audioContext as any).setSinkId(deviceId || 'default');
        } catch (e: unknown) {
            this.logger.error(e, `Could not set audio output device '${deviceId}'`, 'CrossfadeAudioPlayer', 'setAudioOutputDeviceAsync');
        }
    }

    private initializeAudioElements(): void {
        this._currentAudio = new Audio();
        this._nextAudio = new Audio();

        this._currentSource = this._audioContext.createMediaElementSource(this._currentAudio);
        this._nextSource = this._audioContext.createMediaElementSource(this._nextAudio);

        this._currentGain = this._audioContext.createGain();
        this._nextGain = this._audioContext.createGain();

        this._currentSource.connect(this._currentGain);
        this._nextSource.connect(this._nextGain);

        this._currentGain.connect(this._masterGain);
        this._nextGain.connect(this._masterGain);

        this._currentGain.gain.value = 1;
        this._nextGain.gain.value = 0;

        // The two elements swap roles after every crossfade, so both need the handler.
        for (const audio of [this._currentAudio, this._nextAudio]) {
            audio.onended = () => {
                if (audio === this._currentAudio && !this._isCrossfading) {
                    // If the next track is still starting, it came too late for a crossfade: it is played the normal way.
                    this.cancelCrossfade();
                    this._playbackFinished.next();
                }
            };
        }
    }

    public get analyser(): AnalyserNode {
        return this._analyser;
    }

    public get isPaused(): boolean {
        return this._isPaused;
    }

    public get progressSeconds(): number {
        return isNaN(this._currentAudio.currentTime) ? 0 : this._currentAudio.currentTime;
    }

    public get totalSeconds(): number {
        return isNaN(this._currentAudio.duration) ? 0 : this._currentAudio.duration;
    }

    public async playAsync(track: TrackModel): Promise<void> {
        this.stopInternal();

        const playRequestId: number = ++this._playRequestId;
        let path = PathUtils.createPlayableAudioFilePath(track.path);
        this._currentPath = path;
        MidiSynthesisProgress.waitFor(path);
        this._isPaused = false;
        // It belonged to the previous track. Without a next one (last song, repeat one) nothing would replace it.
        this._preloadedTrack = undefined;

        if (DecodedAudioSource.mayNeedDecoding(path)) {
            this._isLoading = true;
            path = await DecodedAudioSource.resolveAsync(path);

            if (playRequestId !== this._playRequestId) {
                // A newer track was requested, or playback was stopped, while this one was decoding.
                return;
            }

            this._isLoading = false;
        }

        this._currentAudio.src = path;

        try {
            await this._audioContext.resume();

            if (playRequestId !== this._playRequestId) {
                // A newer track was requested, or playback was stopped, while this one was starting.
                return;
            }

            this.startCrossfadeWatcher();

            if (this._isPaused) {
                // pause() was called while the track was starting.
                return;
            }

            await this._currentAudio.play();
        } catch (e) {
            if (playRequestId !== this._playRequestId) {
                return;
            }

            if (this._isPaused && e instanceof DOMException && e.name === 'AbortError') {
                // play() was aborted because pause() was called while the track was starting.
                return;
            }

            this.logger.error(e, `Failed to play ${path}`, 'CrossfadeAudioPlayer', 'playAsync');
            this._playbackFailed.next(path);
        }
    }

    public async startPausedAsync(track: TrackModel, skipSeconds: number): Promise<void> {
        const started: Promise<void> = this.playAsync(track);
        const playRequestId: number = this._playRequestId;
        await started;

        if (playRequestId !== this._playRequestId) {
            // A newer track was requested, or playback was stopped, while this one was starting.
            return;
        }

        await this.skipToSecondsAsync(skipSeconds);
        this.pause();
    }

    public pause(): void {
        this._isPaused = true;
        this._currentAudio.pause();
        this._nextAudio.pause();

        // The crossfade must not finish while paused. resumeAsync() decides how it goes on.
        clearTimeout(this._fadeTimer);

        if (this._isStartingNext) {
            this.cancelCrossfade();
            this.startCrossfadeWatcher();
        }
    }

    public async resumeAsync(): Promise<void> {
        if (this._isLoading) {
            // The track will start playing once decoding completes.
            this._isPaused = false;
            return;
        }

        await this._audioContext.resume();

        if (this._isPaused && this._isCrossfading) {
            if (this._currentAudio.ended) {
                // Only the next track is left to play.
                await this._nextAudio.play();
                this._isPaused = false;

                if (this._isCrossfading) {
                    this.finishCrossfade();
                }

                return;
            }

            // Go on with the current track. The watcher starts the crossfade again.
            this.cancelCrossfade();
            this.startCrossfadeWatcher();
            this.applyDeferredPreload();
        }

        await this._currentAudio.play();
        this._isPaused = false;
    }

    public stop(): void {
        MidiSynthesisProgress.waitFor(undefined);
        this.stopInternal();
    }

    private stopInternal(): void {
        this._playRequestId++;
        this._preloadRequestId++;
        this._deferredPreload = undefined;
        this._isLoading = false;

        if (this._crossfadeTimer !== undefined && this._crossfadeTimer !== null) {
            clearInterval(this._crossfadeTimer);
        }

        this.cancelCrossfade();

        this._currentAudio.pause();
        this._nextAudio.pause();

        this._currentAudio.currentTime = 0;
        this._nextAudio.currentTime = 0;
    }

    public setVolume(linearVolume: number, replayGainMultiplier: number = 1): void {
        const logarithmicVolume = linearVolume > 0 ? this.mathExtensions.linearToLogarithmic(linearVolume, 0.01, 1) : 0;
        this._masterGain.gain.value = logarithmicVolume * replayGainMultiplier;
    }

    public setPlaybackRate(rate: number): void {
        this._currentAudio.defaultPlaybackRate = rate;
        this._currentAudio.playbackRate = rate;
        this._nextAudio.defaultPlaybackRate = rate;
        this._nextAudio.playbackRate = rate;
    }

    public readonly canPreservePitch: boolean = true;

    public setPreservesPitch(preservesPitch: boolean): void {
        this._currentAudio.preservesPitch = preservesPitch;
        this._nextAudio.preservesPitch = preservesPitch;
    }

    public async skipToSecondsAsync(seconds: number): Promise<void> {
        const hasEnded: boolean = this._currentAudio.ended;

        if (this._isCrossfading && hasEnded && seconds >= this._currentAudio.duration) {
            // Nothing is left of the current track: the next one just goes on.
            return;
        }

        const isInCrossfade: boolean = this._isStartingNext || this._isCrossfading;

        if (isInCrossfade) {
            // The user wants to hear the current track. The watcher starts the crossfade again when it is time.
            this.cancelCrossfade();
            this.startCrossfadeWatcher();
            this.applyDeferredPreload();
        }

        this._currentAudio.currentTime = seconds;

        if (isInCrossfade && hasEnded && !this._isPaused) {
            try {
                await this._currentAudio.play();
            } catch (e) {
                this.logger.error(e, 'Failed to go on with the current track', 'CrossfadeAudioPlayer', 'skipToSecondsAsync');
            }
        }
    }

    public preloadNext(track: TrackModel | undefined): void {
        if (this._isCrossfading) {
            // The preloaded track is already audible.
            this._deferredPreload = { track };
            return;
        }

        if (this._isStartingNext) {
            // The track that is starting is not the next one anymore.
            this.cancelCrossfade();
            this.startCrossfadeWatcher();
        }

        const preloadRequestId: number = ++this._preloadRequestId;

        if (track == undefined) {
            this._preloadedTrack = undefined;
            return;
        }

        const path = PathUtils.createPlayableAudioFilePath(track.path);

        const load = (playablePath: string): void => {
            this._preloadedTrack = track;
            this._nextAudio.src = playablePath;
            this._nextAudio.load();
        };

        if (!DecodedAudioSource.mayNeedDecoding(path)) {
            load(path);
            return;
        }

        // Only mark the track as preloaded once it's decoded, so we don't crossfade into the previous source.
        this._preloadedTrack = undefined;

        void DecodedAudioSource.resolveAsync(path, this._currentPath).then((playablePath) => {
            if (preloadRequestId === this._preloadRequestId) {
                load(playablePath);
            }
        });
    }

    // The crossfade into the preloaded track was cancelled: a next track that was chosen meanwhile replaces it.
    private applyDeferredPreload(): void {
        const deferredPreload = this._deferredPreload;
        this._deferredPreload = undefined;

        if (deferredPreload != undefined) {
            this.preloadNext(deferredPreload.track);
        }
    }

    public fadeAsync(level: number, durationMs: number): Promise<void> {
        return this._equalizer.fadeAsync(level, durationMs);
    }

    public setFadeLevel(level: number): void {
        this._equalizer.setFadeLevel(level);
    }

    public getAudio(): HTMLAudioElement | undefined {
        return this._currentAudio;
    }

    private startCrossfadeWatcher(): void {
        if (this._crossfadeTimer !== undefined && this._crossfadeTimer !== null) {
            clearInterval(this._crossfadeTimer);
        }

        this._crossfadeTimer = window.setInterval(() => {
            if (!this._preloadedTrack || this._isCrossfading || this._isPaused) {
                return;
            }

            if (this._currentAudio.duration === 0) {
                return;
            }

            const remaining = this._currentAudio.duration - this._currentAudio.currentTime;

            if (remaining <= this.settings.crossfadeDuration) {
                clearInterval(this._crossfadeTimer);
                void this.beginCrossfadeAsync();
            }
        }, 500);
    }

    private async beginCrossfadeAsync(): Promise<void> {
        if (!this._preloadedTrack || this._isStartingNext || this._isCrossfading) return;

        const crossfadeId: number = ++this._crossfadeId;
        this._isStartingNext = true;

        try {
            await this._nextAudio.play();
        } catch (e) {
            if (crossfadeId !== this._crossfadeId) {
                // Playback was stopped or paused, or another track was requested, while the next track was starting.
                return;
            }

            // The current track plays to its end and reports that it finished. The next track is then played the normal way.
            this._isStartingNext = false;
            this._preloadedTrack = undefined;
            this.logger.error(e, 'Failed to play preloaded track', 'CrossfadeAudioPlayer', 'beginCrossfadeAsync');
            // Lets the current track report that it finished
            this._isCrossfading = false;
            return;
        }

        if (crossfadeId !== this._crossfadeId) {
            return;
        }

        this._isStartingNext = false;
        this._isCrossfading = true;

        const now: number = this._audioContext.currentTime;
        const fade: number = this.settings.crossfadeDuration;

        // Fade out current
        this._currentGain.gain.setValueAtTime(1, now);
        this._currentGain.gain.linearRampToValueAtTime(0, now + fade);

        // Fade in next
        this._nextGain.gain.setValueAtTime(0, now);
        this._nextGain.gain.linearRampToValueAtTime(1, now + fade);

        this._fadeTimer = setTimeout(() => this.finishCrossfade(), fade * 1000);
    }

    private cancelCrossfade(): void {
        this._crossfadeId++;
        clearTimeout(this._fadeTimer);

        if (this._isStartingNext || this._isCrossfading) {
            this._nextAudio.pause();
            this._nextAudio.currentTime = 0;
        }

        if (this._isCrossfading) {
            // The fades that are already scheduled would leave the current track silent.
            this._currentGain.gain.cancelScheduledValues(0);
            this._currentGain.gain.value = 1;
            this._nextGain.gain.cancelScheduledValues(0);
            this._nextGain.gain.value = 0;
        }

        this._isStartingNext = false;
        this._isCrossfading = false;
    }

    private finishCrossfade(): void {
        this._currentAudio.pause();
        this._currentAudio.currentTime = 0;

        // Swap references
        [this._currentAudio, this._nextAudio] = [this._nextAudio, this._currentAudio];
        [this._currentGain, this._nextGain] = [this._nextGain, this._currentGain];
        [this._currentSource, this._nextSource] = [this._nextSource, this._currentSource];

        this._nextGain.gain.value = 0;

        const finishedTrack = this._preloadedTrack;
        this._preloadedTrack = undefined;
        this._deferredPreload = undefined;
        this._isCrossfading = false;

        // Before telling the others: they may stop playback at once, which must also stop the watcher.
        this.startCrossfadeWatcher();
        const playRequestId: number = this._playRequestId;

        if (finishedTrack) {
            this._currentPath = PathUtils.createPlayableAudioFilePath(finishedTrack.path);
            this._playingPreloadedTrack.next(finishedTrack);
        }

        if (this._currentAudio.ended && playRequestId === this._playRequestId) {
            // The track is shorter than the crossfade: it ended while it was still fading in.
            this._playbackFinished.next();
        }
    }
}
