import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Subject } from 'rxjs';
import { MatDialogRef } from '@angular/material/dialog';
import { EditSmartPlaylistDialogComponent } from './edit-smart-playlist-dialog.component';
import { IMock, It, Mock } from 'typemoq';
import { TranslatorServiceBase } from '../../../../services/translator/translator.service.base';
import { PlaylistServiceBase } from '../../../../services/playlist/playlist.service.base';
import { FileAccessBase } from '../../../../common/io/file-access.base';
import { TextSanitizer } from '../../../../common/text-sanitizer';
import { Logger } from '../../../../common/logger';
import { SmartPlaylistParser } from '../../../../services/playlist/smart-playlist-parser';
import { DesktopBase } from '../../../../common/io/desktop.base';
import { FileValidator } from '../../../../common/validation/file-validator';
import { Constants } from '../../../../common/application/constants';
import { DateTime } from '../../../../common/date-time';
import { FileAccess } from '../../../../common/io/file-access';
import { DialogServiceBase } from '../../../../services/dialog/dialog.service.base';
import { PlaylistFileManager } from '../../../../services/playlist/playlist-file-manager';
import { PlaylistModel } from '../../../../services/playlist/playlist-model';

describe('EditSmartPlaylistDialogComponent', () => {
    let component: EditSmartPlaylistDialogComponent;
    const dataMock: any = { inputText: '' };
    let dialogRefMock: IMock<MatDialogRef<EditSmartPlaylistDialogComponent>>;
    let translatorServiceMock: IMock<TranslatorServiceBase>;
    let playlistServiceMock: IMock<PlaylistServiceBase>;
    let fileAccessMock: IMock<FileAccessBase>;
    let textSanitizerMock: IMock<TextSanitizer>;
    let loggerMock: IMock<Logger>;
    let smartPlaylistParserMock: IMock<SmartPlaylistParser>;
    let desktopMock: IMock<DesktopBase>;
    let playlistFileManagerMock: IMock<PlaylistFileManager>;

    beforeEach(() => {
        dialogRefMock = Mock.ofType<MatDialogRef<EditSmartPlaylistDialogComponent>>();
        translatorServiceMock = Mock.ofType<TranslatorServiceBase>();
        playlistServiceMock = Mock.ofType<PlaylistServiceBase>();
        fileAccessMock = Mock.ofType<FileAccessBase>();
        textSanitizerMock = Mock.ofType<TextSanitizer>();
        loggerMock = Mock.ofType<Logger>();
        smartPlaylistParserMock = Mock.ofType<SmartPlaylistParser>();
        desktopMock = Mock.ofType<DesktopBase>();
        playlistFileManagerMock = Mock.ofType<PlaylistFileManager>();

        component = new EditSmartPlaylistDialogComponent(
            dataMock,
            dialogRefMock.object,
            translatorServiceMock.object,
            playlistServiceMock.object,
            fileAccessMock.object,
            textSanitizerMock.object,
            loggerMock.object,
            smartPlaylistParserMock.object,
            desktopMock.object,
            Mock.ofType<DialogServiceBase>().object,
            playlistFileManagerMock.object,
        );
    });

    describe('constructor', () => {
        it('should create', () => {
            // Arrange, Act, Assert
            expect(component).toBeDefined();
        });

        it('should include bpm field', () => {
            // Arrange, Act
            const bpmField = component.fields.find((f) => f.name === 'bpm');

            // Assert
            expect(bpmField).toBeDefined();
            expect(bpmField?.type).toBe('number');
        });
    });

    describe('changeImageAsync', () => {
        it('should offer only pictures that can be shown as cover', async () => {
            const filters: unknown[] = [];
            desktopMock
                .setup((x) => x.showSelectFileDialogAsync(It.isAny(), It.isAny()))
                .callback((_, x) => filters.push(x))
                .returns(() => Promise.resolve('/photos/a.bmp'));

            await component.changeImageAsync();

            expect(filters).toEqual([[{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'bmp'] }]]);
            expect(component.playlistImagePath).toEqual('/photos/a.bmp');
        });
    });

    // Real temporary folders: these tests are about which files survive.
    describe('saving an existing smart playlist', () => {
        const guid: string = '0f8fad5b-d9cb-469f-a165-70867728950e';
        const newGuid: string = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
        let root: string;
        let folder: string;
        let fileAccess: FileAccess;
        let errors: string[];

        beforeEach(() => {
            errors = [];
            translatorServiceMock
                .setup((x) => x.getAsync('playlist-name-already-exists', It.isAny()))
                .returns((_: any, parameters: any) => Promise.resolve(`exists: ${String(parameters.playlistName)}`));
            root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopamine-smart-playlist-'));
            folder = path.join(root, 'Folder');
            fs.mkdirSync(folder);
            fs.writeFileSync(path.join(folder, 'Rock.dspl'), 'old rules');
            fileAccess = new FileAccess(new DateTime());
        });

        afterEach(() => {
            jest.restoreAllMocks();
            fs.rmSync(root, { recursive: true, force: true });
        });

        async function saveAsync(
            newName: string,
            imagePath: string = Constants.emptyImage,
            activeFolder: string = folder,
            playlist: PlaylistModel = new PlaylistModel('Rock', 'Folder', path.join(folder, 'Rock.dspl'), imagePath, true),
        ): Promise<void> {
            const closed: Subject<boolean> = new Subject();
            const dialog = new EditSmartPlaylistDialogComponent(
                { playlist } as any,
                { afterClosed: () => closed } as any,
                translatorServiceMock.object,
                {
                    activePlaylistFolder: { path: activeFolder },
                    notifyPlaylistsChanged: () => {},
                    notifyPlaylistTracksChanged: () => {},
                } as any,
                fileAccess,
                new TextSanitizer(),
                loggerMock.object,
                { parse: () => ({ name: 'Rock', match: 'all', rules: [], limit: undefined }) } as any,
                desktopMock.object,
                { showErrorDialog: (text: string) => errors.push(text) } as any,
                new PlaylistFileManager(
                    {} as any,
                    { create: () => newGuid } as any,
                    new FileValidator(fileAccess),
                    {} as any,
                    { getMusicDirectory: () => root } as any,
                    fileAccess,
                    loggerMock.object,
                    new TextSanitizer(),
                ),
            );
            dialog.ngOnInit();
            dialog.playlistName = newName;
            closed.next(true);
            await new Promise((resolve) => setTimeout(resolve, 50));
        }

        function names(): string[] {
            return fs.readdirSync(folder).sort();
        }

        it('should rename the playlist and keep its unchanged cover', async () => {
            const image: string = path.join(folder, `Rock-${guid}-.png`);
            fs.writeFileSync(image, 'cover');

            await saveAsync('Jazz', image);

            expect(names()).toEqual([`Jazz-${newGuid}-.png`, 'Jazz.dspl']);
            expect(fs.readFileSync(path.join(folder, 'Jazz.dspl'), 'utf8')).toContain('<smartplaylist>');
            expect(fs.readFileSync(path.join(folder, `Jazz-${newGuid}-.png`), 'utf8')).toBe('cover');
        });

        it('should keep the cover when only the rules change', async () => {
            const image: string = path.join(folder, `Rock-${guid}-.png`);
            fs.writeFileSync(image, 'cover');

            await saveAsync('Rock', image);

            expect(names()).toEqual([`Rock-${guid}-.png`, 'Rock.dspl']);
            expect(fs.readFileSync(path.join(folder, 'Rock.dspl'), 'utf8')).toContain('<smartplaylist>');
        });

        it('should give a new playlist its cover', async () => {
            const image: string = path.join(root, 'photo.BMP');
            fs.writeFileSync(image, 'photo');

            await saveAsync('Jazz', image, folder, new PlaylistModel('', '', '', image, false));

            expect(names()).toEqual([`Jazz-${newGuid}-.bmp`, 'Jazz.dspl', 'Rock.dspl']);
            expect(fs.existsSync(image)).toBe(true);
        });

        it('should keep a picture of the user that is shown as cover', async () => {
            const image: string = path.join(folder, 'Rock.jpg');
            fs.writeFileSync(image, 'photo');

            await saveAsync('Rock', image);

            expect(names()).toContain('Rock.jpg');
        });

        it('should not lose the playlist when saving under a new name fails', async () => {
            jest.spyOn(fileAccess, 'replaceMultiLineTextInFileAsync').mockRejectedValue(new Error('ENOSPC'));

            await saveAsync('Jazz');

            expect(names()).toEqual(['Jazz.dspl']);
            expect(fs.readFileSync(path.join(folder, 'Jazz.dspl'), 'utf8')).toBe('old rules');
        });

        it('should never delete the playlist file when only the case changes (one file on Windows and Mac)', async () => {
            const deleteSpy = jest.spyOn(fileAccess, 'deleteFileIfExistsAsync');

            await saveAsync('ROCK');

            expect(deleteSpy).not.toHaveBeenCalled();
            expect(names()).toEqual(['ROCK.dspl']);
        });

        it.each(['Jazz', 'jazz', 'Normal', 'Ja?zz'])('should refuse the name of another playlist (%s), and touch nothing', async (name) => {
            const image: string = path.join(folder, `Rock-${guid}-.png`);
            fs.writeFileSync(image, 'cover');
            fs.writeFileSync(path.join(folder, 'Jazz.dspl'), 'jazz rules');
            fs.writeFileSync(path.join(folder, 'Normal.m3u'), 'songs');

            await saveAsync(name, image);

            expect(names()).toEqual(['Jazz.dspl', 'Normal.m3u', `Rock-${guid}-.png`, 'Rock.dspl']);
            expect(fs.readFileSync(path.join(folder, 'Jazz.dspl'), 'utf8')).toBe('jazz rules');
            expect(fs.readFileSync(path.join(folder, 'Rock.dspl'), 'utf8')).toBe('old rules');
            expect(errors).toEqual([`exists: ${name.replace('?', '')}`]);
        });

        it('should refuse to create a playlist with an existing name', async () => {
            await saveAsync('Rock', Constants.emptyImage, folder, new PlaylistModel('', '', '', Constants.emptyImage, false));

            expect(names()).toEqual(['Rock.dspl']);
            expect(fs.readFileSync(path.join(folder, 'Rock.dspl'), 'utf8')).toBe('old rules');
            expect(errors).toEqual(['exists: Rock']);
        });

        it('should save a copy, which still has the name of the original in it, to its own file', async () => {
            const copy: string = path.join(folder, 'Copy.dspl');
            fs.writeFileSync(copy, 'copied rules');

            await saveAsync('Rock', Constants.emptyImage, folder, new PlaylistModel('Copy', 'Folder', copy, Constants.emptyImage, true));

            expect(names()).toEqual(['Copy.dspl', 'Rock.dspl']);
            expect(fs.readFileSync(copy, 'utf8')).toContain('<smartplaylist>');
            expect(fs.readFileSync(path.join(folder, 'Rock.dspl'), 'utf8')).toBe('old rules');
            expect(errors).toEqual([]);
        });

        it('should keep the playlist when no character of the new name can be used', async () => {
            await saveAsync('???');

            expect(names()).toEqual(['Rock.dspl']);
        });

        it('should stay in its own folder and leave a playlist with the same name in the active folder alone', async () => {
            const active: string = path.join(root, 'Active');
            fs.mkdirSync(active);
            fs.writeFileSync(path.join(active, 'Rock.dspl'), 'other rules');

            await saveAsync('Rock', Constants.emptyImage, active);

            expect(names()).toEqual(['Rock.dspl']);
            expect(fs.readFileSync(path.join(active, 'Rock.dspl'), 'utf8')).toBe('other rules');
        });
    });
});
