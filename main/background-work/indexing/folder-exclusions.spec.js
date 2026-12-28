const { FolderExclusions } = require('./folder-exclusions');

describe('FolderExclusions', () => {
    it('should not match a sibling that shares a prefix', () => {
        const exclusions = new FolderExclusions(['/music/abc'], false);

        expect(exclusions.isInExcludedDirectory('/music/abc/a.mp3')).toBeTruthy();
        expect(exclusions.isInExcludedDirectory('/music/abc/deep/a.mp3')).toBeTruthy();
        expect(exclusions.isInExcludedDirectory('/music/abcd/a.mp3')).toBeFalsy();
        expect(exclusions.isExcludedDirectory('/music/abcd')).toBeFalsy();
    });

    it('should ignore trailing separators', () => {
        expect(new FolderExclusions(['/music/abc/'], false).isExcludedDirectory('/music/abc')).toBeTruthy();
    });

    it('should respect the case setting', () => {
        expect(new FolderExclusions(['/Music/ABC'], true).isExcludedDirectory('/music/abc')).toBeTruthy();
        expect(new FolderExclusions(['/Music/ABC'], false).isExcludedDirectory('/music/abc')).toBeFalsy();
    });

    it.each(['', '.', 'music', '..', '/music/..', '/music/Rock/../..', null, undefined])(
        'should not exclude anything for %p, which is not a complete path',
        (excludedPath) => {
            const exclusions = new FolderExclusions([excludedPath], false);

            expect(exclusions.isEmpty).toBeTruthy();
            expect(exclusions.isInExcludedDirectory('/music/Rock/a.mp3')).toBeFalsy();
            expect(exclusions.isInExcludedDirectory(`${process.cwd()}/a.mp3`)).toBeFalsy();
        },
    );

    it('should still use folders with dots in their name', () => {
        const exclusions = new FolderExclusions(['/music/...And Justice For All', '/music/a..b'], false);

        expect(exclusions.isInExcludedDirectory('/music/...And Justice For All/One.mp3')).toBeTruthy();
        expect(exclusions.isInExcludedDirectory('/music/a..b/One.mp3')).toBeTruthy();
    });
});
