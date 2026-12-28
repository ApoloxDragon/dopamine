import { Migration } from '../migration';

/**
 * Folders inside a music folder that must not be in the collection. This is migration 15 of official Dopamine 3.1.0: that
 * number is taken here (CUE sheets), so it got the next free one. A database that comes from official 3.1.0 already has the
 * table, with the user's folders in it: it is kept as it is.
 */
export class Migration19 extends Migration {
    public id: number = 19;
    public name: string = 'Migration19';

    public up(): void {
        this.sql(
            'CREATE TABLE IF NOT EXISTS ExcludedFolder (ExcludedFolderID INTEGER PRIMARY KEY, FolderID INTEGER NOT NULL, Path TEXT NOT NULL UNIQUE);',
        );
    }
}
