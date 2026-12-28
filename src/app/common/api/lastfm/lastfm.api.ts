/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable @typescript-eslint/no-unsafe-argument */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/require-await */
/* eslint-disable @typescript-eslint/no-unsafe-return */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { Injectable } from '@angular/core';
import { Md5 } from 'md5-typescript';
import fetch from 'node-fetch';
import { SensitiveInformation } from '../../application/sensitive-information';
import { DateTime } from '../../date-time';
import { Logger } from '../../logger';
import { SettingsBase } from '../../settings/settings.base';
import { LastfmAlbum } from './lastfm-album';
import { LastfmArtist } from './lastfm-artist';
import { LastfmBiography } from './lastfm-biography';
import { StringUtils } from '../../utils/string-utils';
import { UrlUtils } from '../../utils/url-utils';

@Injectable()
export class LastfmApi {
    private static readonly timeoutMs: number = 10000;

    public constructor(
        private dateTime: DateTime,
        private settings: SettingsBase,
        private logger: Logger,
    ) {}

    public async getMobileSessionAsync(username: string, password: string): Promise<string> {
        const method: string = 'auth.getMobileSession';
        const parameters: Map<string, string> = new Map<string, string>([
            ['username', username],
            ['password', password],
            ['api_key', SensitiveInformation.lastfmApiKey],
        ]);

        const methodSignature: string = this.generateMethodSignature(method, parameters);
        parameters.set('api_sig', methodSignature);

        const jsonResponse: any = await this.performPostRequestAsync(method, parameters);

        if (this.isJsonResponseValid(jsonResponse)) {
            return jsonResponse.session.key;
        }

        return '';
    }

    public async getArtistInfoAsync(artist: string, autoCorrect: boolean, languageCode: string): Promise<LastfmArtist> {
        const method: string = 'artist.getInfo';
        const parameters: Map<string, string> = new Map<string, string>([
            ['artist', artist],
            ['autocorrect', autoCorrect ? '1' : '0'],
            ['api_key', this.settings.lastFmApiKey],
        ]);

        if (!StringUtils.isNullOrWhiteSpace(languageCode)) {
            parameters.set('lang', languageCode);
        }

        const jsonResponse: any = await this.performGetRequestAsync(method, parameters);
        const lastfmArtist: LastfmArtist = new LastfmArtist();

        if (this.isJsonResponseValid(jsonResponse)) {
            // http://www.last.fm/api/show/artist.getInfo
            const artistImages: any[] = jsonResponse.artist.image;

            lastfmArtist.name = jsonResponse.artist.name;
            lastfmArtist.musicBrainzId = jsonResponse.artist.mbid;
            lastfmArtist.url = UrlUtils.toHttps(jsonResponse.artist.url);
            lastfmArtist.imageSmall = this.getArtistImageOfSpecifiedSize(artistImages, 'small');
            lastfmArtist.imageMedium = this.getArtistImageOfSpecifiedSize(artistImages, 'medium');
            lastfmArtist.imageLarge = this.getArtistImageOfSpecifiedSize(artistImages, 'large');
            lastfmArtist.imageExtraLarge = this.getArtistImageOfSpecifiedSize(artistImages, 'extralarge');
            lastfmArtist.imageMega = this.getArtistImageOfSpecifiedSize(artistImages, 'mega');

            const lastfmBiography: LastfmBiography = new LastfmBiography();
            lastfmBiography.published = jsonResponse.artist.bio.published;
            lastfmBiography.summary = jsonResponse.artist.bio.summary;
            lastfmBiography.content = jsonResponse.artist.bio.content;

            lastfmArtist.biography = lastfmBiography;
        }

        return lastfmArtist;
    }

    public async getSimilarArtistsAsync(artist: string, autoCorrect: boolean): Promise<LastfmArtist[]> {
        const method: string = 'artist.getSimilar';
        const parameters: Map<string, string> = new Map<string, string>([
            ['artist', artist],
            ['autocorrect', autoCorrect ? '1' : '0'],
            ['limit', '5'],
            ['api_key', this.settings.lastFmApiKey],
        ]);

        const jsonResponse: any = await this.performGetRequestAsync(method, parameters);

        if (!this.isJsonResponseValid(jsonResponse)) {
            return [];
        }

        // http://www.last.fm/api/show/artist.getSimilar
        const similarArtists: any[] = [jsonResponse.similarartists?.artist ?? []].flat();

        return similarArtists.map((x) => {
            const similarArtist: LastfmArtist = new LastfmArtist();
            similarArtist.name = x.name;
            similarArtist.url = UrlUtils.toHttps(x.url);
            similarArtist.musicBrainzId = x.mbid;

            return similarArtist;
        });
    }

