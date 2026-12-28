const path = require('path');

class FolderExclusions {
    constructor(excludedPaths = [], ignoreCase = process.platform === 'win32') {
        this.ignoreCase = ignoreCase;
        this.excludedPaths = new Set(excludedPaths.filter(FolderExclusions.#isWholePath).map((x) => this.#normalize(x)));
    }

    /**
     * Songs in an excluded folder are removed from the collection, so only a complete path counts. An empty or relative one would
     * mean the folder the application was started from, and '/music/..' everything next to the music.
     */
    static #isWholePath(excludedPath) {
        return typeof excludedPath === 'string' && path.isAbsolute(excludedPath) && !excludedPath.split(/[\\/]/).includes('..');
    }

    get isEmpty() {
        return this.excludedPaths.size === 0;
    }

    isExcludedDirectory(directoryPath) {
        return !this.isEmpty && this.excludedPaths.has(this.#normalize(directoryPath));
    }

    isInExcludedDirectory(filePath) {
        if (this.isEmpty) {
            return false;
        }

        let current = this.#normalize(filePath);
        let parent = path.dirname(current);

        while (parent !== current) {
            if (this.excludedPaths.has(parent)) {
                return true;
            }

            current = parent;
            parent = path.dirname(current);
        }

        return false;
    }

    #normalize(pathToNormalize) {
        const resolved = path.resolve(pathToNormalize);

        return this.ignoreCase ? resolved.toLowerCase() : resolved;
    }
}

exports.FolderExclusions = FolderExclusions;
