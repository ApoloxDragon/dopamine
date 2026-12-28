import { createHash } from 'crypto';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { DateTime } from '../../common/date-time';
import { IMock, Mock } from 'typemoq';
import { LyricsSourceType } from '../../common/api/lyrics/lyrics-source-type';
import { DesktopBase } from '../../common/io/desktop.base';
import { FileAccess } from '../../common/io/file-access';
import { Logger } from '../../common/logger';
import { TextSanitizer } from '../../common/text-sanitizer';
import { TrackModel } from '../track/track-model';
import { LyricsCache } from './lyrics-cache';
import { LyricsModel } from './lyrics-model';

describe('LyricsCache', () => {
    let directory: string;
    let desktop: IMock<DesktopBase>;
    let logger: IMock<Logger>;
    let cache: LyricsCache;

    function track(artist: string, title: string, album: string = ''): TrackModel {
        const mock = Mock.ofType<TrackModel>();
        mock.setup((x) => x.rawFirstArtist).returns(() => artist);
        mock.setup((x) => x.rawTitle).returns(() => title);
        mock.setup((x) => x.rawAlbumTitle).returns(() => album);
        return mock.object;
    }

    async function saveLyrics(song: TrackModel, text: string): Promise<void> {
        await cache.saveLyricsAsync(song, LyricsModel.plain(song, 'source', LyricsSourceType.online, text));
    }

    beforeEach(async () => {
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dopamine-lyrics-test-'));
        desktop = Mock.ofType<DesktopBase>();
        desktop.setup((x) => x.getMusicDirectory()).returns(() => directory);
        logger = Mock.ofType<Logger>();
        cache = new LyricsCache(new TextSanitizer(), desktop.object, logger.object, new FileAccess(new DateTime()));
    });

    afterEach(async () => {
        await fs.remove(directory);
    });

    it('saves and reads lyrics using a sanitized, readable filename', async () => {
        const song = track('AC/DC', 'Song: Title', 'Album?');
        await saveLyrics(song, 'lyrics');

        const files = await fs.readdir(path.join(directory, 'Dopamine', 'Lyrics'));
        expect(files).toHaveLength(1);
        expect(files[0]).toMatch(/^ACDC - Song Title - Album - [a-f0-9]{16}\.json$/);
        expect((await cache.getLyricsAsync(song)).plainText).toBe('lyrics');
    });

    it('keeps synced lyrics synced the next time', async () => {
        const song = track('Fleshgod Apocalypse', 'The Violation', 'Agony');
        await cache.saveLyricsAsync(
            song,
            LyricsModel.timed(song, 'LRCLIB', LyricsSourceType.online, 'one\ntwo', ['one', 'two'], [1.5, 20]),
        );

        const cached = await cache.getLyricsAsync(song);

        expect([cached.plainText, cached.textLines, cached.startTimeStamps]).toEqual(['one\ntwo', ['one', 'two'], [1.5, 20]]);
    });

    it.each([
        ['fewer times than lines', { lines: ['a', 'b'], times: [1] }],
        ['a time that is text', { lines: ['a'], times: ['1'] }],
        ['a negative time', { lines: ['a'], times: [-1] }],
        ['no arrays', { lines: 'a', times: 1 }],
        ['a line that is not text', { lines: [null], times: [1] }],
    ])('falls back to the plain text for a cache file with %s', async (_, broken) => {
        const song = track('Artist', 'Title');
        await saveLyrics(song, 'plain');
        const folder = path.join(directory, 'Dopamine', 'Lyrics');
        const file = path.join(folder, (await fs.readdir(folder))[0]);
        await fs.writeJson(file, { sourceName: 'x', text: 'plain', ...broken });

        const cached = await cache.getLyricsAsync(song);

        expect([cached.plainText, cached.startTimeStamps]).toEqual(['plain', []]);
    });

    it('reads synced lyrics saved under the field names of the official app', async () => {
        const song = track('Artist', 'Title');
        await saveLyrics(song, 'plain');
        const folder = path.join(directory, 'Dopamine', 'Lyrics');
        const file = path.join(folder, (await fs.readdir(folder))[0]);
        await fs.writeJson(file, { sourceName: 'x', text: 'one\ntwo', textLines: ['one', 'two'], startTimeStamps: [1, 2] });

        const cached = await cache.getLyricsAsync(song);

        expect([cached.textLines, cached.startTimeStamps]).toEqual([
            ['one', 'two'],
            [1, 2],
        ]);
    });

    it('does not take synced lyrics from the official field names when they are broken', async () => {
        const song = track('Artist', 'Title');
        await saveLyrics(song, 'plain');
        const folder = path.join(directory, 'Dopamine', 'Lyrics');
        const file = path.join(folder, (await fs.readdir(folder))[0]);
        await fs.writeJson(file, { sourceName: 'x', text: 'plain', textLines: ['a', 'b'], startTimeStamps: [1] });

        expect((await cache.getLyricsAsync(song)).startTimeStamps).toEqual([]);
    });

    it('keeps tracks with the same sanitized name separate', async () => {
        const first = track('Artist', 'A/B');
        const second = track('Artist', 'AB');
        await saveLyrics(first, 'first');
        await saveLyrics(second, 'second');

        expect(await fs.readdir(path.join(directory, 'Dopamine', 'Lyrics'))).toHaveLength(2);
        expect((await cache.getLyricsAsync(first)).plainText).toBe('first');
        expect((await cache.getLyricsAsync(second)).plainText).toBe('second');
    });

    it('saves long multibyte names without exceeding filesystem filename limits', async () => {
        const song = track('Artist', '漢'.repeat(150), 'Album');
        await saveLyrics(song, 'lyrics');

        const files = await fs.readdir(path.join(directory, 'Dopamine', 'Lyrics'));
        expect(files).toHaveLength(1);
        expect(Buffer.byteLength(files[0], 'utf8')).toBeLessThanOrEqual(255);
        expect((await cache.getLyricsAsync(song)).plainText).toBe('lyrics');
    });

    it('reads legacy hash-only entries when no readable entry exists', async () => {
        const song = track('Artist', 'Title', 'Album');
        const key = createHash('sha256')
            .update(JSON.stringify(['Artist', 'Title', 'Album']))
            .digest('hex');
        const lyricsDirectory = path.join(directory, 'Dopamine', 'Lyrics');
        await fs.ensureDir(lyricsDirectory);
        await fs.writeJson(path.join(lyricsDirectory, `${key}.json`), { sourceName: 'legacy', text: 'old lyrics' });

        const lyrics = await cache.getLyricsAsync(song);
        expect(lyrics.sourceName).toBe('legacy');
        expect(lyrics.plainText).toBe('old lyrics');

        await saveLyrics(song, 'new lyrics');
        expect((await cache.getLyricsAsync(song)).plainText).toBe('new lyrics');
    });
});
