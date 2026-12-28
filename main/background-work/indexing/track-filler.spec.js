const { TrackFiller } = require('./track-filler');
const { TrackUpdater } = require('./track-updater');
const { AlbumKeyGenerator } = require('./album-key-generator');
const { TrackFieldCreator } = require('./track-field-creator');
const { MetadataPatcher } = require('./metadata-patcher');
const { MimeTypes } = require('./mime-types');
const { Track } = require('../data/entities/track');

// A song that is marked as failed is hidden from the collection until a full refresh. So a server that falls asleep must
// never mark songs as failed: not being able to open a file says nothing about the song.
describe('TrackFiller and TrackUpdater when a share goes away', () => {
    let logger;
    let read;

    const systemError = (code) => Object.assign(new Error(`${code}: could not open`), { code });
    const filler = () =>
        new TrackFiller(
            { create: (...args) => read(...args) },
            new AlbumKeyGenerator(),
            new TrackFieldCreator(),
            new MetadataPatcher(),
            new MimeTypes(),
            {},
            {},
            logger,
        );
    const goodSong = () => Object.assign(new Track('/share/a.flac'), { trackId: 1, indexingSuccess: 1, replayGainTrackGain: -7 });

    beforeEach(() => {
        logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    });

    it.each(['ENOENT', 'EIO', 'EHOSTDOWN', 'ETIMEDOUT', 'ENOTCONN', 'ESTALE', 'EACCES'])(
        'should leave the song as it was when the file cannot be opened (%s)',
        async (code) => {
            read = () => Promise.reject(systemError(code));
            const track = goodSong();

            await expect(filler().addFileMetadataToTrack(track, false)).rejects.toThrow(code);
            await expect(filler().addReplayGainMetadataToTrack(track)).rejects.toThrow(code);

            expect([track.indexingSuccess, track.replayGainTrackGain]).toEqual([1, -7]);
        },
    );

    it.each([
        ['a plain error', new Error('not a FLAC file')],
        ['a Node error that is not about the disk', Object.assign(new Error('x'), { code: 'ERR_X' })],
    ])('should still mark a damaged file as failed (%s), but not for a ReplayGain-only refresh', async (_, error) => {
        read = () => Promise.reject(error);

        expect((await filler().addFileMetadataToTrack(goodSong(), false)).indexingSuccess).toBe(0);
        expect((await filler().addReplayGainMetadataToTrack(goodSong())).indexingSuccess).toBe(1);
    });

    describe('a refresh', () => {
        const run = async (task, folderReachability) => {
            const songs = [goodSong(), goodSong(), goodSong()];
            const saved = [];
            const repository = { getAllTracks: () => songs, updateTracks: (x) => (saved.push(...x), []) };
            const updater = new TrackUpdater(repository, {}, filler(), { postMessage: jest.fn() }, logger, folderReachability);
            await (task === 'replaygain' ? updater.reindexReplayGainForExistingTracks() : updater.updateTracksThatAreOutOfDateAsync(true));
            return saved;
        };

        it.each(['replaygain', 'full'])('should save nothing for songs that go away halfway (%s)', async (task) => {
            read = () => Promise.reject(systemError('EHOSTDOWN'));

            expect(await run(task)).toEqual([]);
        });

        it('should try songs again that failed before, so they come back with a normal refresh', async () => {
            read = jest.fn(() => Promise.reject(new Error('still damaged')));
            const failed = Object.assign(goodSong(), { indexingSuccess: 0 });
            const verifier = { doesTrackNeedIndexing: () => false, isTrackOutOfDate: () => false };
            const repository = { getAllTracks: () => [goodSong(), failed], updateTracks: jest.fn(() => []) };

            await new TrackUpdater(repository, verifier, filler(), { postMessage: jest.fn() }, logger).updateTracksThatAreOutOfDateAsync();

            expect(repository.updateTracks.mock.calls).toEqual([[[failed]]]);
        });

        it.each(['replaygain', 'full'])('should still save the songs that can be read (%s)', async (task) => {
            let calls = 0;
            read = () => (++calls === 2 ? Promise.reject(systemError('EIO')) : Promise.reject(new Error('damaged')));

            expect(await run(task)).toHaveLength(2);
        });

        it.each(['replaygain', 'full'])('should not even try songs in a folder that cannot be reached (%s)', async (task) => {
            read = jest.fn();

            expect(await run(task, { check: () => () => true })).toEqual([]);
            expect(read).not.toHaveBeenCalled();
        });
    });
});

describe('TrackFiller', () => {
    describe('addFileMetadataToTrack', () => {
        it.each([
            ['set dateAdded to the current date for a new track', 0, 123],
            ['keep dateAdded of an existing track', 99, 99],
        ])('should %s', async (_, dateAdded, expectedDateAdded) => {
            const track = new Track('/home/user/Music/Track 1.mp3');
            track.dateAdded = dateAdded;
            const sut = new TrackFiller(
                { create: () => ({}) },
                { generateAlbumKey: jest.fn(), generateAlbumKey2: jest.fn(), generateAlbumKey3: jest.fn() },
                new TrackFieldCreator(),
                { joinUnsplittableMetadata: () => [] },
                { getMimeTypeForFileExtension: jest.fn() },
                {
                    getFileName: jest.fn(),
                    getFileSizeInBytes: jest.fn(),
                    getDirectoryPath: jest.fn(),
                    getFileExtension: jest.fn(),
                    getDateCreatedInTicks: jest.fn(),
                    getDateModifiedInTicks: jest.fn(),
                },
                { convertDateToTicks: () => 123 },
                { error: jest.fn() },
            );

            await sut.addFileMetadataToTrack(track, false);

            expect(track.indexingSuccess).toBe(1);
            expect(track.dateAdded).toBe(expectedDateAdded);
            expect(track.dateLastSynced).toBe(123);
        });

        it('should keep dateAdded of a CUE track, and ask the dates of its album file, never of its virtual path', async () => {
            const track = Object.assign(new Track('/music/album.flac|1'), {
                audioPath: '/music/album.flac',
                cuePath: '/music/album.cue',
                dateAdded: 99,
            });
            const asked = [];
            const ask = (value) => (x) => {
                asked.push(x);
                return value;
            };
            const cueTrack = { number: 1, title: 'One', performer: '', composer: '', startMs: 0, nextStartMs: undefined, trackCount: 1 };
            const sut = new TrackFiller(
                { create: ask({ durationInMilliseconds: 1000 }) },
                { generateAlbumKey: jest.fn(), generateAlbumKey2: jest.fn(), generateAlbumKey3: jest.fn() },
                new TrackFieldCreator(),
                { joinUnsplittableMetadata: () => [] },
                { getMimeTypeForFileExtension: jest.fn() },
                {
                    getFileName: ask('album.flac'),
                    getFileSizeInBytes: ask(1),
                    getDirectoryPath: ask('/music'),
                    getFileExtension: ask('.flac'),
                    getDateCreatedInTicks: ask(7),
                    getDateModifiedInTicks: ask(8),
                },
                { convertDateToTicks: () => 123 },
                { error: jest.fn() },
                { getTrack: () => ({ ...cueTrack, sheet: { performer: '', title: 'Album', genre: '', year: 0 } }) },
            );

            await sut.addFileMetadataToTrack(track, false);

            expect([track.indexingSuccess, track.dateAdded, track.dateFileCreated, track.dateFileModified]).toEqual([1, 99, 7, 8]);
            expect(new Set(asked)).toEqual(new Set(['/music/album.flac', '/music/album.cue']));
        });
    });
});
