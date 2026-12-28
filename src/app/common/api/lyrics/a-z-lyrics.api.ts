import { ILyricsApi } from './i-lyrics.api';
import { Injectable } from '@angular/core';
import { Lyrics } from './lyrics';
import { HttpClient } from '@angular/common/http';
import { StringUtils } from '../../utils/string-utils';
import { firstValueFrom } from 'rxjs';

@Injectable()
export class AZLyricsApi implements ILyricsApi {
    /** The lyrics have no class or id: they are the 15th node of the middle column. */
    private static readonly lyricsPosition: number = 14;

    public constructor(private httpClient: HttpClient) {}

    public get sourceName(): string {
        return 'AZLyrics';
    }

    public async getLyricsAsync(artist: string, title: string): Promise<Lyrics> {
        const url: string = this.buildUrl(artist, title);
        const response: string = await firstValueFrom(this.httpClient.get(url, { responseType: 'text' }));

        // The browser's own parser: a document made this way runs no scripts and loads nothing.
        const page: Document = new DOMParser().parseFromString(response, 'text/html');
        const lyricsNodes: Node[] = Array.from(
            page.querySelector('.col-xs-12.col-lg-8.text-center')?.childNodes[AZLyricsApi.lyricsPosition]?.childNodes ?? [],
        );

        // Text nodes hold the lines, each starting with a line break. The first two nodes are a line break and a comment.
        const lyrics: string = lyricsNodes
            .slice(2)
            .filter((node: Node) => node.nodeType === Node.TEXT_NODE || node.nodeType === Node.COMMENT_NODE)
            .map((node: Node) => `${(node.nodeValue ?? '').substring(1)}\n`)
            .join('')
            .slice(0, -2);

        return new Lyrics(this.sourceName, lyrics);
    }

    private buildUrl(artist: string, title: string): string {
        return `https://azlyrics.com/lyrics/${this.sanitizeForLink(artist)}/${this.sanitizeForLink(title)}.html`;
    }

    private sanitizeForLink(data: string): string {
        data = StringUtils.removeAccents(data);
        data = data.replace(/\W/g, '');
        data = data.toLowerCase();

        return data;
    }
}
