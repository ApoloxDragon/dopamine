import { AZLyricsApi } from './a-z-lyrics.api';
import { HttpClient } from '@angular/common/http';
import { of } from 'rxjs';

describe('AZLyricsApi', () => {
    it('should remove accents from artist and title while preserving the existing slug format', () => {
        // Arrange
        const api = new AZLyricsApi({} as unknown as HttpClient);
        const buildUrl = (api as unknown as { buildUrl: (artist: string, title: string) => string }).buildUrl;

        // Act
        const url = buildUrl.call(api, 'Beyoncé', 'Corazón & Más!');

        // Assert
        expect(url).toEqual('https://azlyrics.com/lyrics/beyonce/corazonmas.html');
    });

    describe('getLyricsAsync', () => {
        const page = (lyrics: string): string =>
            `<html><body><div class="col-xs-12 col-lg-8 text-center">\n<div></div>\n<div></div>\n<div></div>\n<b>"Song"</b>\n<br>\n<br>\n<span></span>${lyrics}</div></body></html>`;
        const lyricsOf = async (html: string): Promise<string> =>
            (await new AZLyricsApi({ get: () => of(html) } as unknown as HttpClient).getLyricsAsync('Band', 'Song')).text;

        it('should read the lines of the lyrics, with empty lines and special characters', async () => {
            const html = page('<div>\n<!-- usage note -->\nfirst line<br>\n<br>\nCorazón &amp; más<br>\n</div>');

            expect(await lyricsOf(html)).toBe('first line\n\nCorazón & más');
        });

        it('should not run or load anything from the page', async () => {
            const html = page(
                '<div>\n<!-- x -->\nline<script>globalThis.hacked = 1</script><img src="x" onerror="globalThis.hacked = 1"><br>\nlast\n</div>',
            );

            expect(await lyricsOf(html)).toContain('line');
            expect((globalThis as unknown as { hacked?: number }).hacked).toBeUndefined();
        });

        it.each([
            ['an empty answer', ''],
            ['a page without lyrics', '<html><body>Not found</body></html>'],
            ['a page that asks for a captcha', '<div class="col-xs-12 col-lg-8 text-center">Are you a robot?</div>'],
            ['something that is not a page', '\0\u0001{"a":1}'],
        ])('should give no lyrics for %s', async (_, html) => {
            expect(await lyricsOf(html)).toBe('');
        });

        it('should read a deeply nested page without getting stuck', async () => {
            const html = page(`<div>\n<!-- x -->\nline<br>\n${'<b>'.repeat(5000)}deep${'</b>'.repeat(5000)}\n</div>`);

            expect(await lyricsOf(html)).toContain('line');
        });
    });
});
