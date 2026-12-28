import { Injectable } from '@angular/core';
import { randomBytes } from 'crypto';
import * as events from 'events';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import * as readline from 'readline';
import { DateTime } from '../date-time';
import { FileAccessBase } from './file-access.base';

@Injectable()
export class FileAccess implements FileAccessBase {
    private readonly _pathSeparator: string = '';

    public constructor(private dateTime: DateTime) {
        this._pathSeparator = path.sep;
    }

    public combinePath(pathPieces: string[]): string {
        if (pathPieces == undefined || pathPieces.length === 0) {
            return '';
        }

        if (pathPieces.length === 1) {
            return pathPieces[0];
        }

        return pathPieces.join(this._pathSeparator);
    }

    public joinPath(pathPieces: string[]): string {
        return path.join(...pathPieces);
    }

    public async getFilesInDirectoryAsync(directoryPath: string, continueOnError?: boolean, errors?: Error[]): Promise<string[]> {
        const possibleFileNames: string[] = await fs.readdir(directoryPath);
        const confirmedFilePaths: string[] = [];

        for (const possibleFileName of possibleFileNames) {
            const possibleFilePath: string = this.combinePath([directoryPath, possibleFileName]);

            try {
                if (fs.lstatSync(possibleFilePath).isFile()) {
                    confirmedFilePaths.push(possibleFilePath);
                }
            } catch (e: unknown) {
                if (continueOnError == undefined || !continueOnError) {
                    throw e;
                }

                if (errors != undefined) {
                    if (e instanceof Error) {
                        errors.push(e);
                    }
                }
            }
        }

        return confirmedFilePaths;
    }

    public getFilesInDirectory(directoryPath: string, continueOnError?: boolean, errors?: Error[]): string[] {
        const possibleFileNames: string[] = fs.readdirSync(directoryPath);
        const confirmedFilePaths: string[] = [];

        for (const possibleFileName of possibleFileNames) {
            const possibleFilePath: string = this.combinePath([directoryPath, possibleFileName]);

            try {
                if (fs.lstatSync(possibleFilePath).isFile()) {
                    confirmedFilePaths.push(possibleFilePath);
                }
            } catch (e: unknown) {
                if (continueOnError == undefined || !continueOnError) {
                    throw e;
                }

                if (errors != undefined) {
                    if (e instanceof Error) {
                        errors.push(e);
                    }
                }
            }
        }

        return confirmedFilePaths;
    }

    public async getDirectoriesInDirectoryAsync(directoryPath: string, continueOnError?: boolean, errors?: Error[]): Promise<string[]> {
        const possibleDirectoryNames: string[] = await fs.readdir(directoryPath);
        const confirmedDirectoryPaths: string[] = [];

        for (const possibleDirectoryName of possibleDirectoryNames) {
            const possibleDirectoryPath: string = this.combinePath([directoryPath, possibleDirectoryName]);

            try {
                if (fs.lstatSync(possibleDirectoryPath).isDirectory()) {
                    confirmedDirectoryPaths.push(possibleDirectoryPath);
                }
            } catch (e: unknown) {
                if (continueOnError == undefined || !continueOnError) {
                    throw e;
                }

                if (errors != undefined) {
                    if (e instanceof Error) {
                        errors.push(e);
                    }
                }
            }
        }

        return confirmedDirectoryPaths;
    }

    public getFileExtension(fileNameOrPath: string): string {
        return path.extname(fileNameOrPath);
    }

    public getFileName(fileNameOrPath: string): string {
        return path.basename(fileNameOrPath);
    }

    public getFileNameWithoutExtension(fileNameOrPath: string): string {
        const extension: string = path.extname(fileNameOrPath);
        return path.basename(fileNameOrPath, extension);
    }

    public getPathWithoutExtension(filePath: string): string {
        const parentDirectoryPath: string = this.getDirectoryPath(filePath);
        const fileNameWithoutExtension: string = this.getFileNameWithoutExtension(filePath);
        return this.combinePath([parentDirectoryPath, `${fileNameWithoutExtension}`]);
    }

    public getDateModifiedInTicks(fileOrDirectory: string): number {
        const stat = fs.statSync(fileOrDirectory);
        const dateModified: Date = stat.mtime;

        return this.dateTime.convertDateToTicks(dateModified);
    }

    public getDateCreatedInTicks(fileOrDirectory: string): number {
        const stat = fs.statSync(fileOrDirectory);
        const dateCreated: Date = stat.birthtime;

        return this.dateTime.convertDateToTicks(dateCreated);
    }

    public pathExists(pathToCheck: string): boolean {
        return fs.existsSync(pathToCheck);
    }

    /**
     * Whether a file or folder other than currentPath has this path already, so that renaming to it would overwrite something.
     * Names that differ only in case or in Unicode form count as the same, because they are one file on Windows and Mac.
     */
    public isPathTaken(newPath: string, currentPath?: string): boolean {
        const directoryPath: string = path.dirname(newPath);

        if (!fs.existsSync(directoryPath)) {
            return false;
        }

        const comparable = (name: string): string => name.normalize('NFC').toLowerCase();
        const newName: string = comparable(path.basename(newPath));
        const currentName: string | undefined =
            currentPath != undefined && path.dirname(currentPath) === directoryPath ? path.basename(currentPath) : undefined;

        if (fs.readdirSync(directoryPath).some((x) => x !== currentName && comparable(x) === newName)) {
            return true;
        }

        // The disk can see more names as equal than we do.
        return (currentName == undefined || comparable(currentName) !== newName) && fs.existsSync(newPath);
    }

