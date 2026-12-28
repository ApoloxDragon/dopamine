import { Injectable } from '@angular/core';
import { FileFormats } from '../../common/application/file-formats';
import { StringUtils } from '../../common/utils/string-utils';
import { PlaylistEntry } from './playlist-entry';
import { FileAccessBase } from '../../common/io/file-access.base';

@Injectable()
export class PlaylistDecoder {
    // About 500 000 songs
    private readonly maximumSizeInBytes: number = 50 * 1024 * 1024;

    public constructor(private fileAccess: FileAccessBase) {}

    public async decodePlaylistAsync(playlistPath: string): Promise<PlaylistEntry[]> {
        let playlistEntries: PlaylistEntry[] = [];

        const fileExtension: string = this.fileAccess.getFileExtension(playlistPath).toLowerCase();

        if (fileExtension === FileFormats.m3u || fileExtension === FileFormats.m3u8) {
            playlistEntries = await this.decodeM3uPlaylistAsync(playlistPath);
        }

        return playlistEntries;
    }

    private async decodeM3uPlaylistAsync(playlistPath: string): Promise<PlaylistEntry[]> {
        const playlistEntries: PlaylistEntry[] = [];
        const fileLines: Buffer[] = await this.readPlaylistLinesAsync(playlistPath);

        for (const lineBytes of fileLines) {
            const utf8Line: string | undefined = this.decodeUtf8(lineBytes);
            const fileLine: string = utf8Line ?? new TextDecoder('windows-1252').decode(lineBytes);

            // We don't process empty lines and lines containing comments
            if (!StringUtils.isNullOrWhiteSpace(fileLine) && !fileLine.startsWith('#')) {
                const fullTrackPath: string = this.ensureFullTrackPath(playlistPath, fileLine);

                if (!StringUtils.isNullOrWhiteSpace(fullTrackPath)) {
                    playlistEntries.push(new PlaylistEntry(fileLine, fullTrackPath, utf8Line == undefined ? lineBytes : undefined));
                }
            }
        }

        return playlistEntries;
    }

    private async readPlaylistLinesAsync(playlistPath: string): Promise<Buffer[]> {
        if (this.fileAccess.getFileSizeInBytes(playlistPath) > this.maximumSizeInBytes) {
            throw new Error(`Playlist '${playlistPath}' is too big`);
        }

        const fileContent: Buffer = await this.fileAccess.getFileContentAsBufferAsync(playlistPath);

        // Lines are decoded one by one, because adding tracks appends UTF-8 lines to playlists which can have another encoding.
        return fileContent
            .toString('latin1')
            .split(/\r\n|\n|\r/)
            .map((line) => Buffer.from(line, 'latin1'));
    }

    private decodeUtf8(line: Buffer): string | undefined {
        try {
            return new TextDecoder('utf-8', { fatal: true }).decode(line);
        } catch {
            return undefined;
        }
    }

    private ensureFullTrackPath(playlistPath: string, trackPath: string): string {
        let fullTrackPath: string = '';
        const playlistDirectory: string = this.fileAccess.getDirectoryPath(playlistPath);

        if (this.fileAccess.isAbsolutePath(trackPath)) {
            fullTrackPath = trackPath;
        } else {
            fullTrackPath = this.fileAccess.generateFullPath(playlistDirectory, trackPath);
        }

        return fullTrackPath;
    }
}
