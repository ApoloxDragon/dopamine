import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { TextDecoder } from 'util';
import { DateTime } from '../../common/date-time';
import { FileAccess } from '../../common/io/file-access';
import { FileValidator } from '../../common/validation/file-validator';
import { Track } from '../../data/entities/track';
import { TrackModel } from '../track/track-model';
import { PlaylistDecoder } from './playlist-decoder';
import { PlaylistEntry } from './playlist-entry';
import { PlaylistModel } from './playlist-model';
import { PlaylistNameTakenError } from './playlist-name';
import { PlaylistService } from './playlist.service';

// import { Observable, Subject, Subscription } from 'rxjs';
// import { IMock, Mock, Times } from 'typemoq';
// import { FileSystem } from '../../common/io/file-system';
// import { Logger } from '../../common/logger';
// import { TextSanitizer } from '../../common/text-sanitizer';
// import { BasePlaylistService } from './base-playlist.service';
// import { PlaylistFolderModel } from './playlist-folder-model';
// import { PlaylistFolderModelFactory } from './playlist-folder-model-factory';
// import { PlaylistModel } from './playlist-model';
// import { PlaylistModelFactory } from './playlist-model-factory';
// import { PlaylistService } from './playlist.service';

describe('PlaylistService', () => {
    const originalTextDecoder = global.TextDecoder;
    // jsdom has no TextDecoder
    beforeAll(() => Object.assign(global, { TextDecoder }));
    afterAll(() => Object.assign(global, { TextDecoder: originalTextDecoder }));

    const playlistPath: string = '/playlists/p.m3u';
    let playlistLines: string[];
    let service: PlaylistService;

    beforeEach(() => {
        jest.useFakeTimers();

        // '/usb/2.flac' is on an unplugged drive, so it is in the playlist, but not in the tracks
        playlistLines = ['/music/1.flac', '/usb/2.flac', '/music/3.flac', '/music/4.flac'];

        const playlistDecoder: any = { decodePlaylistAsync: () => Promise.resolve(playlistLines.map((x) => new PlaylistEntry(x, x))) };
        const fileAccess: any = {
            getFileExtension: () => '.m3u',
            replaceMultiLineTextInFileAsync: (_: string, lines: string[]) => {
                playlistLines = lines;
                return Promise.resolve();
            },
        };

        service = new PlaylistService(
            {} as any,
            {} as any,
            { createDefault: () => undefined } as any,
            { playlistsParentFolderPath: '/playlists', ensurePlaylistsParentFolderExists: () => {} } as any,
            playlistDecoder,
            {} as any,
            { isPlayableAudioFile: (path: string) => !path.startsWith('/usb') } as any,
            fileAccess,
            {} as any,
            { info: () => {}, warn: () => {}, error: () => {} } as any,
            {} as any,
            {} as any,
            {} as any,
        );
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    function createTracks(...paths: string[]): TrackModel[] {
        return paths.map((path) => ({ path, playlistPath }) as TrackModel);
    }

    async function updateOrderAsync(...paths: string[]): Promise<void> {
        await service.updatePlaylistOrderAsync(createTracks(...paths));
        await jest.runAllTimersAsync();
    }

    describe('removeTracksFromPlaylistsAsync', () => {
        it('should keep unavailable tracks in the playlist', async () => {
            await service.removeTracksFromPlaylistsAsync(createTracks('/music/3.flac'));

            expect(playlistLines).toEqual(['/music/1.flac', '/usb/2.flac', '/music/4.flac']);
        });

        it('should remove tracks which have another casing in the playlist', async () => {
            await service.removeTracksFromPlaylistsAsync(createTracks('/Music/3.FLAC'));

            expect(playlistLines).toEqual(['/music/1.flac', '/usb/2.flac', '/music/4.flac']);
        });
    });

    describe('updatePlaylistOrderAsync', () => {
        it('should keep unavailable tracks at their position in the playlist', async () => {
            await updateOrderAsync('/music/4.flac', '/music/1.flac', '/music/3.flac');

            expect(playlistLines).toEqual(['/music/4.flac', '/usb/2.flac', '/music/1.flac', '/music/3.flac']);
        });

        it('should reorder tracks which are in the playlist more than once', async () => {
            playlistLines = ['/music/1.flac', '/music/1.flac', '/usb/2.flac', '/music/3.flac'];

            await updateOrderAsync('/music/1.flac', '/music/3.flac', '/music/1.flac');

            expect(playlistLines).toEqual(['/music/1.flac', '/music/3.flac', '/usb/2.flac', '/music/1.flac']);
        });
    });

    // Real temporary folder: this is about what is left in the playlist file.
    describe('editing a playlist file with songs that are unavailable', () => {
        let root: string;
        let file: string;
        let fileService: PlaylistService;
        let errors: unknown[];
        let library: Track[];
        let pathsAskedOnDisk: string[];

        const cue: string = '/music/Album.flac|3';
        const offline: string = '/run/user/1000/gvfs/smb-share:server=nas,share=m/2.flac';
        const oddLines: string[] = [
            '../../etc/passwd',
            'relative/5.flac',
            '/usb/S\u00f6ng \u202E\u2603.mp3',
            '%2e%2e/\0x',
            '/usb/' + 'x'.repeat(5000),
        ];

        beforeEach(() => {
            jest.useRealTimers();
            root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopamine-playlist-service-'));
            file = path.join(root, 'p.m3u');
            errors = [];
            library = [];
            pathsAskedOnDisk = [];
            const fileAccess: FileAccess = new FileAccess(new DateTime());
            const pathExists = fileAccess.pathExists.bind(fileAccess);
            jest.spyOn(fileAccess, 'pathExists').mockImplementation((x) => {
                pathsAskedOnDisk.push(x);
                return pathExists(x);
            });
            const createModel = (x: Track): TrackModel => new TrackModel(x, {} as any, {} as any, '');
            fileService = new PlaylistService(
                {} as any,
                { multipleTracksAddedToPlaylistAsync: async () => {} } as any,
                { createDefault: () => undefined } as any,
                { playlistsParentFolderPath: root, ensurePlaylistsParentFolderExists: () => {} } as any,
                new PlaylistDecoder(fileAccess),
                { createFromTrack: createModel, createFromFileAsync: (x: string) => Promise.resolve(createModel(new Track(x))) } as any,
                new FileValidator(fileAccess),
                fileAccess,
                { albumKeyIndex: '' } as any,
                { info: () => {}, warn: () => {}, error: (e: unknown) => errors.push(e) } as any,
                {} as any,
                {} as any,
                { getTracksForPaths: (paths: string[]) => library.filter((x) => paths.includes(x.path)) } as any,
            );
        });

        afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

        const write = (...lines: string[]): void => fs.writeFileSync(file, ['#EXTM3U', ...lines].join('\n'));
        const read = (): string[] => fs.readFileSync(file, 'utf8').split(os.EOL).slice(0, -1);
        const tracks = (...paths: string[]): TrackModel[] => paths.map((x) => ({ path: x, playlistPath: file }) as TrackModel);

        async function reorderAsync(...paths: string[]): Promise<void> {
            await fileService.updatePlaylistOrderAsync(tracks(...paths));

            while (fileService.isUpdatingPlaylistFile) {
                await new Promise((resolve) => setTimeout(resolve, 10));
            }
        }

        it('should keep CUE songs, offline songs and odd lines exactly as they were when a song is removed', async () => {
            write('/music/1.flac', cue, offline, ...oddLines, '/music/4.flac');

            await fileService.removeTracksFromPlaylistsAsync(tracks('/music/1.flac'));

            expect(read()).toEqual([cue, offline, ...oddLines, '/music/4.flac']);
        });

        it('should keep them in their place when the songs are reordered', async () => {
            write('/music/1.flac', cue, offline, ...oddLines, '/music/4.flac');

            await reorderAsync('/music/4.flac', '/music/1.flac');

            expect(read()).toEqual(['/music/4.flac', cue, offline, ...oddLines, '/music/1.flac']);
        });

        it('should remove one CUE song and keep the other songs of the same file', async () => {
            write('/music/Album.flac|1', cue, '/music/Album.flac|33', '/music/Album.flac');

            await fileService.removeTracksFromPlaylistsAsync(tracks(cue));

            expect(read()).toEqual(['/music/Album.flac|1', '/music/Album.flac|33', '/music/Album.flac']);
        });

        it('should reorder CUE songs of the same file', async () => {
            write('/music/Album.flac|1', offline, '/music/Album.flac|2', cue);

            await reorderAsync(cue, '/music/Album.flac|1', '/music/Album.flac|2');

            expect(read()).toEqual([cue, offline, '/music/Album.flac|1', '/music/Album.flac|2']);
        });

        describe('lines of another program', () => {
            // "Мир" in windows-1251, which is read as "Ìèð": the song is not found, but its line is still right for other programs.
            const cyrillic: Buffer = Buffer.concat([Buffer.from('/usb/'), Buffer.from([0xcc, 0xe8, 0xf0]), Buffer.from('.flac')]);
            const latin: Buffer = Buffer.from('Caf\u00e9.flac', 'latin1');
            const eol: Buffer = Buffer.from(os.EOL);

            beforeEach(() => ['Caf\u00e9.flac', '1.flac'].forEach((x) => fs.writeFileSync(path.join(root, x), '')));

            async function getTracksAsync(): Promise<TrackModel[]> {
                return (await fileService.getTracksAsync([new PlaylistModel('p', '', file, '', false)])).tracks;
            }

            it('should be shown, and saved byte for byte when a song is moved or removed', async () => {
                const separator: Buffer = Buffer.from('\r\n');
                fs.writeFileSync(file, Buffer.concat([latin, separator, cyrillic, separator, Buffer.from('./1.flac')]));

                const shown: TrackModel[] = await getTracksAsync();
                expect(shown.map((x) => x.path)).toEqual([path.join(root, 'Caf\u00e9.flac'), path.join(root, '1.flac')]);

                await reorderAsync(shown[1].path, shown[0].path);
                expect(fs.readFileSync(file)).toEqual(Buffer.concat([Buffer.from('./1.flac'), eol, cyrillic, eol, latin, eol]));

                await fileService.removeTracksFromPlaylistsAsync([shown[1]]);
                expect(fs.readFileSync(file)).toEqual(Buffer.concat([cyrillic, eol, latin, eol]));
                expect(errors).toEqual([]);
            });

            it('should not be glued to a song that is added', async () => {
                fs.writeFileSync(file, latin);

                await fileService.addTracksToPlaylistAsync(file, 'p', tracks('/music/2.flac', '/music/3.flac'));

                expect(fs.readFileSync(file)).toEqual(
                    Buffer.concat([latin, eol, Buffer.from(`/music/2.flac${os.EOL}/music/3.flac${os.EOL}`)]),
                );
            });
        });

        describe('CUE songs', () => {
            let album: string;
            let song: string;

            beforeEach(() => {
                // Windows does not allow | in names
                album = path.join(root, `Al${process.platform === 'win32' ? '' : '|'}bum's 100%.flac`);
                song = path.join(root, 'Song.flac');
                fs.writeFileSync(album, 'album');
                fs.writeFileSync(song, 'song');
                library = [cueTrack(album, 1), cueTrack(album, 2), cueTrack(album, 3)];
            });

            function cueTrack(audioPath: string, trackNumber: number): Track {
                const track: Track = new Track(`${audioPath}|${trackNumber}`);
                track.audioPath = audioPath;
                return track;
            }

            const getTracksAsync = async (): Promise<TrackModel[]> =>
                (await fileService.getTracksAsync([new PlaylistModel('p', '', file, '', false)])).tracks;

            const getPathsAsync = async (): Promise<string[]> => (await getTracksAsync()).map((x) => x.path);

            it('should be shown with the file that is played, in the order of the playlist', async () => {
                write(`${album}|3`, song, `${album}|1`);

                const shown: TrackModel[] = await getTracksAsync();

                expect(shown.map((x) => x.path)).toEqual([`${album}|3`, song, `${album}|1`]);
                expect(shown.map((x) => x.audioPath)).toEqual([album, song, album]);
                expect(shown.map((x) => x.isCueTrack)).toEqual([true, false, true]);
                expect(pathsAskedOnDisk).toEqual([song, album]);
            });

            it('should stay when one of them is removed or moved', async () => {
                write(`${album}|1`, song, `${album}|2`, `${album}|3`);

                await fileService.removeTracksFromPlaylistsAsync([(await getTracksAsync())[2]]);
                expect(await getPathsAsync()).toEqual([`${album}|1`, song, `${album}|3`]);

                await fileService.updatePlaylistOrderAsync((await getTracksAsync()).reverse());
                while (fileService.isUpdatingPlaylistFile) {
                    await new Promise((resolve) => setTimeout(resolve, 10));
                }
                expect(await getPathsAsync()).toEqual([`${album}|3`, song, `${album}|1`]);
                expect(fs.readFileSync(album, 'utf8')).toBe('album');
            });

            it('should be hidden, but stay in the playlist, while their file is offline', async () => {
                write(`${album}|1`, song, `${album}|2`);
                fs.renameSync(album, `${album}.offline`);

                expect(await getPathsAsync()).toEqual([song]);
                await fileService.removeTracksFromPlaylistsAsync(await getTracksAsync());

                fs.renameSync(`${album}.offline`, album);
                expect(await getPathsAsync()).toEqual([`${album}|1`, `${album}|2`]);
            });

            it('should not trust lines that are not in the library, and never look for them on the disk', async () => {
                const hostile: string[] = [
                    '../../x|3',
                    '|3',
                    '/|0',
                    'a.flac|999999',
                    `${album}|999999`,
                    `${album}|${'9'.repeat(5000)}`,
                    `${song}|1`,
                    '/etc/passwd|1',
                    "/x' OR 1=1 --|1",
                ];
                write(...hostile, `${album}|2`);

                expect(await getPathsAsync()).toEqual([`${album}|2`]);
                expect(pathsAskedOnDisk).toEqual([album]);

                await fileService.removeTracksFromPlaylistsAsync(await getTracksAsync());
                expect(read()).toEqual(hostile);
                expect(errors).toEqual([]);
            });

            it('should not play a library entry that has no audio file, or one that is no music', async () => {
                const passwords: string = path.join(root, 'passwords.txt');
                fs.writeFileSync(passwords, 'secret');
                library.push(new Track(`${song}|1`), cueTrack(passwords, 1));
                write(`${song}|1`, `${passwords}|1`);

                expect(await getPathsAsync()).toEqual([]);
            });
        });

        it.each(['Smart.dspl', 'SMART.DSPL'])('should never write songs to a smart playlist: %s', async (name) => {
            const smartFile: string = path.join(root, name);
            fs.writeFileSync(smartFile, '<smartplaylist/>');
            const smartTracks: TrackModel[] = tracks('/music/2.flac', '/music/1.flac');
            smartTracks.forEach((x) => (x.playlistPath = smartFile));

            jest.useFakeTimers();
            await fileService.updatePlaylistOrderAsync(smartTracks);
            const isUpdating: boolean = fileService.isUpdatingPlaylistFile;
            await jest.runAllTimersAsync();
            jest.useRealTimers();
            await fileService.addTracksToPlaylistAsync(smartFile, 'Smart', smartTracks);
            await fileService.removeTracksFromPlaylistsAsync(smartTracks);
            // The fake timers do not wait for the disk.
            await new Promise((resolve) => setTimeout(resolve, 50));

            expect(fs.readFileSync(smartFile, 'utf8')).toBe('<smartplaylist/>');
            expect(fs.readdirSync(root)).toEqual([name]);
            expect(errors).toEqual([]);
            // Closing Dopamine waits for this, so it must not stay true.
            expect(isUpdating).toBe(false);
        });

        it('should not make a new playlist when the playlist is gone', async () => {
            await reorderAsync('/music/1.flac');

            await expect(fileService.removeTracksFromPlaylistsAsync(tracks('/music/1.flac'))).rejects.toThrow();
            expect(errors.length).toBeGreaterThan(1);
            expect(fs.readdirSync(root)).toEqual([]);
        });

        it('should leave the playlist whole when it cannot be written', async () => {
            write('/music/1.flac', offline);
            const before: string = fs.readFileSync(file, 'utf8');
            jest.spyOn(FileAccess.prototype, 'replaceMultiLineTextInFileAsync').mockRejectedValueOnce(new Error('ENOSPC'));

            await expect(fileService.removeTracksFromPlaylistsAsync(tracks('/music/1.flac'))).rejects.toThrow('ENOSPC');

            expect(fs.readFileSync(file, 'utf8')).toBe(before);
        });
    });

    describe('updatePlaylistDetailsAsync', () => {
        async function updateAsync(error: Error): Promise<{ thrown: unknown; timesChanged: number }> {
            const service = new PlaylistService(
                {} as any,
                {} as any,
                { createDefault: () => undefined } as any,
                { ensurePlaylistsParentFolderExists: () => {}, updatePlaylistAsync: () => Promise.reject(error) } as any,
                {} as any,
                {} as any,
                {} as any,
                {} as any,
                {} as any,
                { error: () => {} } as any,
                {} as any,
                {} as any,
                {} as any,
            );
            let timesChanged: number = 0;
            service.playlistsChanged$.subscribe(() => timesChanged++);
            const thrown: unknown = await service
                .updatePlaylistDetailsAsync(new PlaylistModel('Rock', '', '/Rock.m3u', '', false), 'Jazz', '')
                .catch((e: unknown) => e);

            return { thrown, timesChanged };
        }

        it('should tell that a name exists already', async () => {
            expect((await updateAsync(new PlaylistNameTakenError('Jazz'))).thrown).toBeInstanceOf(PlaylistNameTakenError);
        });

        it('should refresh the playlists after a failure, because one can be renamed already', async () => {
            const result = await updateAsync(new Error('No access to the cover'));

            expect(result.thrown).toEqual(new Error('No access to the cover'));
            expect(result.timesChanged).toBe(1);
        });
    });
});

// describe('PlaylistService', () => {
//     let playlistFolderModelFactoryMock: IMock<PlaylistFolderModelFactory>;
//     let playlistModelFactoryMock: IMock<PlaylistModelFactory>;
//     let fileSystemMock: IMock<FileSystem>;
//     let textSanitizerMock: IMock<TextSanitizer>;
//     let loggerMock: IMock<Logger>;

//     const playlistFoldersChanged: Subject<void> = new Subject();
//     let playlistFoldersChanged$: Observable<void>;

//     function createService(): BasePlaylistService {
//         return new PlaylistService(
//             playlistFolderModelFactoryMock.object,
//             playlistModelFactoryMock.object,
//             fileSystemMock.object,
//             textSanitizerMock.object,
//             loggerMock.object
//         );
//     }

//     function createPlaylistFolders(): PlaylistFolderModel[] {
//         const playlistFolder1: PlaylistFolderModel = new PlaylistFolderModel('Folder 1', '/home/User/Music/Dopamine/Playlists/Folder 1');
//         const playlistFolder2: PlaylistFolderModel = new PlaylistFolderModel('Folder 2', '/home/User/Music/Dopamine/Playlists/Folder 2');

//         return [playlistFolder1, playlistFolder2];
//     }

//     beforeEach(() => {
//         playlistFolderModelFactoryMock = Mock.ofType<PlaylistFolderModelFactory>();
//         playlistModelFactoryMock = Mock.ofType<PlaylistModelFactory>();
//         fileSystemMock = Mock.ofType<FileSystem>();
//         textSanitizerMock = Mock.ofType<TextSanitizer>();
//         loggerMock = Mock.ofType<Logger>();

//         playlistFoldersChanged$ = playlistFoldersChanged.asObservable();

//         playlistFolderModelFactoryMock
//             .setup((x) => x.create('/home/User/Music/Dopamine/Playlists'))
//             .returns(() => new PlaylistFolderModel('Playlists', '/home/User/Music/Dopamine/Playlists', true));

//         playlistFolderModelFactoryMock
//             .setup((x) => x.create('/home/User/Music/Dopamine/Playlists/Folder 1'))
//             .returns(() => new PlaylistFolderModel('Folder 1', '/home/User/Music/Dopamine/Playlists/Folder 1', true));

//         playlistFolderModelFactoryMock
//             .setup((x) => x.create('/home/User/Music/Dopamine/Playlists/Folder 2'))
//             .returns(() => new PlaylistFolderModel('Folder 2', '/home/User/Music/Dopamine/Playlists/Folder 2', true));

//         playlistModelFactoryMock
//             .setup((x) => x.create('/home/User/Music/Dopamine/Playlists/Folder 1/Playlist 1.m3u'))
//             .returns(
//                 () =>
//                     new PlaylistModel(
//                         'Playlist 1',
//                         '/home/User/Music/Dopamine/Playlists/Folder 1/Playlist 1.m3u',
//                         '/home/User/Music/Dopamine/Playlists/Folder 1/Playlist 1.png'
//                     )
//             );
//         playlistModelFactoryMock
//             .setup((x) => x.create('/home/User/Music/Dopamine/Playlists/Folder 2/Playlist 2.m3u'))
//             .returns(
//                 () =>
//                     new PlaylistModel(
//                         'Playlist 2',
//                         '/home/User/Music/Dopamine/Playlists/Folder 2/Playlist 2.m3u',
//                         '/home/User/Music/Dopamine/Playlists/Folder 2/Playlist 2.png'
//                     )
//             );

//         fileSystemMock.setup((x) => x.musicDirectory()).returns(() => '/home/User/Music');
//         fileSystemMock
//             .setup((x) => x.combinePath(['/home/User/Music', 'Dopamine', 'Playlists']))
//             .returns(() => '/home/User/Music/Dopamine/Playlists');

//         fileSystemMock
//             .setup((x) => x.combinePath(['/home/User/Music/Dopamine/Playlists', 'My playlist folder']))
//             .returns(() => '/home/User/Music/Dopamine/Playlists/My playlist folder');

//         fileSystemMock
//             .setup((x) => x.getDirectoriesInDirectoryAsync('/home/User/Music/Dopamine/Playlists'))
//             .returns(async () => ['/home/User/Music/Dopamine/Playlists/Folder 1', '/home/User/Music/Dopamine/Playlists/Folder 2']);

//         fileSystemMock
//             .setup((x) => x.getFilesInDirectoryAsync('/home/User/Music/Dopamine/Playlists/Folder 1'))
//             .returns(async () => ['/home/User/Music/Dopamine/Playlists/Folder 1/Playlist 1.m3u']);

//         fileSystemMock
//             .setup((x) => x.getFilesInDirectoryAsync('/home/User/Music/Dopamine/Playlists/Folder 2'))
//             .returns(async () => ['/home/User/Music/Dopamine/Playlists/Folder 2/Playlist 2.m3u']);

//         fileSystemMock.setup((x) => x.getFileExtension('/home/User/Music/Dopamine/Playlists/File1.txt')).returns(() => '.txt');
//         fileSystemMock.setup((x) => x.getFileExtension('/home/User/Music/Dopamine/Playlists/File1.m3u')).returns(() => '.m3u');
//         fileSystemMock.setup((x) => x.getFileExtension('/home/User/Music/Dopamine/Playlists/File2.m3u8')).returns(() => '.m3u8');

//         textSanitizerMock.setup((x) => x.sanitize('My dirty playlist folder')).returns(() => 'My playlist folder');
//         textSanitizerMock.setup((x) => x.sanitize('My new dirty playlist folder')).returns(() => 'My new playlist folder');
//     });

//     describe('constructor', () => {
//         it('should create', () => {
//             // Arrange

//             // Act
//             const service: BasePlaylistService = createService();

//             // Assert
//             expect(service).toBeDefined();
//         });

//         it('should ensure that the playlists folder exists', () => {
//             // Arrange

//             // Act
//             const service: BasePlaylistService = createService();

//             // Assert
//             fileSystemMock.verify((x) => x.createFullDirectoryPathIfDoesNotExist('/home/User/Music/Dopamine/Playlists'), Times.once());
//         });

//         it('should define playlistFoldersChanged$', () => {
//             // Arrange

//             // Act
//             const service: BasePlaylistService = createService();

//             // Assert
//             expect(service.playlistFoldersChanged$).toBeDefined();
//         });
//     });

//     describe('createPlaylistFolder', () => {
//         it('should throw an error if playlistFolderName is undefined', () => {
//             // Arrange
//             const service: BasePlaylistService = createService();

//             // Act

//             // Assert
//             expect(() => service.createPlaylistFolder(undefined)).toThrow(Error);
//         });

//         it('should throw an error if playlistFolderName is empty', () => {
//             // Arrange
//             const service: BasePlaylistService = createService();

//             // Act

//             // Assert
//             expect(() => service.createPlaylistFolder('')).toThrow(Error);
//         });

//         it('should throw an error if playlistFolderName is space', () => {
//             // Arrange
//             const service: BasePlaylistService = createService();

//             // Act

//             // Assert
//             expect(() => service.createPlaylistFolder(' ')).toThrow(Error);
//         });

//         it('should sanitize playlistFolderName', () => {
//             // Arrange
//             const service: BasePlaylistService = createService();

//             // Act
//             service.createPlaylistFolder('My dirty playlist folder');

//             // Assert
//             textSanitizerMock.verify((x) => x.sanitize('My dirty playlist folder'), Times.once());
//         });

//         it('should create the playlist folder directory if it does not exist', () => {
//             // Arrange
//             const service: BasePlaylistService = createService();

//             // Act
//             service.createPlaylistFolder('My dirty playlist folder');

//             // Assert
//             fileSystemMock.verify(
//                 (x) => x.createFullDirectoryPathIfDoesNotExist('/home/User/Music/Dopamine/Playlists/My playlist folder'),
//                 Times.once()
//             );
//         });

//         it('should notify that the playlist folders have changed', () => {
//             // Arrange
//             const service: BasePlaylistService = createService();

//             const subscription: Subscription = new Subscription();
//             let wasNotified: boolean = false;

//             subscription.add(
//                 service.playlistFoldersChanged$.subscribe(() => {
//                     wasNotified = true;
//                 })
//             );

//             // Act
//             service.createPlaylistFolder('My dirty playlist folder');

//             // Assert
//             expect(wasNotified).toBeTruthy();
//         });
//     });

//     describe('getPlaylistFoldersAsync', () => {
//         it('should get the playlist folders without parent folder if there are no files in the parent folder', async () => {
//             // Arrange
//             fileSystemMock.setup((x) => x.getFilesInDirectoryAsync('/home/User/Music/Dopamine/Playlists')).returns(async () => []);

//             const service: BasePlaylistService = createService();

//             // Act
//             const playlistFolders: PlaylistFolderModel[] = await service.getPlaylistFoldersAsync();

//             // Assert
//             expect(playlistFolders.length).toEqual(2);
//             expect(playlistFolders[0].path).toEqual('/home/User/Music/Dopamine/Playlists/Folder 1');
//             expect(playlistFolders[1].path).toEqual('/home/User/Music/Dopamine/Playlists/Folder 2');
//         });

//         it('should get the playlist folders without parent folder if there are files which are not playlists in the parent folder', async () => {
//             // Arrange
//             fileSystemMock
//                 .setup((x) => x.getFilesInDirectoryAsync('/home/User/Music/Dopamine/Playlists'))
//                 .returns(async () => ['/home/User/Music/Dopamine/Playlists/File1.txt']);

//             const service: BasePlaylistService = createService();

//             // Act
//             const playlistFolders: PlaylistFolderModel[] = await service.getPlaylistFoldersAsync();

//             // Assert
//             expect(playlistFolders.length).toEqual(2);
//             expect(playlistFolders[0].path).toEqual('/home/User/Music/Dopamine/Playlists/Folder 1');
//             expect(playlistFolders[1].path).toEqual('/home/User/Music/Dopamine/Playlists/Folder 2');
//         });

//         it('should get the playlist folders with parent folder if there are playlist files in the parent folder', async () => {
//             // Arrange
//             fileSystemMock
//                 .setup((x) => x.getFilesInDirectoryAsync('/home/User/Music/Dopamine/Playlists'))
//                 .returns(async () => ['/home/User/Music/Dopamine/Playlists/File1.m3u']);

//             const service: BasePlaylistService = createService();

//             // Act
//             const playlistFolders: PlaylistFolderModel[] = await service.getPlaylistFoldersAsync();

//             // Assert
//             expect(playlistFolders.length).toEqual(3);
//             expect(playlistFolders[0].path).toEqual('/home/User/Music/Dopamine/Playlists');
//             expect(playlistFolders[1].path).toEqual('/home/User/Music/Dopamine/Playlists/Folder 1');
//             expect(playlistFolders[2].path).toEqual('/home/User/Music/Dopamine/Playlists/Folder 2');
//         });
//     });

//     describe('deletePlaylistFolder', () => {
//         it('should delete the playlist folder', async () => {
//             // Arrange
//             const service: BasePlaylistService = createService();
//             const playlistFolders: PlaylistFolderModel[] = createPlaylistFolders();

//             // Act
//             service.deletePlaylistFolder(playlistFolders[0]);

//             // Assert
//             fileSystemMock.verify((x) => x.deleteDirectoryRecursively(playlistFolders[0].path), Times.once());
//         });

//         it('should notify that the playlist folders have changed', async () => {
//             // Arrange
//             const service: BasePlaylistService = createService();
//             const playlistFolders: PlaylistFolderModel[] = createPlaylistFolders();

//             const subscription: Subscription = new Subscription();
//             let wasNotified: boolean = false;

//             subscription.add(
//                 service.playlistFoldersChanged$.subscribe(() => {
//                     wasNotified = true;
//                 })
//             );

//             // Act
//             service.deletePlaylistFolder(playlistFolders[0]);

//             // Assert
//             expect(wasNotified).toBeTruthy();
//         });
//     });

//     describe('renamePlaylistFolder', () => {
//         it('should sanitize the playlist folder name', async () => {
//             // Arrange
//             const service: BasePlaylistService = createService();
//             const playlistFolders: PlaylistFolderModel[] = createPlaylistFolders();

//             // Act
//             service.renamePlaylistFolder(playlistFolders[0], 'My new dirty playlist folder');

//             // Assert
//             textSanitizerMock.verify((x) => x.sanitize('My new dirty playlist folder'), Times.once());
//         });

//         it('should rename the playlist folder using the sanitized playlist folder name', async () => {
//             // Arrange
//             const service: BasePlaylistService = createService();
//             const playlistFolders: PlaylistFolderModel[] = createPlaylistFolders();

//             // Act
//             service.renamePlaylistFolder(playlistFolders[0], 'My new dirty playlist folder');

//             // Assert
//             fileSystemMock.verify((x) => x.renameFileOrDirectory(playlistFolders[0].path, 'My new playlist folder'), Times.once());
//         });

//         it('should notify that the playlist folders have changed', async () => {
//             // Arrange
//             const service: BasePlaylistService = createService();
//             const playlistFolders: PlaylistFolderModel[] = createPlaylistFolders();

//             const subscription: Subscription = new Subscription();
//             let wasNotified: boolean = false;

//             subscription.add(
//                 service.playlistFoldersChanged$.subscribe(() => {
//                     wasNotified = true;
//                 })
//             );

//             // Act
//             service.renamePlaylistFolder(playlistFolders[0], 'My new dirty playlist folder');

//             // Assert
//             expect(wasNotified).toBeTruthy();
//         });
//     });

//     describe('getPlaylistsAsync', () => {
//         it('should get the playlists', async () => {
//             // Arrange
//             const service: BasePlaylistService = createService();
//             const playlistFolders: PlaylistFolderModel[] = createPlaylistFolders();

//             // Act
//             const playlists: PlaylistModel[] = await service.getPlaylistsAsync(playlistFolders);

//             // Assert
//             expect(playlists.length).toEqual(2);
//             expect(playlists[0].path).toEqual('/home/User/Music/Dopamine/Playlists/Folder 1/Playlist 1.m3u');
//             expect(playlists[1].path).toEqual('/home/User/Music/Dopamine/Playlists/Folder 2/Playlist 2.m3u');
//         });
//     });
// });
