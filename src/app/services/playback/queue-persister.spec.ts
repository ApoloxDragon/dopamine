import { IMock, It, Mock } from 'typemoq';
import { QueuedTrack } from '../../data/entities/queued-track';
import { Track } from '../../data/entities/track';
import { QueuePersister } from './queue-persister';

describe('QueuePersister', () => {
    let queuedTrackRepositoryMock: IMock<any>;
    let trackRepositoryMock: IMock<any>;
    let fileAccessMock: IMock<any>;
    let sut: QueuePersister;

    function createQueuedTrack(path: string, orderId: number, isPlaying: number = 0): QueuedTrack {
        return Object.assign(new QueuedTrack(path), { orderId, isPlaying, progressSeconds: isPlaying ? 12 : 0 });
    }

    beforeEach(() => {
        queuedTrackRepositoryMock = Mock.ofType<any>();
        trackRepositoryMock = Mock.ofType<any>();
        fileAccessMock = Mock.ofType<any>();

        const trackModelFactory: any = {
            createFromTrack: (track: Track) => ({ path: track.path, source: 'collection' }),
            createFromFileAsync: (path: string) =>
                path.includes('damaged') ? Promise.reject(new Error('damaged')) : Promise.resolve({ path, source: 'file' }),
        };

        trackRepositoryMock.setup((x) => x.getTracksForPaths(It.isAny())).returns(() => [new Track('/music/a.mp3')]);
        fileAccessMock.setup((x) => x.pathExistsAsync('/downloads/b.mp3')).returns(() => Promise.resolve(true));
        fileAccessMock.setup((x) => x.pathExistsAsync('/downloads/gone.mp3')).returns(() => Promise.resolve(false));
        fileAccessMock.setup((x) => x.pathExistsAsync('/downloads/damaged.mp3')).returns(() => Promise.resolve(true));
        fileAccessMock.setup((x) => x.pathExistsAsync(It.is((x: string) => x.includes('asleep')))).returns(() => new Promise<boolean>(() => undefined));
        fileAccessMock.setup((x) => x.getDirectoryPath(It.isAny())).returns((x: string) => x.slice(0, x.lastIndexOf('/')));

        sut = new QueuePersister(
            queuedTrackRepositoryMock.object,
            trackRepositoryMock.object,
            trackModelFactory,
            { albumKeyIndex: '' } as any,
            fileAccessMock.object,
            Mock.ofType<any>().object,
        );
    });

    it('should restore files which are not in the collection, and skip files which no longer exist', async () => {
        queuedTrackRepositoryMock
            .setup((x) => x.getSavedQueuedTracks())
            .returns(() => [
                createQueuedTrack('/downloads/b.mp3', 2, 1),
                createQueuedTrack('/music/a.mp3', 0),
                createQueuedTrack('/downloads/gone.mp3', 1),
                createQueuedTrack('/music/a.mp3', 3),
            ]);

        const info = await sut.restoreAsync();

        expect(info.tracks.map((x: any) => `${x.source}:${x.path}`)).toEqual([
            'collection:/music/a.mp3',
            'file:/downloads/b.mp3',
            'collection:/music/a.mp3',
        ]);
        expect(info.playbackOrder).toEqual([0, 1, 2]);
        expect(info.playingTrack?.path).toEqual('/downloads/b.mp3');
        expect(info.progressSeconds).toEqual(12);
    });

    it('should keep the rest of the queue when a file cannot be read', async () => {
        queuedTrackRepositoryMock
            .setup((x) => x.getSavedQueuedTracks())
            .returns(() => [createQueuedTrack('/downloads/damaged.mp3', 0), createQueuedTrack('/music/a.mp3', 1, 1)]);

        const info = await sut.restoreAsync();

        expect(info.tracks.map((x) => x.path)).toEqual(['/music/a.mp3']);
        expect(info.playingTrack?.path).toEqual('/music/a.mp3');
    });

    it('should not keep the application waiting for a sleeping network share, whatever is on it', async () => {
        jest.useFakeTimers();

        try {
            const share: string = '/run/user/1000/gvfs/smb-share:server=asleep,share=music';
            const sleeping: QueuedTrack[] = Array.from({ length: 300 }, (_, i) => createQueuedTrack(`${share}/folder${i}/${i}.mp3`, i + 1));
            queuedTrackRepositoryMock
                .setup((x) => x.getSavedQueuedTracks())
                .returns(() => [...sleeping, createQueuedTrack('/music/a.mp3', 0), createQueuedTrack('/downloads/b.mp3', 301)]);

            const restoring = sut.restoreAsync();
            await jest.advanceTimersByTimeAsync(3100);

            expect((await restoring).tracks.map((x) => x.path)).toEqual(['/music/a.mp3', '/downloads/b.mp3']);
        } finally {
            jest.useRealTimers();
        }
    });

    it('should stop asking after a few folders that do not answer', async () => {
        jest.useFakeTimers();

        try {
            queuedTrackRepositoryMock
                .setup((x) => x.getSavedQueuedTracks())
                .returns(() => Array.from({ length: 300 }, (_, i) => createQueuedTrack(`/mnt/asleep${i}/${i}.mp3`, i)));

            const restoring = sut.restoreAsync();
            await jest.advanceTimersByTimeAsync(6100);

            expect((await restoring).tracks).toEqual([]);
        } finally {
            jest.useRealTimers();
        }
    });
});
