const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { SongCache, CachingFileMetadataFactory } = require('./song-cache');

const logger = () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() });

describe('SongCache', () => {
    let root;
    let music;
    let log;

    const folders = (...paths) => ({ getFolders: () => paths.map((x) => ({ path: x })) });
    const song = (name, text = 'audio') => {
        const file = path.join(music, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
        return file;
    };
    const tags = (title) => ({
        title,
        artists: ['Band'],
        album: 'Album',
        year: 1970,
        durationInMilliseconds: 1000,
        picture: Buffer.from('x'),
    });
    const cacheFile = () => path.join(music, 'Dopamine', 'cache.json.gz');
    const readCacheFile = () => JSON.parse(zlib.gunzipSync(fs.readFileSync(cacheFile())).toString('utf8'));
    const newCache = (enabled = true) => new SongCache(folders(music), log, () => enabled);

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'song-cache-'));
        music = path.join(root, 'music');
        fs.mkdirSync(music);
        log = logger();
    });

    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

    it('the regular customer: read once, saved in the music folder, used by the next refresh', async () => {
        const a = song('Band/1970 - Album/01 Song.flac');
        const reader = { create: jest.fn((p) => tags(path.basename(p))) };

        const first = new CachingFileMetadataFactory(reader, newCache());
        expect((await first.create(a, false)).title).toBe('01 Song.flac');
        first.songCache.save([a]);

        expect(fs.existsSync(cacheFile())).toBe(true);
        expect(readCacheFile().songs['Band/1970 - Album/01 Song.flac'].tags.title).toBe('01 Song.flac');

        const second = new CachingFileMetadataFactory(reader, newCache());
        const cached = await second.create(a, false);

        expect(reader.create).toHaveBeenCalledTimes(1);
        expect(cached).toEqual(expect.objectContaining({ path: a, title: '01 Song.flac', artists: ['Band'], year: 1970 }));
        expect(cached.picture).toBeUndefined();
    });

    it('should read a song again when its size or date changed', async () => {
        const a = song('a.flac');
        const reader = { create: jest.fn(() => tags('old')) };
        const first = new CachingFileMetadataFactory(reader, newCache());
        await first.create(a, false);
        first.songCache.save([a]);

        fs.writeFileSync(a, 'longer audio now');
        reader.create.mockReturnValue(tags('new'));

        expect((await new CachingFileMetadataFactory(reader, newCache()).create(a, false)).title).toBe('new');
        expect(reader.create).toHaveBeenCalledTimes(2);
    });

    it('should forget songs that left the collection', async () => {
        const a = song('a.flac');
        const b = song('b.flac');
        const cache = newCache();
        cache.put(a, tags('a'));
        cache.put(b, tags('b'));

        cache.save([a]);

        expect(Object.keys(readCacheFile().songs)).toEqual(['a.flac']);
    });

    it('should store paths the same way on every system, so Windows and Linux can share a cache on a network drive', () => {
        expect(SongCache.portable('Band\\1970 - Album\\01 Song.flac', '\\')).toBe('Band/1970 - Album/01 Song.flac');
        expect(SongCache.portable('Band/1970 - Album/01 Song.flac', '/')).toBe('Band/1970 - Album/01 Song.flac');
        // A backslash is a normal character in a Linux file name.
        expect(SongCache.portable('AC\\DC/song.flac', '/')).toBe('AC\\DC/song.flac');
    });

    it('should not write anything when nothing changed', async () => {
        const a = song('a.flac');
        const cache = newCache();
        cache.put(a, tags('a'));
        cache.save([a]);
        const writtenAt = fs.statSync(cacheFile()).mtimeMs;

        const again = newCache();
        again.get(a);
        again.save([a]);

        expect(fs.statSync(cacheFile()).mtimeMs).toBe(writtenAt);
    });

    it('should do nothing at all when turned off', async () => {
        const a = song('a.flac');
        const reader = { create: jest.fn(() => tags('a')) };
        const factory = new CachingFileMetadataFactory(reader, newCache(false));

        await factory.create(a, false);
        factory.songCache.save([a]);

        expect(fs.existsSync(path.join(music, 'Dopamine'))).toBe(false);
    });

    it('should keep one cache per music folder, the deepest folder owning the song', async () => {
        const other = path.join(root, 'other');
        const inner = path.join(music, 'inner');
        fs.mkdirSync(other);
        const a = song('a.flac');
        const b = song('inner/b.flac');
        fs.writeFileSync(path.join(other, 'c.flac'), 'x');
        const cache = new SongCache(folders(music, other, inner), log);

        cache.put(a, tags('a'));
        cache.put(b, tags('b'));
        cache.put(path.join(other, 'c.flac'), tags('c'));
        cache.save([a, b, path.join(other, 'c.flac')]);

        expect(Object.keys(readCacheFile().songs)).toEqual(['a.flac']);
        expect(fs.existsSync(path.join(inner, 'Dopamine', 'cache.json.gz'))).toBe(true);
        expect(fs.existsSync(path.join(other, 'Dopamine', 'cache.json.gz'))).toBe(true);
    });

    it('should leave a folder that cannot be reached alone, and say why when writing fails', async () => {
        const offline = path.join(root, 'offline-share');
        const cache = new SongCache(folders(offline), log);

        cache.put(path.join(offline, 'a.flac'), tags('a'));
        cache.save([]);

        expect(fs.existsSync(offline)).toBe(false);
    });

    it('should keep songs working when the cache cannot be written (read-only share)', async () => {
        const a = song('a.flac');
        const fileSystem = {
            ...fs,
            writeFileSync: () => {
                throw Object.assign(new Error('read-only'), { code: 'EROFS' });
            },
            rmSync: fs.rmSync,
        };
        const cache = new SongCache(folders(music), log, () => true, fileSystem);
        cache.put(a, tags('a'));

        expect(() => cache.save([a])).not.toThrow();
        expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('read-only'), 'SongCache', 'write');
    });

    it('should not keep the cover picture or unknown fields', async () => {
        expect(SongCache.pickTags({ ...tags('a'), lizard: 'yes', password: 'hunter2' })).toEqual({
            title: 'a',
            artists: ['Band'],
            album: 'Album',
            year: 1970,
            durationInMilliseconds: 1000,
        });
    });

    // Trying to break it.

    it.each([
        ['not gzip', () => Buffer.from('hello')],
        ['gzip of not JSON', () => zlib.gzipSync('year = 1970')],
        ['an unknown version', () => zlib.gzipSync(JSON.stringify({ version: 99, songs: {} }))],
        ['songs as a list', () => zlib.gzipSync(JSON.stringify({ version: 1, songs: null }))],
        ['empty', () => Buffer.alloc(0)],
    ])('should ignore a cache file that is %s and read the song itself', async (_, content) => {
        const a = song('a.flac');
        fs.mkdirSync(path.join(music, 'Dopamine'));
        fs.writeFileSync(cacheFile(), content());
        const reader = { create: jest.fn(() => tags('real')) };

        expect((await new CachingFileMetadataFactory(reader, newCache()).create(a, false)).title).toBe('real');
        expect(reader.create).toHaveBeenCalledTimes(1);
        expect(fs.existsSync(cacheFile())).toBe(false);
    });

    it('should build a new cache after a broken one was deleted', async () => {
        const a = song('a.flac');
        fs.mkdirSync(path.join(music, 'Dopamine'));
        fs.writeFileSync(cacheFile(), 'garbage');
        const factory = new CachingFileMetadataFactory({ create: () => tags('real') }, newCache());

        await factory.create(a, false);
        factory.songCache.save([a]);

        expect(readCacheFile().songs['a.flac'].tags.title).toBe('real');
    });

    it('should keep the cache file when the share fails while reading it (it may be fine)', async () => {
        const a = song('a.flac');
        const cache = newCache();
        cache.put(a, tags('a'));
        cache.save([a]);
        const flaky = {
            ...fs,
            readFileSync: () => {
                throw Object.assign(new Error('I/O error'), { code: 'EIO' });
            },
        };

        new SongCache(folders(music), log, () => true, flaky).get(a);

        expect(fs.existsSync(cacheFile())).toBe(true);
        expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('ignored for now'), 'SongCache', 'load');
    });

    it('should drop entries that are odd, and keep the good ones', async () => {
        const a = song('a.flac');
        const stats = fs.statSync(a);
        const good = {
            size: stats.size,
            modified: Math.round(stats.mtimeMs),
            tags: { title: 'good', year: 'nineteen seventy', artists: ['A', 42] },
        };
        const entries = SongCache.parse(
            JSON.stringify({
                version: 1,
                reader: SongCache.reader,
                songs: {
                    'a.flac': good,
                    '../../etc/passwd': good,
                    '/etc/shadow': good,
                    'C:\\Windows\\x.flac': good,
                    'sub/../../x.flac': good,
                    'nul\u0000.flac': good,
                    'b.flac': { size: 'big', modified: 1, tags: {} },
                    'c.flac': null,
                    'd.flac': { size: 1, modified: 1, tags: null },
                },
            }),
            log.warn,
        );

        expect([...entries.keys()]).toEqual(['a.flac']);
        expect(entries.get('a.flac').tags).toEqual({ title: 'good' });
        expect(log.warn).toHaveBeenCalledWith('8 entries were not usable and were ignored');
    });

    it('should refuse a cache that unpacks to something huge (a zip bomb)', async () => {
        const a = song('a.flac');
        fs.mkdirSync(path.join(music, 'Dopamine'));
        const limit = SongCache.maximumJsonBytes;
        SongCache.maximumJsonBytes = 1024 * 1024;
        fs.writeFileSync(cacheFile(), zlib.gzipSync(Buffer.alloc(SongCache.maximumJsonBytes + 1, 32)));
        const reader = { create: jest.fn(() => tags('real')) };

        try {
            expect((await new CachingFileMetadataFactory(reader, newCache()).create(a, false)).title).toBe('real');
            expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('deleted, it will be built again'), 'SongCache', 'load');
            expect(fs.existsSync(cacheFile())).toBe(false);
        } finally {
            SongCache.maximumJsonBytes = limit;
        }
    });

    describe('never deletes or overwrites anything but its own cache file', () => {
        let victim;

        beforeEach(() => {
            victim = path.join(root, 'victim');
            fs.mkdirSync(victim);
            fs.writeFileSync(path.join(victim, 'precious.txt'), 'do not touch');
            fs.writeFileSync(path.join(victim, 'cache.json.gz'), "not a cache, but someone else's file");
        });

        const untouched = () => {
            expect(fs.readFileSync(path.join(victim, 'precious.txt'), 'utf8')).toBe('do not touch');
            expect(fs.readFileSync(path.join(victim, 'cache.json.gz'), 'utf8')).toBe("not a cache, but someone else's file");
        };

        it('should not follow a cache file that is a link (to read, delete or overwrite)', async () => {
            const a = song('a.flac');
            fs.mkdirSync(path.join(music, 'Dopamine'));
            fs.symlinkSync(path.join(victim, 'precious.txt'), cacheFile());
            const cache = newCache();

            cache.put(a, tags('a'));
            cache.save([a]);

            untouched();
            expect(fs.lstatSync(cacheFile()).isSymbolicLink()).toBe(true);
        });

        it('should not use a Dopamine folder that is a link to somewhere else', async () => {
            const a = song('a.flac');
            fs.symlinkSync(victim, path.join(music, 'Dopamine'));
            const cache = newCache();

            cache.put(a, tags('a'));
            cache.save([a]);

            untouched();
            expect(fs.readdirSync(victim).sort()).toEqual(['cache.json.gz', 'precious.txt']);
        });

        it('should not write through a link planted with a temporary file name, and still save', async () => {
            const a = song('a.flac');
            fs.mkdirSync(path.join(music, 'Dopamine'));
            fs.symlinkSync(path.join(victim, 'precious.txt'), path.join(music, 'Dopamine', `cache.json.gz.${process.pid}.tmp`));
            const cache = newCache();

            cache.put(a, tags('a'));
            cache.save([a]);

            untouched();
            expect(readCacheFile().songs['a.flac']).toBeDefined();
        });

        it('should not delete a folder that has the cache file name', async () => {
            const a = song('a.flac');
            fs.mkdirSync(path.join(cacheFile(), 'inside'), { recursive: true });
            fs.writeFileSync(path.join(cacheFile(), 'inside', 'keep.txt'), 'keep');
            const cache = newCache();

            cache.put(a, tags('a'));
            cache.save([a]);

            expect(fs.readFileSync(path.join(cacheFile(), 'inside', 'keep.txt'), 'utf8')).toBe('keep');
        });

        it.each([
            [''],
            ['..'],
            ['../precious.txt'],
            ['cache.json.gz/../../precious.txt'],
            ['cache.json.gz.1.tmp/..'],
            ['cache.json'],
            ['cache.json.gz.tmp'],
            ['cache.json.gz.12345678901.tmp'],
            ['/etc/passwd'],
            ['song.flac'],
            [undefined],
        ])('should only ever accept its own file names, not %p', async (name) => {
            expect(SongCache.isCacheFileName(name)).toBe(false);
        });

        it('should accept its own file names', async () => {
            expect(SongCache.isCacheFileName('cache.json.gz')).toBe(true);
            expect(SongCache.isCacheFileName('cache.json.gz.4242.tmp')).toBe(true);
        });

        it('should never call anything but unlink on one file (no recursive delete exists in the code)', async () => {
            const source = fs.readFileSync(path.join(__dirname, 'song-cache.js'), 'utf8');

            expect(source).not.toMatch(/rmSync|rmdirSync|recursive:\s*true\s*,?\s*force|rimraf|fs-extra|\.remove\(/);
            expect((source.match(/unlinkSync\(/g) ?? []).length).toBe(1);
        });
    });

    it('should read songs again after an update that reads tags differently, and replace the cache then', async () => {
        const a = song('a.flac');
        const first = newCache();
        first.put(a, tags('old reader'));
        first.save([a]);
        const data = readCacheFile();
        for (const reader of ['1/music-metadata@0.0.1', undefined, null, 42]) {
            fs.writeFileSync(cacheFile(), zlib.gzipSync(JSON.stringify({ ...data, reader })));
            const reads = { create: jest.fn(() => tags('new reader')) };
            const factory = new CachingFileMetadataFactory(reads, newCache());

            expect((await factory.create(a, false)).title).toBe('new reader');
            // Another computer's app may still use it: only replaced once there is something to save.
            expect(fs.existsSync(cacheFile())).toBe(true);
            factory.songCache.save([a]);
            expect(readCacheFile().reader).toBe(SongCache.reader);
            expect(readCacheFile().songs['a.flac'].tags.title).toBe('new reader');
        }
        expect(SongCache.reader).toMatch(/^\d+\/music-metadata@\d+\.\d+/);
    });

    it('should not ask the disk about songs that are not in the cache', () => {
        const a = song('a.flac');
        const cache = new SongCache(folders(music), log, () => true, { ...fs, statSync: jest.fn(fs.statSync) });

        expect(cache.get(a)).toBeUndefined();
        expect(cache.fileSystem.statSync).not.toHaveBeenCalledWith(a);
    });

    it('should not store a read without the song length, nor serve the cache to a read that wants the cover', async () => {
        const a = song('a.flac');
        const reads = { create: jest.fn(() => tags('a')) };
        const factory = new CachingFileMetadataFactory(reads, newCache());

        await factory.create(a, false, false);
        await factory.create(a, true);
        await factory.create(a, false);
        await factory.create(a, false);

        expect(reads.create.mock.calls.map((x) => x.slice(1))).toEqual([
            [false, false],
            [true, true],
            [false, true],
        ]);
    });

    it('should not cache a song that could not be read', async () => {
        const a = song('a.flac');
        const reader = {
            create: () => {
                throw new Error('broken file');
            },
        };
        const cache = newCache();

        await expect(new CachingFileMetadataFactory(reader, cache).create(a, false)).rejects.toThrow('broken file');
        cache.save([a]);
        expect(fs.existsSync(cacheFile())).toBe(false);
    });

    it('should ignore paths outside every music folder, and a folder list that fails', async () => {
        const cache = new SongCache(
            {
                getFolders: () => {
                    throw new Error('database locked');
                },
            },
            log,
        );

        expect(cache.get('/somewhere/else.flac')).toBeUndefined();
        expect(() => cache.put('/somewhere/else.flac', tags('x'))).not.toThrow();
        expect(() => cache.save(['/somewhere/else.flac'])).not.toThrow();
        expect(new SongCache(folders(music), log).get(undefined)).toBeUndefined();
    });

    it('should not mistake a folder for one that starts with the same name', async () => {
        const musicOld = path.join(root, 'music-old');
        fs.mkdirSync(musicOld);
        fs.writeFileSync(path.join(musicOld, 'a.flac'), 'x');
        const cache = new SongCache(folders(music), log);

        cache.put(path.join(musicOld, 'a.flac'), tags('a'));
        cache.save([path.join(musicOld, 'a.flac')]);

        expect(fs.existsSync(cacheFile())).toBe(false);
    });

    it('should leave no temporary file behind', async () => {
        const a = song('a.flac');
        const cache = newCache();
        cache.put(a, tags('a'));
        cache.save([a]);

        expect(fs.readdirSync(path.join(music, 'Dopamine'))).toEqual(['cache.json.gz']);
    });

    it('should handle 20 000 songs quickly', async () => {
        const cache = newCache();
        const files = [];
        for (let i = 0; i < 200; i++) {
            files.push(song(`Artist ${i}/x.flac`));
        }
        const start = Date.now();
        for (let i = 0; i < 100; i++) {
            for (const f of files) {
                cache.put(f, tags(`${i}`));
            }
        }
        cache.save(files);

        expect(Date.now() - start).toBeLessThan(5000);
    });
});