    public async getAlbumInfoAsync(artist: string, album: string, autoCorrect: boolean, languageCode: string): Promise<LastfmAlbum> {
        const method: string = 'album.getInfo';
        const parameters: Map<string, string> = new Map<string, string>([
            ['artist', artist],
            ['album', album],
            ['autocorrect', autoCorrect ? '1' : '0'],
            ['api_key', this.settings.lastFmApiKey],
        ]);

        if (!StringUtils.isNullOrWhiteSpace(languageCode)) {
            parameters.set('lang', languageCode);
        }

        const jsonResponse: any = await this.performGetRequestAsync(method, parameters);
        const lastfmAlbum: LastfmAlbum = new LastfmAlbum();

        if (this.isJsonResponseValid(jsonResponse) && jsonResponse.album != undefined) {
            // http://www.last.fm/api/show/album.getInfo
            lastfmAlbum.artist = jsonResponse.album.artist;
            lastfmAlbum.name = jsonResponse.album.name;
            lastfmAlbum.url = jsonResponse.album.url;

            if (Array.isArray(jsonResponse.album.image)) {
                lastfmAlbum.imageSmall = this.getArtistImageOfSpecifiedSize(jsonResponse.album.image, 'small');
                lastfmAlbum.imageMedium = this.getArtistImageOfSpecifiedSize(jsonResponse.album.image, 'medium');
                lastfmAlbum.imageLarge = this.getArtistImageOfSpecifiedSize(jsonResponse.album.image, 'large');
                lastfmAlbum.imageExtraLarge = this.getArtistImageOfSpecifiedSize(jsonResponse.album.image, 'extralarge');
                lastfmAlbum.imageMega = this.getArtistImageOfSpecifiedSize(jsonResponse.album.image, 'mega');
            }
        }

        return lastfmAlbum;
    }

    public async scrobbleTrackAsync(
        sessionKey: string,
        artist: string,
        trackTitle: string,
        albumTitle: string,
        playbackStartTime: Date,
    ): Promise<boolean> {
        let isScrobbleSuccessful: boolean = false;

        const method: string = 'track.scrobble';

        const parameters: Map<string, string> = new Map<string, string>([
            ['artist', artist],
            ['track', trackTitle],
            ['timestamp', this.dateTime.convertDateToUnixTime(playbackStartTime).toString()],
            ['api_key', SensitiveInformation.lastfmApiKey],
            ['sk', sessionKey],
        ]);

        if (!StringUtils.isNullOrWhiteSpace(albumTitle)) {
            parameters.set('album', albumTitle);
        }

        const methodSignature: string = this.generateMethodSignature(method, parameters);
        parameters.set('api_sig', methodSignature);

        const jsonResponse: any = await this.performPostRequestAsync(method, parameters);

        if (this.isJsonResponseValid(jsonResponse)) {
            isScrobbleSuccessful = true;
        }

        return isScrobbleSuccessful;
    }

    public async updateTrackNowPlayingAsync(
        sessionKey: string,
        artist: string,
        trackTitle: string,
        albumTitle: string,
        durationInSeconds: number,
    ): Promise<boolean> {
        let isNowPlayingUpdateSuccessful: boolean = false;

        const method: string = 'track.updateNowPlaying';

        const parameters: Map<string, string> = new Map<string, string>([
            ['artist', artist],
            ['track', trackTitle],
            ['api_key', SensitiveInformation.lastfmApiKey],
            ['sk', sessionKey],
        ]);

        if (!StringUtils.isNullOrWhiteSpace(albumTitle)) {
            parameters.set('album', albumTitle);
        }

        // Without a duration, Last.fm assumes a default track length and stops showing the track
        // as "Now Playing" after that (about 3.5 minutes), even though it is still playing.
        if (durationInSeconds > 0) {
            parameters.set('duration', Math.round(durationInSeconds).toString());
        }

        const methodSignature: string = this.generateMethodSignature(method, parameters);
        parameters.set('api_sig', methodSignature);

        const jsonResponse: any = await this.performPostRequestAsync(method, parameters);

        if (this.isJsonResponseValid(jsonResponse)) {
            isNowPlayingUpdateSuccessful = true;
        }

        return isNowPlayingUpdateSuccessful;
    }

    public async loveTrackAsync(sessionKey: string, artist: string, trackTitle: string): Promise<boolean> {
        let isLoveTrackSuccessful: boolean = false;

        const method: string = 'track.love';

        const parameters: Map<string, string> = new Map<string, string>([
            ['artist', artist],
            ['track', trackTitle],
            ['api_key', SensitiveInformation.lastfmApiKey],
            ['sk', sessionKey],
        ]);

        const methodSignature: string = this.generateMethodSignature(method, parameters);
        parameters.set('api_sig', methodSignature);

        const jsonResponse: any = await this.performPostRequestAsync(method, parameters);

        if (this.isJsonResponseValid(jsonResponse)) {
            isLoveTrackSuccessful = true;
        }

        return isLoveTrackSuccessful;
    }

