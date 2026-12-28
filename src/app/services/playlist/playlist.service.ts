import { Injectable } from '@angular/core';
import { Observable, Subject } from 'rxjs';
import { Logger } from '../../common/logger';
import { AlbumModel } from '../album/album-model';
import { ArtistModel } from '../artist/artist-model';
import { ArtistType } from '../artist/artist-type';
import { GenreModel } from '../genre/genre-model';
import { PlaylistFolderModel } from '../playlist-folder/playlist-folder-model';
import { PlaylistFolderModelFactory } from '../playlist-folder/playlist-folder-model-factory';
import { TrackModel } from '../track/track-model';
import { TrackModelFactory } from '../track/track-model-factory';
import { TrackModels } from '../track/track-models';
import { PlaylistDecoder } from './playlist-decoder';
import { PlaylistEntry } from './playlist-entry';
import { PlaylistFileManager } from './playlist-file-manager';
import { PlaylistModel } from './playlist-model';
import { PlaylistNameTakenError } from './playlist-name';
import { PlaylistServiceBase } from './playlist.service.base';
import { TrackServiceBase } from '../track/track.service.base';
import { FileAccessBase } from '../../common/io/file-access.base';
import { CollectionUtils } from '../../common/utils/collections-utils';
import { FileValidator } from '../../common/validation/file-validator';
import { NotificationServiceBase } from '../notification/notification.service.base';
import { debounceTime, distinctUntilChanged } from 'rxjs/operators';
import { Constants } from '../../common/application/constants';
import { PlaylistUpdateInfo } from './playlist-update-info';
import { PromiseUtils } from '../../common/utils/promise-utils';
import { SettingsBase } from '../../common/settings/settings.base';
import { SmartPlaylistParser } from './smart-playlist-parser';
import { SmartPlaylistQueryBuilder } from './smart-playlist-query-builder';
import { TrackRepositoryBase } from '../../data/repositories/track-repository.base';
import { FileFormats } from '../../common/application/file-formats';
import { CueTrackPath } from '../../common/utils/cue-track-path';

@Injectable()
export class PlaylistService implements PlaylistServiceBase {
    private _playlistsParentFolderPath: string = '';
    private _activePlaylistFolder: PlaylistFolderModel = this.playlistFolderModelFactory.createDefault();
    private playlistsChanged: Subject<void> = new Subject();
    private playlistTracksChanged: Subject<void> = new Subject();
    private delayedUpdatePlaylistFile: Subject<PlaylistUpdateInfo> = new Subject<PlaylistUpdateInfo>();
    private _isUpdatingPlaylistFile: boolean = false;

    public constructor(
        private trackService: TrackServiceBase,
        private notificationService: NotificationServiceBase,
        private playlistFolderModelFactory: PlaylistFolderModelFactory,
        private playlistFileManager: PlaylistFileManager,
        private playlistDecoder: PlaylistDecoder,
        private trackModelFactory: TrackModelFactory,
        private fileValidator: FileValidator,
        private fileAccess: FileAccessBase,
        private settings: SettingsBase,
        private logger: Logger,
        private smartPlaylistParser: SmartPlaylistParser,
        private smartPlaylistQueryBuilder: SmartPlaylistQueryBuilder,
        private trackRepository: TrackRepositoryBase,
    ) {
        this.initialize();
    }

    public get isUpdatingPlaylistFile(): boolean {
        return this._isUpdatingPlaylistFile;
    }

    public get playlistsParentFolderPath(): string {
        return this._playlistsParentFolderPath;
    }

    public get activePlaylistFolder(): PlaylistFolderModel {
        return this._activePlaylistFolder;
    }

    public get hasActivePlaylistFolder(): boolean {
        return !this._activePlaylistFolder.isDefault;
    }

    public playlistsChanged$: Observable<void> = this.playlistsChanged.asObservable();
    public playlistTracksChanged$: Observable<void> = this.playlistTracksChanged.asObservable();

