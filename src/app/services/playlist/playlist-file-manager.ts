import { Injectable } from '@angular/core';
import { ApplicationPaths } from '../../common/application/application-paths';
import { Constants } from '../../common/application/constants';
import { FileFormats } from '../../common/application/file-formats';
import { GuidFactory } from '../../common/guid.factory';
import { Logger } from '../../common/logger';
import { PlaylistFolderModel } from '../playlist-folder/playlist-folder-model';
import { PlaylistImagePath } from './playlist-image-path';
import { PlaylistModel } from './playlist-model';
import { PlaylistModelFactory } from './playlist-model-factory';
import { PlaylistName } from './playlist-name';
import { FileAccessBase } from '../../common/io/file-access.base';
import { FileValidator } from '../../common/validation/file-validator';
import { DesktopBase } from '../../common/io/desktop.base';
import { StringUtils } from '../../common/utils/string-utils';
import { TextSanitizer } from '../../common/text-sanitizer';

@Injectable()
export class PlaylistFileManager {
    private _playlistsParentFolderPath: string = '';

    public constructor(
        private playlistModelFactory: PlaylistModelFactory,
        private guidFactory: GuidFactory,
        private fileValidator: FileValidator,
        private applicationPaths: ApplicationPaths,
        private desktop: DesktopBase,
        private fileAccess: FileAccessBase,
        private logger: Logger,
        private textSanitizer: TextSanitizer,
    ) {
        this.initialize();
    }

    public get playlistsParentFolderPath(): string {
        return this._playlistsParentFolderPath;
    }

    public ensurePlaylistsParentFolderExists(playlistsParentFolder: string): void {
        try {
            this.fileAccess.createFullDirectoryPathIfDoesNotExist(playlistsParentFolder);
        } catch (e: unknown) {
            this.logger.error(e, 'Could not create playlists directory', 'PlaylistFileManager', 'ensurePlaylistsParentFolderExists');
        }
    }

    private initialize(): void {
        let musicDirectory: string = '';

        try {
            musicDirectory = this.desktop.getMusicDirectory();
        } catch (e: unknown) {
            this.logger.error(e, 'Could not access music directory', 'PlaylistFileManager', 'initialize');
        }

        if (!StringUtils.isNullOrWhiteSpace(musicDirectory) && this.fileAccess.pathExists(musicDirectory)) {
            this._playlistsParentFolderPath = this.fileAccess.combinePath([musicDirectory, 'Dopamine', 'Playlists']);
            this.logger.info(
                `Music directory found at '${musicDirectory}'. Saving playlists to '${this._playlistsParentFolderPath}'`,
                'PlaylistFileManager',
                'initialize',
            );
        } else {
            this._playlistsParentFolderPath = this.fileAccess.combinePath([this.desktop.getApplicationDataDirectory(), 'Playlists']);
            this.logger.info(
                `Music directory not found. Saving playlists to '${this._playlistsParentFolderPath}'`,
                'PlaylistFileManager',
                'initialize',
            );
        }
    }

    public async getPlaylistsInPathAsync(path: string): Promise<PlaylistModel[]> {
        const filePathsInPath: string[] = await this.fileAccess.getFilesInDirectoryAsync(path);
        const playlistPaths: string[] = filePathsInPath.filter((x) => this.fileValidator.isSupportedPlaylistFile(x)).sort();

        return playlistPaths.map((playlistPath) =>
            this.playlistModelFactory.create(
                this._playlistsParentFolderPath,
                playlistPath,
                this.getPlaylistImagePaths(playlistPath, filePathsInPath)[0] ?? '',
                this.fileAccess.getFileExtension(playlistPath) === FileFormats.dspl,
            ),
        );
    }

    /** All covers of a playlist, the one to show first: the newest that was chosen in Dopamine, otherwise a picture of the user. */
    private getPlaylistImagePaths(playlistPath: string, filePaths: string[]): string[] {
        const createdByDopamine: string[] = this.getImagePathsCreatedByDopamine(playlistPath, filePaths);
        const playlistPathWithoutExtension: string = this.fileAccess.getPathWithoutExtension(playlistPath);
        const picturesOfUser: string[] = filePaths.filter(
            (x) =>
                x.startsWith(playlistPathWithoutExtension) &&
                this.fileValidator.isSupportedPlaylistImageFile(x) &&
                this.fileAccess.getPathWithoutExtension(x) === playlistPathWithoutExtension,
        );

        return [...this.sortNewestFirst(createdByDopamine), ...this.sortNewestFirst(picturesOfUser)];
    }

    private getImagePathsCreatedByDopamine(playlistPath: string, filePaths: string[]): string[] {
        const playlistPathWithoutExtension: string = this.fileAccess.getPathWithoutExtension(playlistPath);

        return filePaths.filter((x) => PlaylistImagePath.isCreatedByDopamine(playlistPathWithoutExtension, x));
    }

    private sortNewestFirst(filePaths: string[]): string[] {
        // Windows gives a copy the modification date of the original, and some network drives have no creation date.
        const getDate = (filePath: string): number =>
            Math.max(this.fileAccess.getDateCreatedInTicks(filePath), this.fileAccess.getDateModifiedInTicks(filePath));

        return [...filePaths].sort((a, b) => getDate(b) - getDate(a));
    }

