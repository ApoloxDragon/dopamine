/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-return */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { SensitiveInformation } from '../../application/sensitive-information';
import { UrlUtils } from '../../utils/url-utils';

interface FanartResponse {
    artistthumb: [
        {
            url: string;
        },
    ];
}

@Injectable()
export class FanartApi {
    public constructor(private httpClient: HttpClient) {}

    public async getArtistThumbnailAsync(musicBrainzId: string): Promise<string> {
        const thumbnailUrls: string[] = await this.getAllArtistThumbnailsAsync(musicBrainzId);
        return thumbnailUrls[0] ?? '';
    }

    public async getAllArtistThumbnailsAsync(musicBrainzId: string): Promise<string[]> {
        if (musicBrainzId == undefined || musicBrainzId.trim().length === 0) {
            return [];
        }

        const url: string = `https://webservice.fanart.tv/v3/music/${musicBrainzId}?api_key=${SensitiveInformation.fanartApiKey}`;
        let response: FanartResponse;

        try {
            response = await this.httpClient.get<any>(url).toPromise();
        } catch (e: any) {
            // The error has the whole url, with the API key, and callers log it.
            throw new Error(`Fanart request failed (${String(e?.status ?? 'unknown error')})`);
        }

        return response?.artistthumb?.map((value): string => UrlUtils.toHttps(value.url)).filter((url) => url !== '') ?? [];
    }
}
