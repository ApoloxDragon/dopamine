import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { IMock, It, Mock } from 'typemoq';
import { ApplicationPaths } from '../../common/application/application-paths';
import { Constants } from '../../common/application/constants';
import { DateTime } from '../../common/date-time';
import { GuidFactory } from '../../common/guid.factory';
import { DesktopBase } from '../../common/io/desktop.base';
import { FileAccess } from '../../common/io/file-access';
import { Logger } from '../../common/logger';
import { TextSanitizer } from '../../common/text-sanitizer';
import { FileValidator } from '../../common/validation/file-validator';
import { PlaylistFolderModel } from '../playlist-folder/playlist-folder-model';
import { PlaylistFolderModelFactory } from '../playlist-folder/playlist-folder-model-factory';
import { PlaylistFolderService } from '../playlist-folder/playlist-folder.service';
import { TranslatorServiceBase } from '../translator/translator.service.base';
import { PlaylistFileManager } from './playlist-file-manager';
import { PlaylistModel } from './playlist-model';
import { PlaylistModelFactory } from './playlist-model-factory';
import { PlaylistNameTakenError } from './playlist-name';
import { PlaylistServiceBase } from './playlist.service.base';

// These tests use real temporary folders: they are about which files survive.
describe('PlaylistFileManager', () => {
    const guid1: string = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const guid2: string = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
    const newGuid: string = 'ffffffff-7425-40de-944b-e07fc1f90ae7';

    let root: string;
    let playlistsPath: string;
    let folderPath: string;
    let fileAccess: FileAccess;
    let manager: PlaylistFileManager;
    let folderService: PlaylistFolderService;

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopamine-playlists-'));
        playlistsPath = path.join(root, 'Dopamine', 'Playlists');
        folderPath = path.join(playlistsPath, 'Folder');
        fs.mkdirSync(folderPath, { recursive: true });

        const desktopMock: IMock<DesktopBase> = Mock.ofType<DesktopBase>();
        desktopMock.setup((x) => x.getMusicDirectory()).returns(() => root);
        const guidFactoryMock: IMock<GuidFactory> = Mock.ofType<GuidFactory>();
        guidFactoryMock.setup((x) => x.create()).returns(() => newGuid);
        const translatorMock: IMock<TranslatorServiceBase> = Mock.ofType<TranslatorServiceBase>();
        translatorMock.setup((x) => x.get(It.isAny())).returns(() => 'Unsorted');

        fileAccess = new FileAccess(new DateTime());
        manager = new PlaylistFileManager(
            new PlaylistModelFactory(translatorMock.object, fileAccess),
            guidFactoryMock.object,
            new FileValidator(fileAccess),
            Mock.ofType<ApplicationPaths>().object,
            desktopMock.object,
            fileAccess,
            Mock.ofType<Logger>().object,
            new TextSanitizer(),
        );

        const playlistServiceMock: IMock<PlaylistServiceBase> = Mock.ofType<PlaylistServiceBase>();
        playlistServiceMock.setup((x) => x.playlistsParentFolderPath).returns(() => playlistsPath);
        folderService = new PlaylistFolderService(
            playlistServiceMock.object,
            new PlaylistFolderModelFactory(translatorMock.object, fileAccess),
            fileAccess,
            new TextSanitizer(),
            manager,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
        fs.rmSync(root, { recursive: true, force: true });
    });

    function write(...names: string[]): void {
        for (const name of names) {
            const filePath: string = path.join(folderPath, name);
            fs.mkdirSync(path.dirname(filePath), { recursive: true });
            fs.writeFileSync(filePath, name);
        }
    }

    function names(): string[] {
        return fs.readdirSync(folderPath).sort();
    }

    async function getPlaylistAsync(name: string): Promise<PlaylistModel> {
        return (await manager.getPlaylistsInPathAsync(folderPath)).find((x) => path.basename(x.path) === name)!;
    }

    async function getFolderAsync(name: string): Promise<PlaylistFolderModel> {
        return (await folderService.getPlaylistFoldersAsync()).find((x) => x.name === name)!;
    }

    describe('deletePlaylistAsync', () => {
        it('should delete the playlist and the cover that was chosen in Dopamine', async () => {
            write('Rock.m3u', `Rock-${guid1}-.png`, 'Other.m3u');
            await manager.deletePlaylistAsync(await getPlaylistAsync('Rock.m3u'));
            expect(names()).toEqual(['Other.m3u']);
        });

        it.each(['Rock.jpg', 'Rock concert.jpg', 'Rocky.png'])(
            'should keep a picture of the user that is shown as cover: %s',
            async (image) => {
                write('Rock.m3u', image);
                const playlist: PlaylistModel = await getPlaylistAsync('Rock.m3u');
                expect(playlist.imagePath).toEqual(path.join(folderPath, image));

                await manager.deletePlaylistAsync(playlist);
                expect(names()).toEqual([image]);
            },
        );

        it('should keep the cover of a playlist whose name starts the same', async () => {
            write('Rock.m3u', 'Rocky.m3u', `Rocky-${guid1}-.png`);
            await manager.deletePlaylistAsync(await getPlaylistAsync('Rock.m3u'));
            expect(names()).toEqual([`Rocky-${guid1}-.png`, 'Rocky.m3u']);
        });
    });

    describe('updatePlaylistAsync', () => {
        it('should keep the cover when only the name changes', async () => {
            write('Rock.m3u', `Rock-${guid1}-.png`);
            const playlist: PlaylistModel = await getPlaylistAsync('Rock.m3u');

            await manager.updatePlaylistAsync(playlist, 'Jazz', playlist.imagePath);

            expect(names()).toEqual([`Jazz-${newGuid}-.png`, 'Jazz.m3u']);
            expect(fs.readFileSync(path.join(folderPath, `Jazz-${newGuid}-.png`), 'utf8')).toEqual(`Rock-${guid1}-.png`);
        });

        it('should keep the old cover when the new one cannot be read', async () => {
            write('Rock.m3u', `Rock-${guid1}-.png`);
            const playlist: PlaylistModel = await getPlaylistAsync('Rock.m3u');

            await expect(manager.updatePlaylistAsync(playlist, 'Rock', path.join(root, 'offline', 'new.png'))).rejects.toThrow('ENOENT');

            expect(names()).toEqual([`Rock-${guid1}-.png`, 'Rock.m3u']);
        });

        it('should show the newly chosen cover and keep the picture of the user', async () => {
            write('Rock.m3u', 'Rock.jpg');
            const chosen: string = path.join(root, 'chosen.png');
            fs.writeFileSync(chosen, 'chosen');

            await manager.updatePlaylistAsync(await getPlaylistAsync('Rock.m3u'), 'Rock', chosen);

            expect(names()).toEqual([`Rock-${newGuid}-.png`, 'Rock.jpg', 'Rock.m3u']);
            expect((await getPlaylistAsync('Rock.m3u')).imagePath).toEqual(path.join(folderPath, `Rock-${newGuid}-.png`));
            expect(fs.existsSync(chosen)).toBe(true);
        });

        it('should delete the cover when it is removed', async () => {
            write('Rock.m3u', `Rock-${guid1}-.png`);
            await manager.updatePlaylistAsync(await getPlaylistAsync('Rock.m3u'), 'Rock', Constants.emptyImage);
            expect(names()).toEqual(['Rock.m3u']);
        });
    });

    describe('names that exist already', () => {
        it.each(['Jazz', 'jazz', 'Smart', '../Jazz'])('should refuse to rename to %s, and touch nothing', async (name) => {
            write('Rock.m3u', `Rock-${guid1}-.png`, 'Jazz.m3u', `Jazz-${guid2}-.png`, 'Smart.dspl', '..Jazz.m3u');
            const before: string[] = names();
            const playlist: PlaylistModel = await getPlaylistAsync('Rock.m3u');

            await expect(manager.updatePlaylistAsync(playlist, name, playlist.imagePath)).rejects.toThrow(PlaylistNameTakenError);

            expect(names()).toEqual(before);
            before.forEach((x) => expect(fs.readFileSync(path.join(folderPath, x), 'utf8')).toBe(x));
        });

        it.each(['Rock', 'ROCK', 'Smart', 'New?format'])('should refuse to create %s, and touch nothing', (name) => {
            write('Rock.m3u', 'Smart.dspl', 'Newformat.m3u8');

            expect(() => manager.createPlaylist(new PlaylistFolderModel('Folder', folderPath, true), name)).toThrow(PlaylistNameTakenError);

            expect(names()).toEqual(['Newformat.m3u8', 'Rock.m3u', 'Smart.dspl']);
            expect(fs.readFileSync(path.join(folderPath, 'Rock.m3u'), 'utf8')).toBe('Rock.m3u');
        });

        it('should rename when only the case changes', async () => {
            write('Rock.m3u');
            const playlist: PlaylistModel = await getPlaylistAsync('Rock.m3u');

            await manager.updatePlaylistAsync(playlist, 'ROCK', Constants.emptyImage);

            expect(names()).toEqual(['ROCK.m3u']);
            expect(fs.readFileSync(path.join(folderPath, 'ROCK.m3u'), 'utf8')).toBe('Rock.m3u');
        });

        it('should still change the cover of a playlist that shares its name with a smart playlist', async () => {
            write('Rock.m3u', 'Rock.dspl');
            const cover: string = path.join(root, 'cover.png');
            fs.writeFileSync(cover, 'cover');

            await manager.updatePlaylistAsync(await getPlaylistAsync('Rock.m3u'), 'Rock', cover);

            expect(names()).toEqual([`Rock-${newGuid}-.png`, 'Rock.dspl', 'Rock.m3u']);
        });

        it('should allow the same name in another folder', () => {
            write('Rock.m3u');
            const created: PlaylistModel = manager.createPlaylist(new PlaylistFolderModel('Unsorted', playlistsPath, false), 'Rock');
            expect(fs.existsSync(created.path)).toBe(true);
        });

        it.each(['Empty', 'empty', 'Full'])('should refuse to rename a folder to %s, and touch nothing', async (name) => {
            write('Rock.m3u');
            fs.mkdirSync(path.join(playlistsPath, 'Empty'));
            fs.mkdirSync(path.join(playlistsPath, 'Full'));
            fs.writeFileSync(path.join(playlistsPath, 'Full', 'Jazz.m3u'), '');
            const folder: PlaylistFolderModel = await getFolderAsync('Folder');

            expect(() => folderService.renamePlaylistFolder(folder, name)).toThrow('already exists');

            expect(fs.readdirSync(playlistsPath).sort()).toEqual(['Empty', 'Folder', 'Full']);
            expect(names()).toEqual(['Rock.m3u']);
        });

        it('should rename a folder when only the case changes', async () => {
            write('Rock.m3u');
            folderService.renamePlaylistFolder(await getFolderAsync('Folder'), 'FOLDER');
            expect(fs.readdirSync(playlistsPath)).toEqual(['FOLDER']);
            expect(fs.readdirSync(path.join(playlistsPath, 'FOLDER'))).toEqual(['Rock.m3u']);
        });
    });

    describe('names that are not file names', () => {
        it.each(['../Escaped', '..\\Escaped', '/etc/Escaped', '../../../Escaped'])('should stay in the folder: %s', async (name) => {
            write('Rock.m3u');
            await manager.updatePlaylistAsync(await getPlaylistAsync('Rock.m3u'), name, Constants.emptyImage);
            const created: PlaylistModel = manager.createPlaylist(new PlaylistFolderModel('Folder', folderPath, true), `${name} 2`);

            expect(names()).toHaveLength(2);
            expect(path.dirname(created.path)).toEqual(folderPath);
            expect(fs.readdirSync(playlistsPath)).toEqual(['Folder']);
            expect(fs.readdirSync(root)).toEqual(['Dopamine']);
        });

        it.each(['', '  ', '..', '???', '/', '\0'])('should refuse a name without usable characters: %j', async (name) => {
            write('Rock.m3u');
            const playlist: PlaylistModel = await getPlaylistAsync('Rock.m3u');

            await expect(manager.updatePlaylistAsync(playlist, name, Constants.emptyImage)).rejects.toThrow('cannot be used');
            expect(() => manager.createPlaylist(new PlaylistFolderModel('Folder', folderPath, true), name)).toThrow('cannot be used');

            expect(names()).toEqual(['Rock.m3u']);
        });
    });

    describe('deleting a playlist folder', () => {
        it('should delete a folder that contains only playlists and their covers', async () => {
            write('Rock.m3u', `Rock-${guid1}-.png`, 'Söng «☃» \u202Ex.M3U8', 'Smart.dspl', `Smart-${guid2}-.jpg`);

            expect(await folderService.deletePlaylistFolderAsync(await getFolderAsync('Folder'))).toBe(true);

            expect(fs.existsSync(folderPath)).toBe(false);
            expect(fs.existsSync(playlistsPath)).toBe(true);
        });

        it('should keep songs, pictures, subfolders and hidden files', async () => {
            write(
                'Rock.m3u',
                'Rock.jpg',
                'song.flac',
                '.hidden',
                'Rock.m3u.bak',
                path.join('Album', 'song.mp3'),
                path.join('Album', 'a.m3u'),
            );

            expect(await folderService.deletePlaylistFolderAsync(await getFolderAsync('Folder'))).toBe(false);

            expect(names()).toEqual(['.hidden', 'Album', 'Rock.jpg', 'Rock.m3u.bak', 'song.flac']);
            expect(fs.readdirSync(path.join(folderPath, 'Album')).sort()).toEqual(['a.m3u', 'song.mp3']);
        });

        it('should keep a folder named like a playlist', async () => {
            write(path.join('Album.m3u', 'song.mp3'));

            expect(await folderService.deletePlaylistFolderAsync(await getFolderAsync('Folder'))).toBe(false);

            expect(fs.existsSync(path.join(folderPath, 'Album.m3u', 'song.mp3'))).toBe(true);
        });

        const itWithLinks = process.platform === 'win32' ? it.skip : it;

        itWithLinks('should not follow links out of the folder', async () => {
            const music: string = path.join(root, 'Album');
            fs.mkdirSync(music);
            fs.writeFileSync(path.join(music, 'song.flac'), 'song');
            fs.writeFileSync(path.join(music, 'album.m3u'), 'song.flac');
            fs.symlinkSync(music, path.join(folderPath, 'link'));
            fs.symlinkSync(path.join(music, 'album.m3u'), path.join(folderPath, 'link.m3u'));

            expect(await folderService.deletePlaylistFolderAsync(await getFolderAsync('Folder'))).toBe(false);

            expect(fs.readdirSync(music).sort()).toEqual(['album.m3u', 'song.flac']);
            expect(names()).toEqual(['link', 'link.m3u']);
        });

        itWithLinks('should not offer a linked folder as playlist folder', async () => {
            const music: string = path.join(root, 'Album');
            fs.mkdirSync(music);
            fs.symlinkSync(music, path.join(playlistsPath, 'Linked'));

            expect(await getFolderAsync('Linked')).toBeUndefined();
        });

        it('should refuse to delete the folder that contains all playlist folders', async () => {
            fs.writeFileSync(path.join(playlistsPath, 'Rock.m3u'), '');

            await expect(folderService.deletePlaylistFolderAsync(await getFolderAsync('Unsorted'))).rejects.toThrow('cannot be deleted');

            expect(fs.readdirSync(playlistsPath).sort()).toEqual(['Folder', 'Rock.m3u']);
        });

        it('should stop at a file that cannot be deleted, keep the rest, and refresh the lists', async () => {
            write('A.m3u', 'B.m3u', 'C.m3u', 'song.flac');
            const deleteFile = fileAccess.deleteFileIfExistsAsync.bind(fileAccess);
            jest.spyOn(fileAccess, 'deleteFileIfExistsAsync').mockImplementation(async (filePath: string) => {
                if (path.basename(filePath) === 'B.m3u') {
                    throw new Error('EACCES');
                }

                await deleteFile(filePath);
            });
            let timesChanged: number = 0;
            folderService.playlistFoldersChanged$.subscribe(() => timesChanged++);

            await expect(folderService.deletePlaylistFolderAsync(await getFolderAsync('Folder'))).rejects.toThrow('EACCES');

            expect(names()).toEqual(['B.m3u', 'C.m3u', 'song.flac']);
            expect(timesChanged).toBe(1);
        });
    });
});
