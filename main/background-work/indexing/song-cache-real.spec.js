const fs = require('fs');
const os = require('os');
const path = require('path');
const { SongCache, CachingFileMetadataFactory } = require('./song-cache');

// Runs with the real tag reader (music-metadata is an ES module): npm run test:esm.
const logger = () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() });

describe('SongCache with the real tag reader', () => {
    const { FileMetadataFactory } = require('./file-metadata.factory');
    let root;

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'song-cache-real-'));
        fs.copyFileSync(path.join(__dirname, 'test-data', 'audio', 'alac-1s.m4a'), path.join(root, 'song.m4a'));
    });

    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

    it('should give the same details from the cache as from the file', async () => {
        const file = path.join(root, 'song.m4a');
        const folders = { getFolders: () => [{ path: root }] };
        const first = new CachingFileMetadataFactory(new FileMetadataFactory(), new SongCache(folders, logger()));
        const fromFile = await first.create(file, false);
        first.songCache.save([file]);

        const reader = { create: jest.fn() };
        const fromCache = await new CachingFileMetadataFactory(reader, new SongCache(folders, logger())).create(file, false);

        expect(reader.create).not.toHaveBeenCalled();
        expect(fromCache).toEqual({ path: file, picture: undefined, ...SongCache.pickTags(fromFile) });
        expect(fromCache.durationInMilliseconds).toBeGreaterThan(0);
    });
});