    public notifyPlaylistsChanged(): void {
        this.playlistsChanged.next();
    }

    public notifyPlaylistTracksChanged(): void {
        this.playlistTracksChanged.next();
    }

    public async addArtistsToPlaylistAsync(playlistPath: string, playlistName: string, artistsToAdd: ArtistModel[]): Promise<void> {
        if (playlistPath == undefined) {
            throw new Error('playlistPath is undefined');
        }

        if (artistsToAdd == undefined) {
            throw new Error('artistsToAdd is undefined');
        }

        const tracks: TrackModels = this.trackService.getTracksForArtists(artistsToAdd, ArtistType.allArtists);
        await this.addTracksToPlaylistAsync(playlistPath, playlistName, tracks.tracks);
    }

    public async addGenresToPlaylistAsync(playlistPath: string, playlistName: string, genresToAdd: GenreModel[]): Promise<void> {
        if (playlistPath == undefined) {
            throw new Error('playlistPath is undefined');
        }

        if (genresToAdd == undefined) {
            throw new Error('genresToAdd is undefined');
        }

        const genreNames: string[] = genresToAdd.map((x) => x.name);
        const tracks: TrackModels = this.trackService.getTracksForGenres(genreNames);
        await this.addTracksToPlaylistAsync(playlistPath, playlistName, tracks.tracks);
    }

    public async addAlbumsToPlaylistAsync(playlistPath: string, playlistName: string, albumsToAdd: AlbumModel[]): Promise<void> {
        if (playlistPath == undefined) {
            throw new Error('playlistPath is undefined');
        }

        if (albumsToAdd == undefined) {
            throw new Error('albumsToAdd is undefined');
        }

        const albumKeys: string[] = albumsToAdd.map((x) => x.albumKey);
        const tracks: TrackModels = this.trackService.getTracksForAlbums(albumKeys);
        await this.addTracksToPlaylistAsync(playlistPath, playlistName, tracks.tracks);
    }

    public async addTracksToPlaylistAsync(playlistPath: string, playlistName: string, tracksToAdd: TrackModel[]): Promise<void> {
        if (playlistPath == undefined) {
            throw new Error('playlistPath is undefined');
        }

        if (tracksToAdd == undefined) {
            throw new Error('tracksToAdd is undefined');
        }

        if (this.isSmartPlaylistPath(playlistPath)) {
            this.logger.warn(
                `Attempted to add tracks to smart playlist '${playlistPath}'. Ignoring request.`,
                'PlaylistService',
                'addTracksToPlaylistAsync',
            );
            return;
        }

        try {
            for (const path of tracksToAdd.map((x) => x.path)) {
                await this.fileAccess.appendTextToFileAsync(playlistPath, path);
            }

            if (tracksToAdd.length === 1) {
                await this.notificationService.singleTrackAddedToPlaylistAsync(playlistName);
            } else {
                await this.notificationService.multipleTracksAddedToPlaylistAsync(playlistName, tracksToAdd.length);
            }
        } catch (e: unknown) {
            this.logger.error(e, `Could not add tracks to playlist '${playlistPath}'`, 'PlaylistService', 'addTracksToPlaylist');
            throw new Error(e instanceof Error ? e.message : 'Unknown error');
        }
    }

