import { MatDialogRef } from '@angular/material/dialog';
import { Subject } from 'rxjs';
import { IMock, It, Mock, Times } from 'typemoq';
import { EditPlaylistDialogComponent } from './edit-playlist-dialog.component';
import { PlaylistServiceBase } from '../../../../services/playlist/playlist.service.base';
import { TranslatorServiceBase } from '../../../../services/translator/translator.service.base';
import { DesktopBase } from '../../../../common/io/desktop.base';
import { DialogServiceBase } from '../../../../services/dialog/dialog.service.base';
import { PlaylistModel } from '../../../../services/playlist/playlist-model';
import { PlaylistNameTakenError } from '../../../../services/playlist/playlist-name';

describe('EditPlaylistDialogComponent', () => {
    let component: EditPlaylistDialogComponent;
    const dataMock: any = { inputText: '' };
    let dialogRefMock: IMock<MatDialogRef<EditPlaylistDialogComponent>>;
    let playlistServiceMock: IMock<PlaylistServiceBase>;
    let translatorServiceMock: IMock<TranslatorServiceBase>;
    let desktopMock: IMock<DesktopBase>;
    let dialogServiceMock: IMock<DialogServiceBase>;

    beforeEach(() => {
        dialogRefMock = Mock.ofType<MatDialogRef<EditPlaylistDialogComponent>>();
        playlistServiceMock = Mock.ofType<PlaylistServiceBase>();
        translatorServiceMock = Mock.ofType<TranslatorServiceBase>();
        desktopMock = Mock.ofType<DesktopBase>();
        dialogServiceMock = Mock.ofType<DialogServiceBase>();

        component = new EditPlaylistDialogComponent(
            dataMock,
            dialogRefMock.object,
            playlistServiceMock.object,
            translatorServiceMock.object,
            desktopMock.object,
            dialogServiceMock.object,
        );
    });

    describe('constructor', () => {
        it('should create', () => {
            // Arrange, Act, Assert
            expect(component).toBeDefined();
        });
    });

    describe('saving', () => {
        async function saveAsync(error: Error): Promise<void> {
            const closed: Subject<boolean> = new Subject();
            dialogRefMock.setup((x) => x.afterClosed()).returns(() => closed);
            playlistServiceMock.setup((x) => x.updatePlaylistDetailsAsync(It.isAny(), 'Jazz', '')).returns(() => Promise.reject(error));
            translatorServiceMock
                .setup((x) => x.getAsync('playlist-name-already-exists', { playlistName: 'Jazz' }))
                .returns(() => Promise.resolve('Jazz exists'));
            dataMock.playlist = new PlaylistModel('Rock', '', '/Rock.m3u', '', false);
            component.ngOnInit();
            component.playlistName = 'Jazz';
            closed.next(true);
            await new Promise((resolve) => setTimeout(resolve, 0));
        }

        it('should tell that the name exists already', async () => {
            await saveAsync(new PlaylistNameTakenError('Jazz'));
            dialogServiceMock.verify((x) => x.showErrorDialog('Jazz exists'), Times.once());
        });

        it('should not blame the name for another error', async () => {
            await saveAsync(new Error('EACCES'));
            dialogServiceMock.verify((x) => x.showErrorDialog(It.isAny()), Times.never());
        });
    });
});
