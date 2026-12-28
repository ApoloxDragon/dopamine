import { FileFormats } from '../../common/application/file-formats';
import { FileAccessBase } from '../../common/io/file-access.base';

export class PlaylistNameTakenError extends Error {
    public constructor(public readonly playlistName: string) {
        super(`A playlist named '${playlistName}' already exists`);
    }
}

export class PlaylistName {
    /**
     * Throws if another playlist in the folder has this name. Normal and smart playlists count together: a cover belongs to a playlist
     * by its name only, so two playlists with the same name would delete each other's cover.
     * @param currentPath The playlist that gets the name, if it exists already. It may keep its name, or change only the case of it.
     */
    public static ensureNotTaken(fileAccess: FileAccessBase, folderPath: string, playlistName: string, currentPath?: string): void {
        for (const extension of FileFormats.supportedPlaylistExtensions) {
            if (fileAccess.isPathTaken(fileAccess.combinePath([folderPath, `${playlistName}${extension}`]), currentPath)) {
                throw new PlaylistNameTakenError(playlistName);
            }
        }
    }
}