    public async removeTracksFromPlaylistsAsync(tracksToRemove: TrackModel[]): Promise<void> {
        if (tracksToRemove == undefined) {
            throw new Error('tracksToRemove is undefined');
        }

        let hasRemovedTracks: boolean = false;

        try {
            const tracksToRemoveGroupedByPlaylistPath: Map<string, TrackModel[]> = CollectionUtils.groupBy(
                tracksToRemove,
                (track: TrackModel) => track.playlistPath,
            );

            for (const playlistPath of Array.from(tracksToRemoveGroupedByPlaylistPath.keys())) {
                if (this.isSmartPlaylistPath(playlistPath)) {
                    this.logger.warn(
                        `Attempted to remove tracks from smart playlist '${playlistPath}'. Ignoring request.`,
                        'PlaylistService',
                        'removeTracksFromPlaylistsAsync',
                    );
                    continue;
                }

                const tracksToRemoveForSinglePlaylist: TrackModel[] = tracksToRemoveGroupedByPlaylistPath.get(playlistPath) ?? [];

                await this.removeTracksFromSinglePlaylistAsync(playlistPath, tracksToRemoveForSinglePlaylist);
                hasRemovedTracks = true;
            }
        } catch (e: unknown) {
            this.logger.error(e, 'Could not remove tracks from playlists.', 'PlaylistService', 'removeTracksFromPlaylistsAsync');

            throw new Error(e instanceof Error ? e.message : 'Unknown error');
        }

        if (hasRemovedTracks) {
            this.playlistTracksChanged.next();
        }
    }

    private isSmartPlaylistPath(playlistPath: string): boolean {
        return this.fileAccess.getFileExtension(playlistPath).toLowerCase() === FileFormats.dspl;
    }

    private async removeTracksFromSinglePlaylistAsync(playlistPath: string, tracksToRemove: TrackModel[]): Promise<void> {
        if (playlistPath == undefined) {
            throw new Error('playlistPath is undefined');
        }

        if (tracksToRemove == undefined) {
            throw new Error('tracksToRemove is undefined');
        }

        try {
            // Uses the playlist entries instead of the tracks, to keep tracks which are unavailable (e.g. on an unplugged drive).
            const playlistEntries: PlaylistEntry[] = await this.playlistDecoder.decodePlaylistAsync(playlistPath);
            const trackPathsToRemove: Set<string> = new Set(tracksToRemove.map((x) => x.path.toLowerCase()));

            await this.fileAccess.replaceMultiLineTextInFileAsync(
                playlistPath,
                playlistEntries.filter((x) => !trackPathsToRemove.has(x.decodedPath.toLowerCase())).map((x) => x.line),
            );
        } catch (e: unknown) {
            this.logger.error(
                e,
                `Could not remove tracks from playlist '${playlistPath}'`,
                'PlaylistService',
                'removeTracksFromPlaylistAsync',
            );
            throw new Error(e instanceof Error ? e.message : 'Unknown error');
        }
    }

    public setActivePlaylistFolder(selectedPlaylistFolders: PlaylistFolderModel[]): void {
        this._activePlaylistFolder = this.playlistFolderModelFactory.createDefault();

        if (selectedPlaylistFolders != undefined && selectedPlaylistFolders.length > 0) {
            this._activePlaylistFolder = selectedPlaylistFolders[0];
        }
    }

    public async getPlaylistsInParentFolder(): Promise<PlaylistModel[]> {
        return await this.playlistFileManager.getPlaylistsInPathAsync(this._playlistsParentFolderPath);
    }

    public async getPlaylistsAsync(playlistFolders: PlaylistFolderModel[]): Promise<PlaylistModel[]> {
        const playlists: PlaylistModel[] = [];

        for (const playlistFolder of playlistFolders) {
            const playlistsInPlaylistFolder: PlaylistModel[] = await this.playlistFileManager.getPlaylistsInPathAsync(playlistFolder.path);
            playlists.push(...playlistsInPlaylistFolder);
        }

        return playlists;
    }

    public async deletePlaylistAsync(playlist: PlaylistModel): Promise<void> {
        await this.playlistFileManager.deletePlaylistAsync(playlist);

        this.playlistsChanged.next();
    }

    public async updatePlaylistDetailsAsync(playlist: PlaylistModel, newName: string, newImagePath: string): Promise<void> {
        try {
            if (playlist.isDefault) {
                playlist = this.playlistFileManager.createPlaylist(this.activePlaylistFolder, newName);
                newName = playlist.name;
                this.logger.info(`Created new playlist '${playlist.path}'`, 'PlaylistService', 'updatePlaylistDetailsAsync');
            }

            await this.playlistFileManager.updatePlaylistAsync(playlist, newName, newImagePath);
        } catch (e: unknown) {
            this.logger.error(e, 'Could not update playlist details', 'PlaylistService', 'updatePlaylistDetailsAsync');

            if (e instanceof PlaylistNameTakenError) {
                throw e;
            }

            throw new Error(e instanceof Error ? e.message : 'Unknown error');
        } finally {
            // Also after a failure: the playlist can be created or renamed already, when only its cover could not be copied.
            this.playlistsChanged.next();
        }
    }

