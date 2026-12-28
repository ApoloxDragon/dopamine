import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Subscription } from 'rxjs';
import { IMock, It, Mock, Times } from 'typemoq';
import { DateTime } from '../../common/date-time';
import { Logger } from '../../common/logger';
import { TrackModel } from '../track/track-model';
import { CollectionService } from './collection.service';
import { TrackRepositoryBase } from '../../data/repositories/track-repository.base';
import { DesktopBase } from '../../common/io/desktop.base';
import { FileAccessBase } from '../../common/io/file-access.base';
import { PlaybackService } from '../playback/playback.service';
import { TranslatorServiceBase } from '../translator/translator.service.base';
import { Track } from '../../data/entities/track';
import { CollectionServiceBase } from './collection.service.base';
import { SettingsMock } from '../../testing/settings-mock';

describe('CollectionService', () => {
    let playbackServiceMock: IMock<PlaybackService>;
    let trackRepositoryMock: IMock<TrackRepositoryBase>;
    let desktopMock: IMock<DesktopBase>;
    let fileAccessMock: IMock<FileAccessBase>;
    let loggerMock: IMock<Logger>;
    let settingsMock: any;

    let dateTimeMock: IMock<DateTime>;
    let translatorServiceMock: IMock<TranslatorServiceBase>;

    let service: CollectionServiceBase;

    let track1: Track;
    let track2: Track;
    let track3: Track;
    let trackModel1: TrackModel;
    let trackModel2: TrackModel;
    let trackModel3: TrackModel;

    beforeEach(() => {
        playbackServiceMock = Mock.ofType<PlaybackService>();
        trackRepositoryMock = Mock.ofType<TrackRepositoryBase>();
        desktopMock = Mock.ofType<DesktopBase>();
        fileAccessMock = Mock.ofType<FileAccessBase>();
        loggerMock = Mock.ofType<Logger>();
        settingsMock = new SettingsMock();

        dateTimeMock = Mock.ofType<DateTime>();
        translatorServiceMock = Mock.ofType<TranslatorServiceBase>();

        track1 = new Track('path1');
        track1.trackId = 1;
        trackModel1 = new TrackModel(track1, dateTimeMock.object, translatorServiceMock.object, settingsMock);
        track2 = new Track('path2');
        track2.trackId = 2;
        trackModel2 = new TrackModel(track2, dateTimeMock.object, translatorServiceMock.object, settingsMock);
        track3 = new Track('path3');
        track3.trackId = 3;
        trackModel3 = new TrackModel(track3, dateTimeMock.object, translatorServiceMock.object, settingsMock);

        service = new CollectionService(
            playbackServiceMock.object,
            trackRepositoryMock.object,
            desktopMock.object,
            fileAccessMock.object,
            loggerMock.object,
        );
    });

    describe('constructor', () => {
        it('should create', () => {
            // Arrange

            // Act

            // Assert
            expect(service).toBeDefined();
        });

        it('should define collectionChanged$', () => {
            // Arrange

            // Act

            // Assert
            expect(service.collectionChanged$).toBeDefined();
        });
    });

    describe('deleteTracksAsync', () => {
        function createCueTrackModel(trackNumber: number): TrackModel {
            const cueTrack: Track = new Track(`/music/Album.flac|${trackNumber}`);
            cueTrack.trackId = 100 + trackNumber;
            cueTrack.audioPath = '/music/Album.flac';
            cueTrack.cuePath = '/music/Album.cue';
            return new TrackModel(cueTrack, dateTimeMock.object, translatorServiceMock.object, settingsMock);
        }

        it('should never delete the shared album file of CUE tracks', async () => {
            // Arrange
            const cueTrackModel: TrackModel = createCueTrackModel(2);

            // Act
            await service.deleteTracksAsync([cueTrackModel]);

            // Assert
            desktopMock.verify((x) => x.moveFileToTrashAsync(It.isAny()), Times.never());
            fileAccessMock.verify((x) => x.deleteFileIfExistsAsync(It.isAny()), Times.never());
        });

        it('should not remove CUE tracks from the database', async () => {
            // Arrange
            const cueTrackModel: TrackModel = createCueTrackModel(2);

            // Act
            await service.deleteTracksAsync([trackModel1, cueTrackModel]);

            // Assert
            trackRepositoryMock.verify((x) => x.deleteTracks([1]), Times.once());
        });

        it('should still delete normal tracks and return false when CUE tracks were skipped', async () => {
            // Arrange
            const cueTrackModel: TrackModel = createCueTrackModel(2);

            // Act
            const result: boolean = await service.deleteTracksAsync([trackModel1, cueTrackModel]);

            // Assert
            desktopMock.verify((x) => x.moveFileToTrashAsync('path1'), Times.once());
            expect(result).toBeFalsy();
        });

        describe('the audio file of a CUE album, as the Folders view shows it', () => {
            let root: string;
            let albumPath: string;
            let songPath: string;

            beforeEach(() => {
                root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopamine-collection-'));
                albumPath = path.join(root, 'Album.flac');
                songPath = path.join(root, 'Song.flac');
                fs.writeFileSync(albumPath, 'album');
                fs.writeFileSync(songPath, 'song');
                desktopMock.setup((x) => x.moveFileToTrashAsync(It.isAny())).returns(async (x) => fs.unlinkSync(x));
            });

            afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

            function createFileModel(filePath: string): TrackModel {
                return new TrackModel(new Track(filePath), dateTimeMock.object, translatorServiceMock.object, settingsMock);
            }

            it('should be kept, while an ordinary file next to it is deleted', async () => {
                trackRepositoryMock.setup((x) => x.getCueAudioPaths()).returns(() => [albumPath]);

                const result: boolean = await service.deleteTracksAsync([createFileModel(albumPath), createFileModel(songPath)]);

                expect(result).toBe(false);
                expect(fs.readdirSync(root)).toEqual(['Album.flac']);
            });

            it.each([
                ['C:\\Music\\Album.flac', 'c:/music//album.FLAC'],
                ['/music/Caf\u00e9.flac', '/music/Cafe\u0301.flac'],
                ["/music/O'Brien | 1.flac", "/music/O'Brien | 1.flac"],
            ])('should be recognized: %s', async (audioPath, pathInFoldersView) => {
                trackRepositoryMock.setup((x) => x.getCueAudioPaths()).returns(() => [audioPath]);

                expect(await service.deleteTracksAsync([createFileModel(pathInFoldersView)])).toBe(false);

                desktopMock.verify((x) => x.moveFileToTrashAsync(It.isAny()), Times.never());
            });

            it.each(['Album.flac.mp3', 'Album.fla', 'lbum.flac', 'Other/Album.flac'])(
                'should not protect another file: %s',
                async (name) => {
                    const filePath: string = path.join(root, name);
                    fs.mkdirSync(path.dirname(filePath), { recursive: true });
                    fs.writeFileSync(filePath, 'song');
                    trackRepositoryMock.setup((x) => x.getCueAudioPaths()).returns(() => [albumPath]);

                    expect(await service.deleteTracksAsync([createFileModel(filePath)])).toBe(true);

                    expect(fs.existsSync(filePath)).toBe(false);
                    expect(fs.existsSync(albumPath)).toBe(true);
                },
            );

            it('should delete nothing at all when the library cannot be read', async () => {
                trackRepositoryMock.setup((x) => x.getCueAudioPaths()).throws(new Error('database is locked'));

                await expect(service.deleteTracksAsync([createFileModel(albumPath), createFileModel(songPath)])).rejects.toThrow('locked');

                expect(fs.readdirSync(root).sort()).toEqual(['Album.flac', 'Song.flac']);
            });
        });

        it('should delete tracks from the database', async () => {
            // Arrange

            // Act
            await service.deleteTracksAsync([trackModel1, trackModel2, trackModel3]);

            // Assert
            trackRepositoryMock.verify((x) => x.deleteTracks([1, 2, 3]), Times.once());
        });

        it('should stop playback for all given tracks', async () => {
            // Arrange

            // Act
            await service.deleteTracksAsync([trackModel1, trackModel2, trackModel3]);

            // Assert
            playbackServiceMock.verify((x) => x.stopIfPlayingAsync(trackModel1), Times.once());
            playbackServiceMock.verify((x) => x.stopIfPlayingAsync(trackModel2), Times.once());
            playbackServiceMock.verify((x) => x.stopIfPlayingAsync(trackModel3), Times.once());
        });

        it('should move the files of the given track to trash', async () => {
            // Arrange

            // Act
            await service.deleteTracksAsync([trackModel1, trackModel2, trackModel3]);

            // Assert
            desktopMock.verify((x) => x.moveFileToTrashAsync('path1'), Times.once());
            desktopMock.verify((x) => x.moveFileToTrashAsync('path2'), Times.once());
            desktopMock.verify((x) => x.moveFileToTrashAsync('path3'), Times.once());
        });

        it('should notify that the collection has changed', async () => {
            // Arrange
            let collectionHasChanged: boolean = false;
            const subscription: Subscription = new Subscription();

            subscription.add(
                service.collectionChanged$.subscribe(() => {
                    collectionHasChanged = true;
                }),
            );

            // Act
            await service.deleteTracksAsync([trackModel1, trackModel2, trackModel3]);

            // Assert
            expect(collectionHasChanged).toBeTruthy();
        });

        it('should return true if all files could be moved to trash', async () => {
            // Arrange

            // Act
            const returnValue: boolean = await service.deleteTracksAsync([trackModel1, trackModel2, trackModel3]);

            // Assert
            expect(returnValue).toBeTruthy();
        });

        it('should return false if not all files could be moved to trash', async () => {
            // Arrange
            desktopMock.setup((x) => x.moveFileToTrashAsync(It.isAny())).throws(new Error('An error occurred'));
            fileAccessMock.setup((x) => x.deleteFileIfExistsAsync(It.isAny())).throws(new Error('An error occurred'));

            // Act
            const returnValue: boolean = await service.deleteTracksAsync([trackModel1, trackModel2, trackModel3]);

            // Assert
            expect(returnValue).toBeFalsy();
        });

        it('should permanently delete files when moving to trash fails', async () => {
            // Arrange
            desktopMock.setup((x) => x.moveFileToTrashAsync(It.isAny())).throws(new Error('An error occurred'));

            // Act
            await service.deleteTracksAsync([trackModel1, trackModel2, trackModel3]);

            // Assert
            fileAccessMock.verify((x) => x.deleteFileIfExistsAsync('path1'), Times.once());
            fileAccessMock.verify((x) => x.deleteFileIfExistsAsync('path2'), Times.once());
            fileAccessMock.verify((x) => x.deleteFileIfExistsAsync('path3'), Times.once());
        });

        it('should return true if permanent delete succeeds after trash fails', async () => {
            // Arrange
            desktopMock.setup((x) => x.moveFileToTrashAsync(It.isAny())).throws(new Error('An error occurred'));

            // Act
            const returnValue: boolean = await service.deleteTracksAsync([trackModel1, trackModel2, trackModel3]);

            // Assert
            expect(returnValue).toBeTruthy();
        });
    });
});
