const { TrackRepositoryMock } = require('../mocks/track-repository-mock');
const { WorkerProxyMock } = require('../mocks/worker-proxy-mock');
const { FileAccessMock } = require('../mocks/file-access-mock');
const { LoggerMock } = require('../mocks/logger-mock');
const { FolderTrackRepositoryMock } = require('../mocks/folder-track-repository-mock');
const { FolderRepositoryMock } = require('../mocks/folder-repository-mock');
const { TrackRemover } = require('./track-remover');
const { Track } = require('../data/entities/track');

describe('TrackRemover', () => {
    let folderTrackRepositoryMock;
    let trackRepositoryMock;
    let fileAccessMock;
    let workerProxyMock;
    let loggerMock;

    beforeEach(() => {
        folderTrackRepositoryMock = new FolderTrackRepositoryMock();
        trackRepositoryMock = new TrackRepositoryMock();
        fileAccessMock = new FileAccessMock();
        workerProxyMock = new WorkerProxyMock();
        loggerMock = new LoggerMock();
    });

    function createSut() {
        return new TrackRemover(folderTrackRepositoryMock, trackRepositoryMock, fileAccessMock, workerProxyMock, loggerMock);
    }

    describe('removeTracksInExcludedFoldersAsync', () => {
        const track = (trackId, trackPath, audioPath = '') => Object.assign(new Track(trackPath), { trackId, audioPath });
        let folderRepositoryMock;

        beforeEach(() => {
            folderRepositoryMock = new FolderRepositoryMock();
            trackRepositoryMock.getAllTracksReturnValue = [
                track(1, '/music/a.flac'),
                track(2, '/music/no/b.flac'),
                track(3, '/music/no/deep/album.flac|1', '/music/no/deep/album.flac'),
                track(4, '/music/no/deep/album.flac|2', '/music/no/deep/album.flac'),
                track(5, '/music/nothing/c.flac'),
                track(6, '/music/album.flac|1', '/music/album.flac'),
            ];
        });

        const run = async () => {
            const sut = new TrackRemover(
                folderTrackRepositoryMock,
                trackRepositoryMock,
                fileAccessMock,
                workerProxyMock,
                loggerMock,
                { getTrack: () => undefined },
                { check: () => () => false },
                folderRepositoryMock,
            );
            await sut.removeTracksInExcludedFoldersAsync();
            return trackRepositoryMock.deleteTrackCalls;
        };

        it('should remove normal songs and CUE songs in an excluded folder, and nothing else', async () => {
            folderRepositoryMock.getExcludedFoldersReturnValues = [{ folderId: 1, path: '/music/no' }];

            expect(await run()).toEqual([2, 3, 4]);
            expect(workerProxyMock.postMessageCalls.filter((x) => x.type === 'removingTracks')).toHaveLength(1);
        });

        it.each([
            ['nothing is excluded', []],
            ['the excluded folder has no songs', [{ folderId: 1, path: '/other' }]],
        ])('should remove nothing when %s', async (_, excluded) => {
            folderRepositoryMock.getExcludedFoldersReturnValues = excluded;

            expect(await run()).toEqual([]);
            expect(workerProxyMock.postMessageCalls).toHaveLength(0);
        });

        it.each([
            [
                'cannot be read',
                {
                    getExcludedFolders: () => {
                        throw new Error('no such table: ExcludedFolder');
                    },
                },
            ],
            ['are not given', undefined],
        ])('should remove nothing, and not throw, when the excluded folders %s', async (_, repository) => {
            folderRepositoryMock = repository;

            expect(await run()).toEqual([]);
        });
    });

    describe('removeTracksThatDoNoNotBelongToFolders', () => {
        it('should get the number of tracks that do not belong to folders', async () => {
            // Arrange
            const sut = createSut();

            // Act
            await sut.removeTracksThatDoNoNotBelongToFoldersAsync();

            // Assert
            expect(trackRepositoryMock.getNumberOfTracksThatDoNotBelongFoldersCalls).toBe(1);
        });

        it('should notify that track are being removed, if there are tracks that do not belong to folders.', async () => {
            // Arrange
            trackRepositoryMock.getNumberOfTracksThatDoNotBelongFoldersReturnValue = 2;
            const sut = createSut();

            // Act
            await sut.removeTracksThatDoNoNotBelongToFoldersAsync();

            // Assert
            expect(workerProxyMock.postMessageCalls.filter((x) => x.type === 'removingTracks').length).toBe(1);
        });

        it('should not notify that track are being removed, if there are no tracks that do not belong to folders.', async () => {
            // Arrange
            trackRepositoryMock.getNumberOfTracksThatDoNotBelongFoldersReturnValue = 0;
            const sut = createSut();

            // Act
            await sut.removeTracksThatDoNoNotBelongToFoldersAsync();

            // Assert
            expect(workerProxyMock.postMessageCalls.filter((x) => x.type === 'removingTracks').length).toBe(0);
        });

        it('should delete tracks that do not belong to folders from the database, if there are tracks that do not belong to folders.', async () => {
            // Arrange
            trackRepositoryMock.getNumberOfTracksThatDoNotBelongFoldersReturnValue = 2;
            const sut = createSut();

            // Act
            await sut.removeTracksThatDoNoNotBelongToFoldersAsync();

            // Assert
            expect(trackRepositoryMock.deleteTracksThatDoNotBelongFoldersCalls).toBe(1);
        });

        it('should not delete tracks that do not belong to folders from the database, if there are no tracks that do not belong to folders.', async () => {
            // Arrange
            trackRepositoryMock.getNumberOfTracksThatDoNotBelongFoldersReturnValue = 0;
            const sut = createSut();

            // Act
            await sut.removeTracksThatDoNoNotBelongToFoldersAsync();

            // Assert
            expect(trackRepositoryMock.deleteTracksThatDoNotBelongFoldersCalls).toBe(0);
        });
    });

    describe('removeTracksThatAreNotFoundOnDiskAsync', () => {
        it('should get all tracks from the database', async () => {
            // Arrange
            const sut = createSut();

            // Act
            await sut.removeTracksThatAreNotFoundOnDiskAsync();

            // Assert
            expect(trackRepositoryMock.getAllTracksCalls).toBe(1);
        });

        it('should check if a path exists for each track in the database', async () => {
            // Arrange
            const track1 = new Track('/home/user/Music/Track 1.mp3');
            const track2 = new Track('/home/user/Music/Track 2.mp3');
            trackRepositoryMock.getAllTracksReturnValue = [track1, track2];
            const sut = createSut();

            // Act
            await sut.removeTracksThatAreNotFoundOnDiskAsync();

            // Assert
            expect(fileAccessMock.pathExistsCalls.filter((x) => x === track1.path).length).toBe(1);
            expect(fileAccessMock.pathExistsCalls.filter((x) => x === track2.path).length).toBe(1);
        });

        it('should not check if a path exists if there are no tracks in the in the database', async () => {
            // Arrange
            trackRepositoryMock.getAllTracksReturnValue = [];
            const sut = createSut();

            // Act
            await sut.removeTracksThatAreNotFoundOnDiskAsync();

            // Assert
            expect(fileAccessMock.pathExistsCalls.length).toBe(0);
        });

        it('should delete a track from the database if its file is not found on disk', async () => {
            // Arrange
            const track1 = new Track('/home/user/Music/Track 1.mp3');
            track1.trackId = 1;
            trackRepositoryMock.getAllTracksReturnValue = [track1];
            fileAccessMock.pathExistsReturnValues = { '/home/user/Music/Track 1.mp3': false };
            const sut = createSut();

            // Act
            await sut.removeTracksThatAreNotFoundOnDiskAsync();

            // Assert
            expect(trackRepositoryMock.deleteTrackCalls.filter((x) => x === track1.trackId).length).toBe(1);
        });

        it('should delete a track from the database if its file is found on disk', async () => {
            // Arrange
            const track1 = new Track('/home/user/Music/Track 1.mp3');
            track1.trackId = 1;
            trackRepositoryMock.getAllTracksReturnValue = [track1];
            fileAccessMock.pathExistsReturnValues = { '/home/user/Music/Track 1.mp3': true };
            const sut = createSut();

            // Act
            await sut.removeTracksThatAreNotFoundOnDiskAsync();

            // Assert
            expect(trackRepositoryMock.deleteTrackCalls.length).toBe(0);
        });

        it('should notify only once that tracks that are not found on disk are being removed', async () => {
            // Arrange
            const track1 = new Track('/home/user/Music/Track 1.mp3');
            track1.trackId = 1;
            const track2 = new Track('/home/user/Music/Track 2.mp3');
            track2.trackId = 2;
            trackRepositoryMock.getAllTracksReturnValue = [track1, track2];
            fileAccessMock.pathExistsReturnValues = {
                '/home/user/Music/Track 1.mp3': false,
                '/home/user/Music/Track 2.mp3': false,
            };

            const sut = createSut();

            // Act
            await sut.removeTracksThatAreNotFoundOnDiskAsync();

            // Assert
            expect(workerProxyMock.postMessageCalls.filter((x) => x.type === 'removingTracks').length).toBe(1);
        });

        it('should not notify that tracks are being removed as long as they are found on disk', async () => {
            // Arrange
            const track1 = new Track('/home/user/Music/Track 1.mp3');
            track1.trackId = 1;
            const track2 = new Track('/home/user/Music/Track 2.mp3');
            track2.trackId = 2;
            trackRepositoryMock.getAllTracksReturnValue = [track1, track2];
            fileAccessMock.pathExistsReturnValues = {
                '/home/user/Music/Track 1.mp3': true,
                '/home/user/Music/Track 2.mp3': true,
            };

            const sut = createSut();

            // Act
            await sut.removeTracksThatAreNotFoundOnDiskAsync();

            // Assert
            expect(workerProxyMock.postMessageCalls.filter((x) => x.type === 'removingTracks').length).toBe(0);
        });
    });

    describe('removeFolderTracksForInexistingTracks', () => {
        it('should get the number of folder tracks for inexisting tracks', async () => {
            // Arrange
            const sut = createSut();

            // Act
            await sut.removeFolderTracksForInexistingTracksAsync();

            // Assert
            expect(folderTrackRepositoryMock.getNumberOfFolderTracksForInexistingTracksCalls).toBe(1);
        });

        it('should notify that track are being removed, if there are folder tracks for inexisting tracks.', async () => {
            // Arrange
            folderTrackRepositoryMock.getNumberOfFolderTracksForInexistingTracksReturnValue = 2;
            const sut = createSut();

            // Act
            await sut.removeFolderTracksForInexistingTracksAsync();

            // Assert
            expect(workerProxyMock.postMessageCalls.filter((x) => x.type === 'removingTracks').length).toBe(1);
        });

        it('should not notify that track are being removed, if there are no folder tracks for inexisting tracks.', async () => {
            // Arrange
            folderTrackRepositoryMock.getNumberOfFolderTracksForInexistingTracksReturnValue = 0;
            const sut = createSut();

            // Act
            await sut.removeFolderTracksForInexistingTracksAsync();

            // Assert
            expect(workerProxyMock.postMessageCalls.filter((x) => x.type === 'removingTracks').length).toBe(0);
        });

        it('should delete folder tracks from the database, if there are folder tracks for indexisting tracks.', async () => {
            // Arrange
            folderTrackRepositoryMock.getNumberOfFolderTracksForInexistingTracksReturnValue = 2;
            const sut = createSut();

            // Act
            await sut.removeFolderTracksForInexistingTracksAsync();

            // Assert
            expect(folderTrackRepositoryMock.deleteFolderTracksForInexistingTracksCalls).toBe(1);
        });

        it('should not delete folder tracks from the database, if there are no folder tracks for indexisting tracks.', async () => {
            // Arrange
            folderTrackRepositoryMock.getNumberOfFolderTracksForInexistingTracksReturnValue = 0;
            const sut = createSut();

            // Act
            await sut.removeFolderTracksForInexistingTracksAsync();

            // Assert
            expect(folderTrackRepositoryMock.deleteFolderTracksForInexistingTracksCalls).toBe(0);
        });
    });
});