    public async getTracksAsync(playlists: PlaylistModel[]): Promise<TrackModels> {
        if (this.playlistsParentFolderPath == undefined) {
            this.logger.warn(`Playlists is undefined. Returning empty array of tracks`, 'PlaylistService', 'getTracksAsync');

            return new TrackModels();
        }

        const trackModels: TrackModels = new TrackModels();

        for (const playlist of playlists) {
            const playlistTracks: TrackModel[] = await this.decodePlaylistAsync(playlist.path);

            for (const playlistTrack of playlistTracks) {
                playlistTrack.playlistPath = playlist.path;
                trackModels.addTrack(playlistTrack);
            }
        }

        return trackModels;
    }

    private initialize(): void {
        this._playlistsParentFolderPath = this.playlistFileManager.playlistsParentFolderPath;
        this.playlistFileManager.ensurePlaylistsParentFolderExists(this._playlistsParentFolderPath);

        this.delayedUpdatePlaylistFile
            .pipe(debounceTime(Constants.playlistsSaveDelayMilliseconds))
            .subscribe((playlistUpdateInfo: PlaylistUpdateInfo) => {
                PromiseUtils.noAwait(this.updatePlaylistFileAsync(playlistUpdateInfo.playlistPath, playlistUpdateInfo.tracks));
            });
    }

    private async decodePlaylistAsync(playlistPath: string): Promise<TrackModel[]> {
        const extension = this.fileAccess.getFileExtension(playlistPath);

        if (extension === FileFormats.dspl) {
            return this.decodeSmartPlaylist(playlistPath);
        }

        const tracks: TrackModel[] = [];
        let playlistEntries: PlaylistEntry[] = [];

        try {
            playlistEntries = await this.playlistDecoder.decodePlaylistAsync(playlistPath);
        } catch (e: unknown) {
            this.logger.error(e, `Could not decode playlist with path='${playlistPath}'`, 'PlaylistService', 'decodePlaylistAsync');
            throw new Error(e instanceof Error ? e.message : 'Unknown error');
        }

        const albumKeyIndex = this.settings.albumKeyIndex;

        // The path of a CUE song ("album.flac|3") is not a file. It is only looked up in the library, never on the disk.
        const isCuePath = (path: string): boolean => CueTrackPath.parse(path) != undefined;

        const playablePaths: string[] = playlistEntries
            .filter((entry) => isCuePath(entry.decodedPath) || this.fileValidator.isPlayableAudioFile(entry.decodedPath))
            .map((entry) => entry.decodedPath);

        const dbTracks = this.trackRepository.getTracksForPaths(playablePaths);
        const dbTracksByPath = new Map<string, TrackModel>();

        if (dbTracks != undefined) {
            for (const dbTrack of dbTracks) {
                dbTracksByPath.set(dbTrack.path.toLowerCase(), this.trackModelFactory.createFromTrack(dbTrack, albumKeyIndex));
            }
        }

        const playableCueAudioPaths = new Map<string, boolean>();

        for (const path of playablePaths) {
            const dbTrackModel = dbTracksByPath.get(path.toLowerCase());

            if (isCuePath(path)) {
                if (dbTrackModel != undefined && this.isPlayableCueTrack(dbTrackModel, playableCueAudioPaths)) {
                    tracks.push(dbTrackModel);
                }
            } else if (dbTrackModel != undefined) {
                tracks.push(dbTrackModel);
            } else {
                const track: TrackModel = await this.trackModelFactory.createFromFileAsync(path, albumKeyIndex);
                tracks.push(track);
            }
        }

        return tracks;
    }

