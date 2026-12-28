import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DateTime } from '../date-time';
import { FileAccess } from './file-access';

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
