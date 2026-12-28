const fs = require('fs');
const os = require('os');
const path = require('path');
const { Worker } = require('worker_threads');
const { createSandboxDatabase } = require('../../../scripts/dev/db-sandbox');

// The real indexing worker, on a database made by the app's own migrations: songs in an excluded folder leave the collection
// and stay away, also when they are the songs of a CUE sheet, and everything else is left alone.
describe('excluded folders through the real indexing worker', () => {
    let directory;
    let music;
    let database;

    const createWav = (file) => {
        const seconds = 4;
        const wav = Buffer.alloc(44 + 16000 * seconds);
        wav.write('RIFF', 0);
        wav.writeUInt32LE(wav.length - 8, 4);
        wav.write('WAVEfmt ', 8);
        wav.writeUInt32LE(16, 16);
        wav.writeUInt16LE(1, 20);
        wav.writeUInt16LE(1, 22);
        wav.writeUInt32LE(8000, 24);
        wav.writeUInt32LE(16000, 28);
        wav.writeUInt16LE(2, 32);
        wav.writeUInt16LE(16, 34);
        wav.write('data', 36);
        wav.writeUInt32LE(wav.length - 44, 40);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, wav);
    };

    const runWorker = (task) =>
        new Promise((resolve, reject) => {
            const worker = new Worker(path.join(__dirname, '../workers/indexing-worker.js'), {
                workerData: { arg: { task, applicationDataDirectory: directory, skipRemovedFilesDuringRefresh: true } },
            });
            worker.on('error', reject);
            worker.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`Worker exited with code ${code}`))));
        });

    const getPaths = () => database.prepare('SELECT Path FROM Track ORDER BY Path').pluck().all();
    const addFolder = (folder) =>
        database.prepare('INSERT INTO Folder (Path, SafePath, ShowInCollection) VALUES (?, ?, 1)').run(folder, folder.toLowerCase());
    const exclude = (folderId, folder) =>
        database.prepare('INSERT INTO ExcludedFolder (FolderID, Path) VALUES (?, ?)').run(folderId, folder);

    beforeEach(() => {
        directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dopamine-excluded-'));
        music = path.join(directory, 'music');
        fs.mkdirSync(path.join(directory, 'logs'));
        database = createSandboxDatabase(path.join(directory, 'Dopamine.db'));
    });

    afterEach(() => {
        database.close();
        fs.rmSync(directory, { recursive: true, force: true });
    });

    it('removes a CUE album, keeps its neighbours and offline songs, and brings it back', async () => {
        const share = path.join(directory, 'share, offline');
        const offline = path.join(share, 'song.flac');
        const album = path.join(music, 'Album', 'album.wav');
        const neighbour = path.join(music, 'Album 2', 'song.wav');
        createWav(album);
        createWav(neighbour);
        fs.writeFileSync(
            path.join(music, 'Album', 'album.cue'),
            'FILE "album.wav" WAVE\n  TRACK 01 AUDIO\n    TITLE "A"\n    INDEX 01 00:00:00\n  TRACK 02 AUDIO\n    TITLE "B"\n    INDEX 01 00:02:00\n',
        );
        addFolder(music);
        addFolder(share);
        database
            .prepare('INSERT INTO Track (Path, SafePath, IndexingSuccess, NeedsIndexing, PlayCount) VALUES (?, ?, 1, 0, 42)')
            .run(offline, offline);
        database.prepare('INSERT INTO FolderTrack (FolderID, TrackID) VALUES (2, 1)').run();

        await runWorker('always');
        const everything = [neighbour, `${album}|1`, `${album}|2`, offline].sort();
        expect(getPaths()).toEqual(everything);

        database.prepare('UPDATE Track SET PlayCount = 7, DateAdded = 5 WHERE Path = ?').run(neighbour);
        exclude(1, path.dirname(album));
        await runWorker('outdated');
        expect(getPaths()).toEqual([neighbour, offline].sort());

        await runWorker('always');
        expect(getPaths()).toEqual([neighbour, offline].sort());
        expect(database.prepare('SELECT PlayCount, DateAdded FROM Track WHERE Path = ?').get(neighbour)).toEqual({
            PlayCount: 7,
            DateAdded: 5,
        });
        expect(database.prepare('SELECT PlayCount FROM Track WHERE Path = ?').get(offline)).toEqual({ PlayCount: 42 });
        expect(fs.existsSync(album)).toBe(true);

        database.exec('DELETE FROM ExcludedFolder;');
        await runWorker('outdated');
        expect(getPaths()).toEqual(everything);
    }, 60000);
});