    public async unloveTrackAsync(sessionKey: string, artist: string, trackTitle: string): Promise<boolean> {
        let isLoveTrackSuccessful: boolean = false;

        const method: string = 'track.unlove';

        const parameters: Map<string, string> = new Map<string, string>([
            ['artist', artist],
            ['track', trackTitle],
            ['api_key', SensitiveInformation.lastfmApiKey],
            ['sk', sessionKey],
        ]);

        const methodSignature: string = this.generateMethodSignature(method, parameters);
        parameters.set('api_sig', methodSignature);

        const jsonResponse: any = await this.performPostRequestAsync(method, parameters);

        if (this.isJsonResponseValid(jsonResponse)) {
            isLoveTrackSuccessful = true;
        }

        return isLoveTrackSuccessful;
    }

    private getMethodUrl(method: string): string {
        return `https://ws.audioscrobbler.com/2.0/?method=${method}`;
    }

    private async performGetRequestAsync(method: string, parameters: Map<string, string>): Promise<any> {
        const searchParams: URLSearchParams = new URLSearchParams();
        parameters.forEach((value: string, key: string) => {
            searchParams.append(key, value);
        });
        searchParams.append('format', 'json');

        return await this.performRequestAsync(method, parameters, `${this.getMethodUrl(method)}&${searchParams.toString()}`, {
            method: 'GET',
        });
    }

    private async performPostRequestAsync(method: string, parameters: Map<string, string>): Promise<any> {
        const searchParams: URLSearchParams = new URLSearchParams();
        parameters.forEach((value: string, key: string) => {
            searchParams.append(key, value);
            searchParams.append('format', 'json');
        });

        return await this.performRequestAsync(method, parameters, this.getMethodUrl(method), {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: searchParams,
        });
    }

    private async performRequestAsync(method: string, parameters: Map<string, string>, url: string, options: any): Promise<any> {
        try {
            // Not node-fetch's own 'timeout' option: the app is built with its browser version (the window's fetch), which ignores it.
            const response: Response = await fetch(url, { ...options, signal: AbortSignal.timeout(LastfmApi.timeoutMs) });

            return await this.readResponseAsync(method, parameters, response);
        } catch (e: any) {
            // The message can have the whole url with the API key, or a piece of the answer with the session key, and callers log it.
            const reason: string = typeof e?.code === 'string' ? e.code : (e?.type ?? e?.name ?? 'unknown error');
            throw new Error(`Last.fm request '${method}' failed (${reason})`);
        }
    }

    // Failures are logged for troubleshooting. Never log the URL or the parameters: they contain keys and passwords.
    private async readResponseAsync(method: string, parameters: Map<string, string>, response: Response): Promise<any> {
        if (response.ok) {
            const jsonResponse: any = await response.json();

            if (jsonResponse?.error != undefined) {
                this.logFailure(method, parameters, response, jsonResponse);
            }

            return jsonResponse;
        }

        let errorResponse: any;

        try {
            errorResponse = await response.json();
        } catch {
            // The body of an error response is not always JSON
        }

        this.logFailure(method, parameters, response, errorResponse);

        return undefined;
    }

    private logFailure(method: string, parameters: Map<string, string>, response: Response, jsonResponse: any): void {
        const reason: string = `HTTP status ${response.status} (${response.statusText})`;
        const details: string =
            jsonResponse?.error != undefined ? ` Last.fm error ${String(jsonResponse.error)}: ${String(jsonResponse.message)}` : '';

        this.logger.warn(
            `Request '${method}' failed with ${this.makeSafeToLog(`${reason}.${details}`, parameters)}`,
            'LastfmApi',
            'readResponseAsync',
        );
    }

    // The answer is text from outside: it can be long, or repeat what was sent.
    private makeSafeToLog(text: string, parameters: Map<string, string>): string {
        let safeText: string = text;

        for (const name of ['password', 'sk', 'api_key', 'api_sig', 'username']) {
            const value: string = parameters.get(name) ?? '';

            if (value !== '') {
                safeText = safeText.split(value).join('***');
            }
        }

        return safeText.replace(/\s+/g, ' ').substring(0, 300);
    }

    private getArtistImageOfSpecifiedSize(images: any[], imageSize: string): string {
        for (let i = 0; i < images.length; i++) {
            const size: string = images[i].size;

            if (size === imageSize) {
                return UrlUtils.toHttps(images[i]['#text']);
            }
        }

        return '';
    }

    private generateMethodSignature(method: string, parameters: Map<string, string>): string {
        let alphabeticalList: string[] = [];

        parameters.forEach((value: string, key: string) => {
            alphabeticalList.push(`${key}${value}`);
        });

        alphabeticalList.push(`method${method}`);

        alphabeticalList = alphabeticalList.sort();

        const unEncryptedSignature: string = `${alphabeticalList.join('')}${SensitiveInformation.lastfmSharedSecret}`;
        const encryptedSignature: string = Md5.init(unEncryptedSignature);

        return encryptedSignature;
    }

    private isJsonResponseValid(jsonResponse: any): boolean {
        return jsonResponse != undefined && jsonResponse.error == undefined;
    }
}
