export class PlaylistEntry {
    public constructor(
        private _referencePath: string,
        private _decodedPath: string,
        private _originalBytes?: Buffer,
    ) {}

    public get referencePath(): string {
        return this._referencePath;
    }

    /** What to write when the playlist is saved: the line as it was, also when we can only guess its encoding. */
    public get line(): string | Buffer {
        return this._originalBytes ?? this._referencePath;
    }

    public get decodedPath(): string {
        return this._decodedPath;
    }
}