    public async pathExistsAsync(pathToCheck: string): Promise<boolean> {
        return await fs.pathExists(pathToCheck);
    }

    public getFileSizeInBytes(filePath: string): number {
        const stats = fs.statSync(filePath);
        return stats.size;
    }

    public createFullDirectoryPathIfDoesNotExist(directoryPath: string): void {
        if (!fs.existsSync(directoryPath)) {
            fs.mkdirSync(directoryPath, { recursive: true });
        }
    }

    public async createFullDirectoryPathIfDoesNotExistAsync(directoryPath: string): Promise<void> {
        await fs.ensureDir(directoryPath);
    }

    public createFile(filePath: string): void {
        fs.createFileSync(filePath);
    }

    public getDirectoryPath(directoryOrFilePath: string): string {
        return path.dirname(directoryOrFilePath);
    }

    public async deleteFileIfExistsAsync(filePath: string): Promise<void> {
        if (fs.existsSync(filePath)) {
            await fs.unlink(filePath);
        }
    }

    public async deleteDirectoryIfEmptyAsync(directoryPath: string): Promise<boolean> {
        if ((await fs.readdir(directoryPath)).length > 0) {
            return false;
        }

        await fs.rmdir(directoryPath);

        return true;
    }

    public renameFileOrDirectory(oldPath: string, newPath: string): void {
        fs.renameSync(oldPath, newPath);
    }

    public getDirectoryOrFileName(directoryOrFilePath: string): string {
        return path.basename(directoryOrFilePath);
    }

    public getFileContentAsString(filePath: string): string {
        return fs.readFileSync(filePath, 'utf-8');
    }

    public async getFileContentAsBufferAsync(filePath: string): Promise<Buffer> {
        return await fs.readFile(filePath);
    }

    public async getFileContentAsJsonAsync<T>(filePath: string): Promise<T> {
        return await fs.readJson(filePath);
    }

    public writeToFile(filePath: string, textToWrite: string): void {
        fs.writeFileSync(filePath, textToWrite);
    }

    public async writeBufferToFileAsync(filePath: string, buffer: Buffer): Promise<void> {
        await fs.writeFile(filePath, buffer);
    }

    public async writeJsonToFileAsync(filePath: string, value: unknown): Promise<void> {
        await fs.writeJson(filePath, value);
    }

    public copyFile(oldPath: string, newPath: string): void {
        return fs.copyFileSync(oldPath, newPath);
    }

    public changeFileName(filePath: string, newFileName: string): string {
        const parentDirectoryPath: string = this.getDirectoryPath(filePath);
        const fileExtension: string = this.getFileExtension(filePath);
        return this.combinePath([parentDirectoryPath, `${newFileName}${fileExtension}`]);
    }

    public changeFolderName(folderPath: string, newFolderName: string): string {
        const parentDirectoryPath: string = this.getDirectoryPath(folderPath);
        return this.combinePath([parentDirectoryPath, newFolderName]);
    }

    public isAbsolutePath(directoryOrFilePath: string): boolean {
        return path.isAbsolute(directoryOrFilePath);
    }

    public generateFullPath(baseDirectoryPath: string, directoryOrFilePath: string): string {
        return path.resolve(baseDirectoryPath, directoryOrFilePath);
    }

    public getRelativePath(fromPath: string, toPath: string): string {
        return path.relative(path.resolve(fromPath), path.resolve(toPath));
    }

    public async readLinesAsync(filePath: string): Promise<string[]> {
    const lines: string[] = [];
    const input = fs.createReadStream(filePath, { encoding: 'utf8' });
    const readlineInterface = readline.createInterface({ input, crlfDelay: Infinity });

    try {
        for await (const line of readlineInterface) {
            lines.push(line);
        }
    } finally {
        readlineInterface.close();
        input.destroy();
    }

    return lines;
}

    public async appendTextToFileAsync(filePath: string, text: string): Promise<void> {
        // Files of other programs can end without a line break. The text must not be glued to their last line.
        const lineBreak: string = (await this.hasOpenLastLineAsync(filePath)) ? os.EOL : '';
        await fs.outputFile(filePath, `${lineBreak}${text}${os.EOL}`, { flag: 'a' });
    }

    private async hasOpenLastLineAsync(filePath: string): Promise<boolean> {
        if (!(await fs.pathExists(filePath))) {
            return false;
        }

        const file: number = await fs.open(filePath, 'r');

        try {
            const size: number = (await fs.fstat(file)).size;

            if (size === 0) {
                return false;
            }

            const lastByte: Buffer = Buffer.alloc(1);
            await fs.read(file, lastByte, 0, 1, size - 1);

            return !['\n', '\r'].includes(lastByte.toString());
        } finally {
            await fs.close(file);
        }
    }

    public async replaceMultiLineTextInFileAsync(filePath: string, textLines: (string | Buffer)[]): Promise<void> {
        const content: Buffer = Buffer.concat(textLines.flatMap((x) => [Buffer.from(x as string), Buffer.from(os.EOL)]));
        // Written to another file first, so that a full disk or a crash cannot leave half a file behind.
        const temporaryPath: string = path.join(path.dirname(filePath), `dopamine-${randomBytes(8).toString('hex')}.tmp`);

        try {
            await fs.writeFile(temporaryPath, content, { flag: 'wx' });
            await fs.rename(temporaryPath, filePath);
        } catch (e: unknown) {
            await this.deleteFileIfExistsAsync(temporaryPath);
            throw e;
        }
    }

    public async clearFileContentsAsync(filePath: string): Promise<void> {
        await fs.truncate(filePath);
    }
}
