import { FileAccessBase } from '../../common/io/file-access.base';

export const FILE_ANSWER_LIMIT_MS: number = 3000;

/**
 * Whether a file is there. A network share whose server sleeps can keep that question waiting for a minute, so it is asked in
 * the background and with a time limit. 'no answer' means nothing is known: the file may well exist.
 */
export function askForFileAsync(
    fileAccess: FileAccessBase,
    path: string,
    limitMs: number = FILE_ANSWER_LIMIT_MS,
): Promise<'there' | 'missing' | 'no answer'> {
    return new Promise((resolve) => {
        const timer = setTimeout(() => resolve('no answer'), limitMs);
        const answer = (state: 'there' | 'missing'): void => {
            clearTimeout(timer);
            resolve(state);
        };

        fileAccess.pathExistsAsync(path).then(
            (exists: boolean) => answer(exists ? 'there' : 'missing'),
            () => answer('missing'),
        );
    });
}