    public createPlaylist(playlistFolder: PlaylistFolderModel, playlistName: string): PlaylistModel {
        const fileName: string = this.getFileNameWithoutExtension(playlistName);
        PlaylistName.ensureNotTaken(this.fileAccess, playlistFolder.path, fileName);

        const playlistPath: string = this.fileAccess.combinePath([playlistFolder.path, `${fileName}${FileFormats.m3u}`]);
        const newPlaylist: PlaylistModel = this.playlistModelFactory.create(this._playlistsParentFolderPath, playlistPath, '', false);
        this.fileAccess.createFile(playlistPath);

        return newPlaylist;
    }

    public async deletePlaylistAsync(playlist: PlaylistModel): Promise<void> {
        const filePaths: string[] = await this.getFilePathsNextToAsync(playlist.path);

        await this.fileAccess.deleteFileIfExistsAsync(playlist.path);
        await this.deleteImagesOfGonePlaylistAsync(playlist.path, filePaths);
    }

    public async updatePlaylistAsync(playlist: PlaylistModel, newName: string, newImagePath: string): Promise<void> {
        let playlistPath: string = playlist.path;

        if (newName !== playlist.name) {
            playlistPath = this.updatePlaylistPath(playlist, newName);
        }

        await this.updatePlaylistImageAsync(playlist.path, playlistPath, newImagePath);
    }

    /** Gives a playlist its cover, after it is renamed from oldPlaylistPath to newPlaylistPath (the same if it kept its name). */
    public async updatePlaylistImageAsync(oldPlaylistPath: string, newPlaylistPath: string, newImagePath: string): Promise<void> {
        const filePaths: string[] = await this.getFilePathsNextToAsync(oldPlaylistPath);
        const isSamePlaylist: boolean = newPlaylistPath === oldPlaylistPath;

        if (isSamePlaylist && newImagePath === this.getPlaylistImagePaths(oldPlaylistPath, filePaths)[0]) {
            return;
        }

        // The new image can be one of the old images, for example if the playlist is renamed. So it must be copied before these are deleted.
        if (newImagePath !== Constants.emptyImage && !StringUtils.isNullOrWhiteSpace(newImagePath)) {
            this.createPlaylistImage(newPlaylistPath, newImagePath);
        }

        if (isSamePlaylist) {
            await this.deleteFilesAsync(this.getImagePathsCreatedByDopamine(oldPlaylistPath, filePaths));
        } else {
            await this.deleteImagesOfGonePlaylistAsync(oldPlaylistPath, filePaths);
        }
    }

    private async getFilePathsNextToAsync(playlistPath: string): Promise<string[]> {
        return await this.fileAccess.getFilesInDirectoryAsync(this.fileAccess.getDirectoryPath(playlistPath));
    }

    private async deleteImagesOfGonePlaylistAsync(playlistPath: string, filePaths: string[]): Promise<void> {
        // Another playlist can have the same name ("Rock.m3u" and "Rock.dspl"). Then the covers belong to that one now.
        const isNameStillUsed: boolean = filePaths.some(
            (x) =>
                x !== playlistPath &&
                this.fileValidator.isSupportedPlaylistFile(x) &&
                this.fileAccess.getPathWithoutExtension(x) === this.fileAccess.getPathWithoutExtension(playlistPath),
        );

        if (!isNameStillUsed) {
            await this.deleteFilesAsync(this.getImagePathsCreatedByDopamine(playlistPath, filePaths));
        }
    }

    private async deleteFilesAsync(filePaths: string[]): Promise<void> {
        for (const filePath of filePaths) {
            await this.fileAccess.deleteFileIfExistsAsync(filePath);
        }
    }

    private updatePlaylistPath(playlist: PlaylistModel, newName: string): string {
        const fileName: string = this.getFileNameWithoutExtension(newName);
        const newPlaylistPath: string = this.fileAccess.changeFileName(playlist.path, fileName);

        if (newPlaylistPath !== playlist.path) {
            PlaylistName.ensureNotTaken(this.fileAccess, this.fileAccess.getDirectoryPath(playlist.path), fileName, playlist.path);
            this.fileAccess.renameFileOrDirectory(playlist.path, newPlaylistPath);
        }

        return newPlaylistPath;
    }

    // A name such as "../../Music/x" must not leave the playlist folder.
    private getFileNameWithoutExtension(playlistName: string): string {
        const fileName: string = this.textSanitizer.sanitize(playlistName);

        if (StringUtils.isNullOrWhiteSpace(fileName)) {
            throw new Error(`Playlist name '${playlistName}' cannot be used as a file name`);
        }

        return fileName;
    }

    private createPlaylistImage(playlistPath: string, selectedImagePath: string): void {
        const playlistImageExtension: string = this.fileAccess.getFileExtension(selectedImagePath).toLowerCase();
        const playlistPathWithoutExtension: string = this.fileAccess.getPathWithoutExtension(playlistPath);
        const newPlaylistImagePath: string = `${playlistPathWithoutExtension}-${this.guidFactory.create()}-${playlistImageExtension}`;
        this.fileAccess.copyFile(selectedImagePath, newPlaylistImagePath);
    }
}
