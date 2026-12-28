import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DateTime } from '../date-time';
import { FileAccess } from './file-access';

// A plain copy, so that a test can replace a function
jest.mock('fs-extra', () => ({ ...jest.requireActual('fs-extra') }));

describe('FileAccess', () => {
    let folder: string;
    let fileAccess: FileAccess;

    beforeEach(() => {
        folder = fs.mkdtempSync(path.join(os.tmpdir(), 'dopamine-file-access-'));
        fileAccess = new FileAccess(new DateTime());
    });

    afterEach(() => {
        fs.rmSync(folder, { recursive: true, force: true });
    });

    describe('isPathTaken', () => {
        const isTaken = (newName: string, currentName?: string): boolean =>
            fileAccess.isPathTaken(path.join(folder, newName), currentName == undefined ? undefined : path.join(folder, currentName));

        it('should see other files, whatever their case or Unicode form', () => {
            fs.writeFileSync(path.join(folder, 'Caf\u00e9.m3u'), '');
            fs.mkdirSync(path.join(folder, 'Folder'));

            expect(isTaken('Caf\u00e9.m3u')).toBe(true);
            expect(isTaken('Cafe\u0301.m3u')).toBe(true);
            expect(isTaken('CAF\u00c9.M3U', 'Rock.m3u')).toBe(true);
            expect(isTaken('folder')).toBe(true);
            expect(isTaken('Cafe.m3u')).toBe(false);
        });

        it('should let a file keep its name or change the case of it', () => {
            fs.writeFileSync(path.join(folder, 'Rock.m3u'), '');

            expect(isTaken('Rock.m3u', 'Rock.m3u')).toBe(false);
            expect(isTaken('ROCK.m3u', 'Rock.m3u')).toBe(false);
        });

        it('should let a file change its case on a disk that sees both names as one file', () => {
            fs.writeFileSync(path.join(folder, 'Rock.m3u'), '');
            const existsSpy = jest.spyOn(jest.requireMock('fs-extra'), 'existsSync').mockReturnValue(true);

            try {
                expect(isTaken('ROCK.m3u', 'Rock.m3u')).toBe(false);
                // Names that only the disk sees as equal
                expect(isTaken('Jazz.m3u', 'Rock.m3u')).toBe(true);
            } finally {
                existsSpy.mockRestore();
            }
        });

        it('should not mistake a file with the same name in another folder for the file itself', () => {
            fs.writeFileSync(path.join(folder, 'Rock.m3u'), '');

            expect(fileAccess.isPathTaken(path.join(folder, 'Rock.m3u'), path.join(folder, 'Other', 'Rock.m3u'))).toBe(true);
        });

        it('should answer no when the folder does not exist', () => {
            expect(isTaken(path.join('Missing', 'Rock.m3u'))).toBe(false);
        });

        (process.platform === 'linux' ? it : it.skip)('should see two files that differ only in case, and broken links', () => {
            fs.symlinkSync(path.join(folder, 'missing'), path.join(folder, 'Link.m3u'));
            expect(isTaken('Link.m3u')).toBe(true);

            fs.writeFileSync(path.join(folder, 'Rock.m3u'), '');
            fs.writeFileSync(path.join(folder, 'rock.m3u'), '');
            expect(isTaken('Rock.m3u', 'rock.m3u')).toBe(true);
        });
    });

    describe('appendTextToFileAsync', () => {
        it.each([
            [undefined, ''],
            ['', ''],
            ['a\n', 'a\n'],
            ['a\r\n', 'a\r\n'],
            ['a\r', 'a\r'],
            ['a', `a${os.EOL}`],
        ])('should add a line of its own after %j', async (before, expected) => {
            const filePath: string = path.join(folder, 'p.m3u');

            if (before != undefined) {
                fs.writeFileSync(filePath, before);
            }

            await fileAccess.appendTextToFileAsync(filePath, 'new');

            expect(fs.readFileSync(filePath, 'utf8')).toBe(`${expected}new${os.EOL}`);
        });
    });

    describe('replaceMultiLineTextInFileAsync', () => {
        it('should replace the contents and leave no other files', async () => {
            // The longest name most disks allow
            const filePath: string = path.join(folder, `${'x'.repeat(251)}.m3u`);
            fs.writeFileSync(filePath, 'old');

            await fileAccess.replaceMultiLineTextInFileAsync(filePath, ['one', 'two']);

            expect(fs.readFileSync(filePath, 'utf8')).toBe(`one${os.EOL}two${os.EOL}`);
            expect(fs.readdirSync(folder)).toHaveLength(1);
        });

        // Windows does not replace a file that is open.
        (process.platform === 'win32' ? it.skip : it)(
            'should leave the old contents alone until the new contents are complete',
            async () => {
                const filePath: string = path.join(folder, 'Rock.m3u');
                fs.writeFileSync(filePath, 'old');
                const oldFile: number = fs.openSync(filePath, 'r');

                await fileAccess.replaceMultiLineTextInFileAsync(filePath, ['new']);

                // Whoever has the old file open still sees all of it: it was replaced, not overwritten.
                expect(fs.readFileSync(oldFile, 'utf8')).toBe('old');
                fs.closeSync(oldFile);
            },
        );

        it('should leave nothing behind when it fails', async () => {
            const target: string = path.join(folder, 'Rock.m3u');
            fs.mkdirSync(path.join(target, 'Subfolder'), { recursive: true });

            await expect(fileAccess.replaceMultiLineTextInFileAsync(target, ['new'])).rejects.toThrow();

            expect(fs.readdirSync(folder)).toEqual(['Rock.m3u']);
            expect(fs.readdirSync(target)).toEqual(['Subfolder']);
        });
    });
});
