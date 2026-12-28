import { Injectable } from '@angular/core';
import { Observable, Subject } from 'rxjs';
import { Logger } from '../../common/logger';
import { TrackModel } from '../track/track-model';
import { CollectionServiceBase } from './collection.service.base';
import { PlaybackService } from '../playback/playback.service';
import { TrackRepositoryBase } from '../../data/repositories/track-repository.base';
import { DesktopBase } from '../../common/io/desktop.base';
import { FileAccessBase } from '../../common/io/file-access.base';

@Injectable()
export class CollectionService implements CollectionServiceBase {
    private collectionChanged: Subject<void> = new Subject();

    public constructor(
        private playbackService: PlaybackService,
        private trackRepository: TrackRepositoryBase,
        private desktop: DesktopBase,
        private fileAccess: FileAccessBase,
        private logger: Logger,
    ) {}

    public collectionChanged$: Observable<void> = this.collectionChanged.asObservable();

    public async deleteTracksAsync(tracks: TrackModel[]): Promise<boolean> {
        let couldDeleteAllTracks: boolean = true;

        // Safety guard: a CUE track shares its audio file with every other track of the album. Deleting "its file"
        // would delete the whole album, so CUE tracks are never deleted here (see docs/cue-support/DRAFTS.md, D1).
        // The Folders view shows the audio file itself, as one long song that is not a CUE track (D8), so the file is checked too.
        // If the library cannot be read, this throws and nothing is deleted.
        const cueAudioPaths: Set<string> = new Set((this.trackRepository.getCueAudioPaths() ?? []).map((x) => this.getComparablePath(x)));
        const isCueTrackOrFile = (x: TrackModel): boolean => x.isCueTrack || cueAudioPaths.has(this.getComparablePath(x.path));
        const cueTracks: TrackModel[] = tracks.filter((x) => isCueTrackOrFile(x));

        if (cueTracks.length > 0) {
            this.logger.warn(
                `Refusing to delete ${cueTracks.length} CUE track(s): their file contains the whole album ('${cueTracks[0].audioPath}')`,
                'CollectionService',
                'deleteTracksAsync',
            );
            couldDeleteAllTracks = false;
            tracks = tracks.filter((x) => !isCueTrackOrFile(x));
        }

        this.trackRepository.deleteTracks(tracks.map((x) => x.id));

        for (const track of tracks) {
            await this.playbackService.stopIfPlayingAsync(track);

            try {
                await this.desktop.moveFileToTrashAsync(track.path);
            } catch (e: unknown) {
                this.logger.warn(
                    `Could not move file '${track.path}' to the trash. Attempting permanent delete.`,
                    'CollectionService',
                    'deleteTracksAsync',
                );

                try {
                    await this.fileAccess.deleteFileIfExistsAsync(track.path);
                } catch (e2: unknown) {
                    this.logger.error(e2, `Could not permanently delete file '${track.path}'`, 'CollectionService', 'deleteTracksAsync');
                    couldDeleteAllTracks = false;
                }
            }
        }

        this.collectionChanged.next();

        return couldDeleteAllTracks;
    }

    /** Windows paths can differ in case and separators and still be one file. In doubt a file is kept, not deleted. */
    private getComparablePath(path: string): string {
        return path
            .replace(/[\\/]+/g, '/')
            .normalize('NFC')
            .toLowerCase();
    }
}