    // The songs of an album share one file, which is checked once.
    private isPlayableCueTrack(track: TrackModel, playableAudioPaths: Map<string, boolean>): boolean {
        if (!track.isCueTrack) {
            return false;
        }

        const isPlayable: boolean = playableAudioPaths.get(track.audioPath) ?? this.fileValidator.isPlayableAudioFile(track.audioPath);
        playableAudioPaths.set(track.audioPath, isPlayable);

        return isPlayable;
    }

    private decodeSmartPlaylist(playlistPath: string): TrackModel[] {
        try {
            const definition = this.smartPlaylistParser.parse(playlistPath);
            const whereClause = this.smartPlaylistQueryBuilder.buildWhereClause(definition);
            const dbTracks = this.trackRepository.getTracksForSmartPlaylist(whereClause);
            const albumKeyIndex = this.settings.albumKeyIndex;

            if (dbTracks == undefined) {
                return [];
            }

            return dbTracks.map((track) => this.trackModelFactory.createFromTrack(track, albumKeyIndex));
        } catch (e: unknown) {
            this.logger.error(e, `Could not decode smart playlist with path='${playlistPath}'`, 'PlaylistService', 'decodeSmartPlaylist');
            return [];
        }
    }

    public async updatePlaylistOrderAsync(tracks: TrackModel[]): Promise<void> {
        if (tracks == undefined) {
            throw new Error('tracks is undefined');
        }

        if (tracks.length === 0) {
            throw new Error('tracks is empty');
        }

        if (!this.areTrackFromSinglePlaylist(tracks)) {
            return;
        }

        // The file of a smart playlist holds its rules, not songs.
        if (this.isSmartPlaylistPath(tracks[0].playlistPath)) {
            this.logger.warn(
                `Attempted to reorder tracks of smart playlist '${tracks[0].playlistPath}'. Ignoring request.`,
                'PlaylistService',
                'updatePlaylistOrderAsync',
            );
            return;
        }

        this._isUpdatingPlaylistFile = true;
        this.delayedUpdatePlaylistFile.next(new PlaylistUpdateInfo(tracks[0].playlistPath, tracks));
    }

    private areTrackFromSinglePlaylist(tracks: TrackModel[]): boolean {
        const uniquePlaylistPaths: Set<string> = new Set(tracks.map((x) => x.playlistPath));

        return uniquePlaylistPaths.size === 1;
    }

    private async updatePlaylistFileAsync(playlistPath: string, tracks: TrackModel[]): Promise<void> {
        try {
            const playlistEntries: PlaylistEntry[] = await this.playlistDecoder.decodePlaylistAsync(playlistPath);
            const orderedPaths: string[] = tracks.map((x) => x.path);
            const availablePaths: Set<string> = new Set(orderedPaths.map((x) => x.toLowerCase()));

            // Every line stays as it was (e.g. a relative path), only its position changes
            const linesByPath: Map<string, string | Buffer> = new Map(playlistEntries.map((x) => [x.decodedPath.toLowerCase(), x.line]));
            const orderedLines: (string | Buffer)[] = orderedPaths.map((x) => linesByPath.get(x.toLowerCase()) ?? x);

            // Tracks which are unavailable (e.g. on an unplugged drive) keep their position in the playlist
            const lines: (string | Buffer)[] = playlistEntries.map((x) =>
                availablePaths.has(x.decodedPath.toLowerCase()) ? (orderedLines.shift() ?? x.line) : x.line,
            );

            await this.fileAccess.replaceMultiLineTextInFileAsync(playlistPath, [...lines, ...orderedLines]);
        } catch (e: unknown) {
            this.logger.error(e, `Could not update tracks in playlist '${playlistPath}'`, 'PlaylistService', 'updatePlaylistFileAsync');
            throw new Error(e instanceof Error ? e.message : 'Unknown error');
        } finally {
            this._isUpdatingPlaylistFile = false;
        }
    }
}
