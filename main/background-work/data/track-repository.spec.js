const { createSandboxDatabase } = require('../../../scripts/dev/db-sandbox');
const { TrackRepository } = require('./track-repository');

describe('TrackRepository.updateTracks', () => {
    let database;
    let repository;

    const getUserData = () =>
        database.prepare('SELECT NewRating, Love, PlayCount, SkipCount, DateLastPlayed FROM Track WHERE TrackID = 1').raw().get();

    beforeEach(() => {
        database = createSandboxDatabase();
        repository = new TrackRepository({ create: () => database });
        database
            .prepare(
                `INSERT INTO Track (Path, SafePath, IndexingSuccess, NeedsIndexing, NewRating, Love, PlayCount, SkipCount, DateLastPlayed)
                 VALUES ('/music/a.mp3', '/music/a.mp3', 1, 1, 0, 0, 5, 1, 100)`,
            )
            .run();
    });

    afterEach(() => database.close());

    it('should keep what the user did while the files were being read', () => {
        const [track] = repository.getAllTracks();

        // Reading the files takes minutes. Meanwhile, the song is played, loved and rated in the window.
        database.exec('UPDATE Track SET NewRating = 8, Love = 1, PlayCount = 6, SkipCount = 2, DateLastPlayed = 200;');
        track.trackTitle = 'New title';
        expect(repository.updateTracks([track])).toEqual([]);

        expect(getUserData()).toEqual([8, 1, 6, 2, 200]);
        expect(database.prepare('SELECT TrackTitle FROM Track').pluck().get()).toBe('New title');
    });

    it('should save a rating that was read from the file', () => {
        const [track] = repository.getAllTracks();
        track.rating = 6;
        repository.updateTracks([track]);

        expect(getUserData()).toEqual([6, 0, 5, 1, 100]);
    });
});
