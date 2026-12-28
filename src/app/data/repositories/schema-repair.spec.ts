/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-var-requires, @typescript-eslint/no-require-imports */
// Real SQLite: databases of official Dopamine and of our own releases, opened by the app's own migrator.
// Official 3.1.0 has another migration 15 than we have, so the version of a database does not say what is in it.
// Runs with: npm run test-database-integration
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Logger } from '../../common/logger';
import { DatabaseFactory } from '../database-factory';
import { DatabaseMigrator } from '../database-migrator';
import { Migration } from '../migration';
import { ListeningSessionRepository } from './listening-session-repository';
import { ExcludedFolder } from '../entities/excluded-folder';
import { FolderRepository } from './folder-repository';
import { LikedRepository } from './liked-repository';
import { TrackRepository } from './track-repository';

const Database = require('better-sqlite3');

// Migration 15 of official Dopamine 3.1.0
const officialMigration15: string =
    'CREATE TABLE ExcludedFolder (ExcludedFolderID INTEGER PRIMARY KEY, FolderID INTEGER NOT NULL, Path TEXT NOT NULL UNIQUE);';

describe('Schema repair', () => {
    let directory: string;
    let file: string;
    let databases: any[];
    let errors: string[];
    let warnings: string[];

    const open = (options: object = {}): any => {
        const database = new Database(file, options);
        databases.push(database);
        return database;
    };

    const migrate = (database: any): void => {
        const logger = {
            info: (): void => undefined,
            warn: (message: string): void => void warnings.push(message),
            error: (e: Error, message: string): void => void errors.push(`${message}: ${e.message}`),
        } as unknown as Logger;
        new DatabaseMigrator({ create: (): any => database } as DatabaseFactory, logger).migrate();
    };

    const version = (database: any): number => database.pragma('user_version', { simple: true });

    /** Runs our migrations from-to, without the rest of the migrator. */
    const apply = (database: any, from: number, to: number): void => {
        for (let i = from; i <= to; i++) {
            const migration: Migration = new (require(`../migrations/migration${i}`)[`Migration${i}`])();
            migration.up();
            migration.statements.forEach((x) => database.exec(x));
        }

        database.pragma(`user_version = ${to}`);
    };

    const addUserData = (database: any): void => {
        database.exec(`
            INSERT INTO Folder (Path, SafePath, ShowInCollection) VALUES ('/music', '/music', 1);
            INSERT INTO TrackStatistic (Path, SafePath, Rating, Love, PlayCount) VALUES ('/music/1.flac', '/music/1.flac', 10, 1, 99);
            INSERT INTO AlbumArtwork (AlbumKey, ArtworkID) VALUES ('key', 'album-1');
            INSERT INTO QueuedTrack (Path, SafePath, IsPlaying, ProgressSeconds, OrderID) VALUES ('/music/1.flac', '/music/1.flac', 1, 33, 0);`);
        const insert = database.prepare(
            `INSERT INTO Track (Path, SafePath, TrackTitle, Artists, AlbumTitle, AlbumKey, Rating, Love, PlayCount, SkipCount, DateAdded, IndexingSuccess, NeedsIndexing)
             VALUES (?, ?, ?, ?, 'Album', 'key', ?, ?, ?, 2, 638000000000000000, 1, 0);`,
        );
        const titles: string[] = ["O'Brien", "'); DROP TABLE Track; --", '🦎', 'a\u0000b', ''];
        titles.forEach((title, i) => {
            const song: string = `/music/${i}.flac`;
            const info = insert.run(song, song, title, `;${title};`, i * 2, (i % 3) - 1, i * 10);
            database.prepare('INSERT INTO FolderTrack (FolderID, TrackID) VALUES (1, ?);').run(info.lastInsertRowid);
        });
    };

    const createOfficial30 = (): any => {
        const database = open();
        apply(database, 1, 14);
        addUserData(database);
        return database;
    };

    const createOfficial31 = (): any => {
        const database = createOfficial30();
        database.exec(officialMigration15);
        database.prepare("INSERT INTO ExcludedFolder (FolderID, Path) VALUES (1, '/music/no');").run();
        database.pragma('user_version = 15');
        return database;
    };

    /** An official 3.1.0 database after our 3.4.0, which ran 16 to 18. */
    const createDamagedBy340 = (): any => {
        const database = createOfficial31();
        apply(database, 16, 18);
        database.prepare("INSERT INTO Liked (Kind, Key, Value, LikedAtMs) VALUES ('album', 'key', 1, 5);").run();
        database.prepare("INSERT INTO ListeningSession (TrackPath, ListenedMs) VALUES ('/music/1.flac', 60000);").run();
        return database;
    };

    const tableNames = (database: any): string[] =>
        database
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name;")
            .all()
            .map((x: any) => x.name);

    /** Every row of every table. */
    const readRows = (database: any): { [table: string]: any[] } =>
        Object.fromEntries(tableNames(database).map((x) => [x, database.prepare(`SELECT rowid AS _rowid, * FROM "${x}";`).all()]));

    const expectRowsIntact = (database: any, before: { [table: string]: any[] }): void => {
        const after = readRows(database);

        for (const table of Object.keys(before)) {
            expect(after[table].length).toBe(before[table].length);
            before[table].forEach((row, i) => expect(after[table][i]).toMatchObject(row));
        }
    };

    /** Tables with their columns, and indexes; without the order, because a repair adds columns later. */
    const readSchema = (database: any): { [name: string]: string[] } => {
        const schema: { [name: string]: string[] } = {};

        for (const table of tableNames(database)) {
            schema[table] = database
                .prepare('SELECT name, type, "notnull" AS n, dflt_value AS d, pk FROM pragma_table_info(?);')
                .all(table)
                .map((x: any) => [x.name, x.type, x.n, x.d, x.pk].join(' '))
                .sort();
        }

        schema.indexes = database
            .prepare("SELECT tbl_name || '.' || name AS name FROM sqlite_master WHERE type = 'index' ORDER BY 1;")
            .all()
            .map((x: any) => x.name);

        return schema;
    };

    const createNew = (): any => {
        const database = new Database(':memory:');
        databases.push(database);
        migrate(database);
        return database;
    };

    const expectWorks = (database: any): void => {
        expect(database.pragma('integrity_check', { simple: true })).toBe('ok');
        const factory: DatabaseFactory = { create: (): any => database } as DatabaseFactory;
        expect(new TrackRepository(factory).getVisibleTracks()).toHaveLength(5);
        expect(() => new LikedRepository(factory).getAll('album')).not.toThrow();
        const folders: FolderRepository = new FolderRepository(factory);
        const numberOfExcludedFolders: number = folders.getExcludedFolders()!.length;
        folders.addExcludedFolder(new ExcludedFolder(1, "/music/it's 'excluded'"));
        folders.addExcludedFolder(new ExcludedFolder(1, "/music/it's 'excluded'"));
        expect(folders.getExcludedFolders()).toHaveLength(numberOfExcludedFolders + 1);
        expect(() => new ListeningSessionRepository(factory).deleteAllSessions()).not.toThrow();
    };

    beforeEach(() => {
        directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dopamine-schema-'));
        file = path.join(directory, 'Dopamine.db');
        databases = [];
        errors = [];
        warnings = [];
    });

    afterEach(() => {
        databases.forEach((x) => x.close());
        fs.readdirSync(directory).forEach((x) => fs.unlinkSync(path.join(directory, x)));
        fs.rmdirSync(directory);
    });

    it('creates a new database without needing a repair', () => {
        const database = open();

        migrate(database);

        expect(version(database)).toBe(19);
        expect(errors).toEqual([]);
        expect(warnings).toEqual([]);
        addUserData(database);
        expectWorks(database);
    });

    it('adds the excluded folders to our own database at 18 (3.4.1), and nothing else', () => {
        const database = open();
        apply(database, 1, 18);
        addUserData(database);
        database.exec(`
            UPDATE Track SET Path = '/music/album.flac|3', AudioPath = '/music/album.flac', CuePath = '/music/album.cue', CueStartMs = 5, CueEndMs = 9 WHERE TrackID = 1;
            INSERT INTO Liked (Kind, Key, Value, LikedAtMs) VALUES ('artist', 'x', -1, 5);
            INSERT INTO ListeningSession (TrackPath, ListenedMs, EndReason) VALUES ('/music/album.flac|3', 60000, 2);
            INSERT INTO ListeningSegment (ListeningSessionID, FromMs, ToMs) VALUES (1, 0, 60000);`);
        const before = readRows(database);

        migrate(database);

        expect(version(database)).toBe(19);
        expect(errors).toEqual([]);
        expect(warnings).toEqual([]);
        expect(readSchema(database)).toEqual(readSchema(createNew()));
        expect(readRows(database)).toEqual({ ...before, ExcludedFolder: [] });
        expectWorks(database);
    });

    it('does not write to our own database at 19', () => {
        const database = open();
        apply(database, 1, 19);
        addUserData(database);
        const before = database.serialize();

        migrate(database);

        expect(database.serialize().equals(before)).toBe(true);
        expect(errors).toEqual([]);
        expect(warnings).toEqual([]);
    });

    it('upgrades official 3.0.x, at 14', () => {
        const database = createOfficial30();
        const before = readRows(database);

        migrate(database);

        expect(version(database)).toBe(19);
        expect(warnings).toEqual([]);
        expect(readSchema(database)).toEqual(readSchema(createNew()));
        expectRowsIntact(database, before);
        expectWorks(database);
    });

    it.each([
        ['official 3.1.0, at 15', createOfficial31],
        ['official 3.1.0 that our 3.4.0 took to 18', createDamagedBy340],
    ])('repairs %s, and keeps the folders that were excluded there', (_, create) => {
        const database = create();
        const before = readRows(database);

        migrate(database);

        expect(version(database)).toBe(19);
        expect(errors).toEqual([]);
        expect(warnings).toHaveLength(1);
        expect(readSchema(database)).toEqual(readSchema(createNew()));
        expect(before.ExcludedFolder).toHaveLength(1);
        expectRowsIntact(database, before);
        expectWorks(database);
    });

    it('changes nothing the second time', () => {
        const database = createDamagedBy340();
        migrate(database);
        const before = database.serialize();

        migrate(database);

        expect(database.serialize().equals(before)).toBe(true);
        expect(warnings).toHaveLength(1);
    });

    it('repairs a database of a newer, unknown version and leaves that version and its tables alone', () => {
        const database = createDamagedBy340();
        database.exec('CREATE TABLE Future (Id INTEGER PRIMARY KEY, Name TEXT); ALTER TABLE Track ADD COLUMN Future TEXT;');
        database.exec("INSERT INTO Future (Name) VALUES ('x'); UPDATE Track SET Future = 'y';");
        database.pragma('user_version = 99');
        const before = readRows(database);

        migrate(database);

        expect(version(database)).toBe(99);
        expect(errors).toEqual([]);
        expectRowsIntact(database, before);
        expectWorks(database);
    });

    it('adds only the excluded folders when a later version has everything else', () => {
        const database = open();
        apply(database, 1, 18);
        addUserData(database);
        database.pragma('user_version = 40');
        const before = readRows(database);

        migrate(database);

        expect(version(database)).toBe(40);
        expect(errors).toEqual([]);
        expect(warnings).toEqual(['Database (v40) misses: ExcludedFolder. Adding.']);
        expect(readRows(database)).toEqual({ ...before, ExcludedFolder: [] });
        expectWorks(database);
    });

    it('adds every table, column and index of our migrations', () => {
        const database = createOfficial30();
        database.pragma('user_version = 19');

        migrate(database);

        expect(errors).toEqual([]);
        expect(readSchema(database)).toEqual(readSchema(createNew()));
    });

    it('adds only the column that is missing, whatever the case of the others', () => {
        const database = createDamagedBy340();
        database.exec("ALTER TABLE Track ADD COLUMN audiopath TEXT; UPDATE Track SET audiopath = '/music/album.flac';");
        const before = readRows(database);

        migrate(database);

        expect(errors).toEqual([]);
        expectRowsIntact(database, before);
        expectWorks(database);
    });

    it('undoes everything when it fails halfway, and succeeds at a later start', () => {
        const database = createDamagedBy340();
        apply(database, 19, 19);
        // The columns can be added, but then the index can't: SQLite does not allow the name of a table.
        database.exec('CREATE TABLE TrackAudioPathIndex (Id INTEGER);');
        const schemaBefore = readSchema(database);
        const before = readRows(database);

        expect(() => migrate(database)).not.toThrow();

        expect(errors).toEqual(['Could not repair the database: there is already a table named TrackAudioPathIndex']);
        expect(database.inTransaction).toBe(false);
        expect(version(database)).toBe(19);
        expect(readSchema(database)).toEqual(schemaBefore);
        expectRowsIntact(database, before);

        database.exec('DROP TABLE TrackAudioPathIndex;');
        migrate(database);

        expect(errors).toHaveLength(1);
        expectWorks(database);
    });

    it('does not stop the startup when another program locks the database', () => {
        const damaged = createDamagedBy340();
        const before = readRows(damaged);
        const other = open();
        other.exec('BEGIN IMMEDIATE;');
        const database = open({ timeout: 20 });

        expect(() => migrate(database)).not.toThrow();

        expect(errors).toEqual([
            'Could not perform migration: Migration19: database is locked',
            'Could not repair the database: database is locked',
        ]);
        expect(version(database)).toBe(18);
        other.exec('ROLLBACK;');
        migrate(database);
        expect(errors).toHaveLength(2);
        expect(version(database)).toBe(19);
        expectRowsIntact(database, before);
        expectWorks(database);
    });

    it('does not stop the startup when there is no Track table', () => {
        const database = open();
        database.pragma('user_version = 19');

        expect(() => migrate(database)).not.toThrow();

        expect(errors).toEqual(['Could not repair the database: no such table: Track']);
        expect(tableNames(database)).toEqual([]);
    });

    describe('a migration that fails', () => {
        it('is not skipped by the next ones, and succeeds at a later start', () => {
            const database = createOfficial30();
            database.exec('CREATE TABLE TrackAudioPathIndex (Id INTEGER);');
            const schemaBefore = readSchema(database);
            const before = readRows(database);

            migrate(database);

            // The repair must not add the columns either: migration 15 would fail on them for good.
            expect(version(database)).toBe(14);
            expect(readSchema(database)).toEqual(schemaBefore);
            expect(errors).toEqual(['Could not perform migration: Migration15: there is already a table named TrackAudioPathIndex']);

            database.exec('DROP TABLE TrackAudioPathIndex;');
            delete before.TrackAudioPathIndex;
            migrate(database);

            expect(version(database)).toBe(19);
            expect(errors).toHaveLength(1);
            expect(readSchema(database)).toEqual(readSchema(createNew()));
            expectRowsIntact(database, before);
            expectWorks(database);
        });

        it('also when it is the excluded folders, the last one', () => {
            const database = open();
            apply(database, 1, 18);
            addUserData(database);
            const before = readRows(database);
            const failing = {
                get inTransaction(): boolean {
                    return database.inTransaction;
                },
                prepare: (sql: string): any => {
                    if (sql === 'PRAGMA user_version = 19;') {
                        throw new Error('disk I/O error');
                    }

                    return database.prepare(sql);
                },
            };

            expect(() => migrate(failing)).not.toThrow();

            expect(errors).toEqual(['Could not perform migration: Migration19: disk I/O error']);
            expect(version(database)).toBe(18);
            expect(database.inTransaction).toBe(false);
            expect(readRows(database)).toEqual(before);

            migrate(database);

            expect(version(database)).toBe(19);
            expect(errors).toHaveLength(1);
            expect(readRows(database)).toEqual({ ...before, ExcludedFolder: [] });
            expectWorks(database);
        });

        it('does not stop the startup when SQLite has already rolled back', () => {
            const database = createOfficial30();
            // What SQLite does by itself on, for example, a full disk
            const failing = {
                get inTransaction(): boolean {
                    return database.inTransaction;
                },
                prepare: (sql: string): any => {
                    if (sql.startsWith('ALTER TABLE Track ADD COLUMN CuePath')) {
                        database.exec('ROLLBACK;');
                        throw new Error('database or disk is full');
                    }

                    return database.prepare(sql);
                },
            };

            expect(() => migrate(failing)).not.toThrow();

            expect(version(database)).toBe(14);
            expect(errors).toEqual(['Could not perform migration: Migration15: database or disk is full']);
        });
    });
});
