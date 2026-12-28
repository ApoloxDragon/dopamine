import { Injectable } from '@angular/core';
import { Constants } from '../../common/application/constants';
import { CueTrackPath } from '../../common/utils/cue-track-path';
import { StringUtils } from '../../common/utils/string-utils';
import { FileAccessBase } from '../../common/io/file-access.base';
import { SettingsBase } from '../../common/settings/settings.base';
import { TrackRepositoryBase } from '../../data/repositories/track-repository.base';

@Injectable()
export class ExternalArtworkPathGetter {
    public constructor(
        private fileAccess: FileAccessBase,
        private trackRepository: TrackRepositoryBase,
        private settings: SettingsBase,
    ) {}

    public async getExternalArtworkPathAsync(audioFilePath: string | undefined): Promise<string> {
        if (StringUtils.isNullOrWhiteSpace(audioFilePath)) {
            return '';
        }

        const directory: string = this.fileAccess.getDirectoryPath(audioFilePath!);
        const filesInDirectory: string[] = await this.fileAccess.getFilesInDirectoryAsync(directory);
        const audioFilePathWithoutExtension: string = this.fileAccess.getFileNameWithoutExtension(audioFilePath!);

        // An image named after the audio file is unambiguous, so it always applies.
        const fileNameImages: string[] = Constants.externalCoverArtPatterns
            .filter((x) => x.includes('%filename%'))
            .map((x) => StringUtils.replaceAll(x, '%filename%', audioFilePathWithoutExtension).toLowerCase());
        const fileNameArtworkPath: string = this.findCover(filesInDirectory, fileNameImages);

        if (fileNameArtworkPath.length > 0) {
            return fileNameArtworkPath;
        }

        // A folder image only applies if the folder does not mix albums.
        const folderImages: string[] = this.isInFolderOfSeveralAlbums(audioFilePath!, directory)
            ? []
            : Constants.externalCoverArtPatterns.filter((x) => !x.includes('%filename%'));
        const folderArtworkPath: string = this.findCover(filesInDirectory, folderImages);

        if (folderArtworkPath.length > 0) {
            return folderArtworkPath;
        }

        // Rips often keep the cover with the booklet scans: "Album/Artwork/Front.jpg", "Album/Scans/cover.jpg".
        return this.findCoverInArtworkSubfoldersAsync(directory, [...folderImages, ...fileNameImages]);
    }

    /** Names of subfolders (lower case) where a cover is also looked for. */
    public static readonly artworkSubfolderNames: string[] = ['artwork', 'artworks', 'scans', 'scan', 'covers', 'cover', 'art', 'images'];

    private findCover(filePaths: string[], lowerCaseCoverArtPossibilities: string[]): string {
        // In the order of the patterns, so "front" wins over "folder" whatever order the files are listed in.
        for (const possibility of lowerCaseCoverArtPossibilities) {
            const match: string | undefined = filePaths.find((x) => this.fileAccess.getFileName(x).toLowerCase() === possibility);

            if (match !== undefined) {
                return match;
            }
        }

        return '';
    }

    private async findCoverInArtworkSubfoldersAsync(directory: string, lowerCaseCoverArtPossibilities: string[]): Promise<string> {
        let subfolders: string[];

        try {
            subfolders = await this.fileAccess.getDirectoriesInDirectoryAsync(directory);
        } catch (e: unknown) {
            return '';
        }

        const artworkSubfolders: string[] = (subfolders ?? []).filter((x) =>
            ExternalArtworkPathGetter.artworkSubfolderNames.includes(this.fileAccess.getFileName(x).toLowerCase()),
        );

        for (const subfolder of artworkSubfolders) {
            try {
                const cover: string = this.findCover(
                    await this.fileAccess.getFilesInDirectoryAsync(subfolder),
                    lowerCaseCoverArtPossibilities,
                );

                if (cover.length > 0) {
                    return cover;
                }
            } catch (e: unknown) {
                // An unreadable subfolder is skipped.
            }
        }

        return '';
    }

    /**
     * True for a song in a folder with loose songs of several albums: the image there belongs to one of them at most.
     *
     * Albums with a CUE sheet are different. Several of them in one folder usually belong together (a CD set, one file per
     * disc) and share the image, so they always get it, and they do not make the folder a mixed one for the other songs.
     */
    private isInFolderOfSeveralAlbums(audioFilePath: string, directory: string): boolean {
        const albumKeys: Set<string> = new Set();

        for (const track of this.trackRepository.getPathsAndAlbumKeysStartingWith(this.settings.albumKeyIndex, directory)) {
            const cueTrackPath = CueTrackPath.parse(track.path);

            if (cueTrackPath !== undefined) {
                if (cueTrackPath.audioPath === audioFilePath) {
                    return false;
                }

                continue;
            }

            // The prefix also matches subfolders and siblings such as "Album 2". Songs without an album title don't count as an album.
            if (!StringUtils.isNullOrWhiteSpace(track.albumKey) && this.fileAccess.getDirectoryPath(track.path) === directory) {
                albumKeys.add(track.albumKey);
            }
        }

        return albumKeys.size > 1;
    }
}
