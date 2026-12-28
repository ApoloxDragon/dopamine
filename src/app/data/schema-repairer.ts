/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { Logger } from '../common/logger';
import { Migration } from './migration';
import { Migration15 } from './migrations/migration15';
import { Migration16 } from './migrations/migration16';
import { Migration17 } from './migrations/migration17';
import { Migration18 } from './migrations/migration18';
import { Migration19 } from './migrations/migration19';

/** Something a migration adds, and the statement that adds it. */
interface SchemaPart {
    type: 'column' | 'table' | 'index';
    name: string;
    /** Only for a column. */
    table: string;
    statement: string;
}

/**
 * Adds what our own migrations should have added, but what the database does not have.
 *
 * Official Dopamine uses the same database file and the same migration numbers for other things: its migration 15 (3.1.0)
 * adds excluded folders (our 19), ours adds the CUE columns. A database that comes from there has version 15 (or later 18)
 * without our columns, and then no song can be read. The version says nothing about that, so this looks at the actual tables.
 *
 * - Only adds. Never drops, renames or rewrites anything, and leaves what it does not know alone.
 * - Only looks at migrations that the version says are done. The others are up to DatabaseMigrator: adding their columns
 *   here would make them fail for good ("duplicate column name").
 *
 * When merging official Dopamine: each of its migrations gets our next free number (its 15 becomes our 19) and is added
 * to this list too, because somebody who comes back from a newer official version can have a higher version without it.
 * A migration in this list may only consist of the statements that `parse` knows.
 */
export class SchemaRepairer {
    private readonly migrations: Migration[] = [
        new Migration15(),
        new Migration16(),
        new Migration17(),
        new Migration18(),
        new Migration19(),
    ];

    public constructor(private logger: Logger) {}

    /** Never throws: when it fails, everything is as it was before and the next start tries again. */
    public repair(database: any): void {
        try {
            const version: number = database.prepare('PRAGMA user_version').get().user_version;
            const parts: SchemaPart[] = this.getExpectedParts(version);

            // Without a lock on the database, as nothing is missing at nearly every start.
            const missing: SchemaPart[] = parts.filter((part) => !this.exists(database, part));

            if (missing.length === 0) {
                return;
            }

            this.logger.warn(
                `Database (v${version}) misses: ${missing.map((x) => x.name).join(', ')}. Adding.`,
                'SchemaRepairer',
                'repair',
            );

            database.prepare('BEGIN IMMEDIATE;').run();

            for (const part of parts) {
                if (!this.exists(database, part)) {
                    database.prepare(part.statement).run();
                }
            }

            database.prepare('COMMIT;').run();

            this.logger.info('Database repair success', 'SchemaRepairer', 'repair');
        } catch (e: unknown) {
            this.logger.error(e, 'Could not repair the database', 'SchemaRepairer', 'repair');
            this.rollBack(database);
        }
    }

    private rollBack(database: any): void {
        try {
            // SQLite already rolls back by itself after some errors (a full disk), or there was no transaction yet (a locked database).
            if (database.inTransaction === true) {
                database.prepare('ROLLBACK;').run();
            }
        } catch (e: unknown) {
            this.logger.error(e, 'Could not roll back', 'SchemaRepairer', 'rollBack');
        }
    }

    private getExpectedParts(version: number): SchemaPart[] {
        const parts: SchemaPart[] = [];

        for (const migration of this.migrations.filter((x) => x.id <= version)) {
            migration.statements = [];
            migration.up();
            parts.push(...migration.statements.map((x) => this.parse(x)));
        }

        return parts;
    }

    private parse(statement: string): SchemaPart {
        const column: RegExpExecArray | null = /^ALTER TABLE (\w+) ADD COLUMN (\w+) /.exec(statement);

        if (column != null) {
            return { type: 'column', table: column[1], name: column[2], statement };
        }

        const other: RegExpExecArray | null = /^CREATE (TABLE|INDEX) (?:IF NOT EXISTS )?(\w+) /.exec(statement);

        if (other != null) {
            return { type: other[1] === 'TABLE' ? 'table' : 'index', table: '', name: other[2], statement };
        }

        throw new Error(`Not a statement that can be repaired: ${statement}`);
    }

    private exists(database: any, part: SchemaPart): boolean {
        // Names are not case sensitive in SQLite
        const found: unknown =
            part.type === 'column'
                ? database.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ? COLLATE NOCASE').get(part.table, part.name)
                : database.prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ? COLLATE NOCASE').get(part.type, part.name);

        return found != undefined;
    }
}
