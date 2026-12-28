const { MimeTypes } = require('./mime-types');
const { StringUtils } = require('../common/utils/string-utils');
const { FileAccess } = require('../common/io/file-access');
const { CueTrackPath } = require('./cue-track-path');

class TrackFiller {
    constructor(
        fileMetadataFactory,
        albumKeyGenerator,
        trackFieldCreator,
        metadataPatcher,
        mimeTypes,
        fileAccess,
        dateTime,
        logger,
        cueSheetReader = undefined,
        albumDetails = undefined,
    ) {
        this.cueSheetReader = cueSheetReader;
        this.albumDetails = albumDetails;
        this.fileMetadataFactory = fileMetadataFactory;
        this.albumKeyGenerator = albumKeyGenerator;
        this.trackFieldCreator = trackFieldCreator;
        this.metadataPatcher = metadataPatcher;
        this.mimeTypes = mimeTypes;
        this.fileAccess = fileAccess;
        this.dateTime = dateTime;
        this.logger = logger;
    }

    async addFileMetadataToTrack(track, fillOnlyEssentialMetadata) {
        try {
            // For CUE tracks, track.path is a virtual path. All file operations use the real album file.
            const audioPath = CueTrackPath.getAudioPath(track);
            const isCueTrack = CueTrackPath.isCueTrack(track);
            const fileMetadata = await this.fileMetadataFactory.create(audioPath, false);

            track.artists = this.trackFieldCreator.createMultiTextField(
                this.metadataPatcher.joinUnsplittableMetadata(fileMetadata.artists),
            );

            const fileRating = this.trackFieldCreator.createNumberField(fileMetadata.rating);
            if (fileRating !== 0 && !isCueTrack) {
                track.rating = fileRating;
            }
            track.fileName = this.fileAccess.getFileName(audioPath);
            track.duration = this.trackFieldCreator.createNumberField(fileMetadata.durationInMilliseconds);
            track.trackTitle = this.trackFieldCreator.createTextField(fileMetadata.title);
            track.trackNumber = this.trackFieldCreator.createNumberField(fileMetadata.trackNumber);
            track.fileSize = this.fileAccess.getFileSizeInBytes(audioPath);
            track.albumKey = this.albumKeyGenerator.generateAlbumKey(
                fileMetadata.album,
                this.metadataPatcher.joinUnsplittableMetadata(fileMetadata.albumArtists),
            );
            track.albumKey2 = this.albumKeyGenerator.generateAlbumKey2(fileMetadata.album);
            track.albumKey3 = this.albumKeyGenerator.generateAlbumKey3(this.fileAccess.getDirectoryPath(audioPath));
            track.replayGainTrackGain = this.trackFieldCreator.createNumberField(fileMetadata.replayGainTrackGain);
            track.replayGainTrackPeak = this.trackFieldCreator.createNumberField(fileMetadata.replayGainTrackPeak);
            track.replayGainAlbumGain = this.trackFieldCreator.createNumberField(fileMetadata.replayGainAlbumGain);
            track.replayGainAlbumPeak = this.trackFieldCreator.createNumberField(fileMetadata.replayGainAlbumPeak);
            track.genres = this.trackFieldCreator.createMultiTextField(this.metadataPatcher.joinUnsplittableMetadata(fileMetadata.genres));
            track.albumTitle = this.trackFieldCreator.createTextField(fileMetadata.album);
            track.albumArtists = this.trackFieldCreator.createMultiTextField(
                this.metadataPatcher.joinUnsplittableMetadata(fileMetadata.albumArtists),
            );
            track.mimeType = this.#getMimeType(audioPath);
            track.bitRate = this.trackFieldCreator.createNumberField(fileMetadata.bitRate);
            track.sampleRate = this.trackFieldCreator.createNumberField(fileMetadata.sampleRate);
            track.trackCount = this.trackFieldCreator.createNumberField(fileMetadata.trackCount);
            track.discNumber = this.trackFieldCreator.createNumberField(fileMetadata.discNumber);
            track.discCount = this.trackFieldCreator.createNumberField(fileMetadata.discCount);
            track.year = this.trackFieldCreator.createNumberField(fileMetadata.year);
            track.hasLyrics = this.#getHasLyrics(fileMetadata.lyrics);
            track.composers = this.trackFieldCreator.createMultiTextField(
                this.metadataPatcher.joinUnsplittableMetadata(fileMetadata.composers),
            );
            track.conductor = this.trackFieldCreator.createTextField(fileMetadata.conductor);
            track.beatsPerMinute = this.trackFieldCreator.createNumberField(fileMetadata.beatsPerMinute);

            // Tag fields are already parsed above, so they are always filled. Only the extra file system
            // calls are skipped when only essential metadata is requested.
            if (!fillOnlyEssentialMetadata) {
                const dateNowTicks = this.dateTime.convertDateToTicks(new Date());

                // Keep the original date when a track is updated. New tracks don't have a date yet.
                track.dateAdded ||= dateNowTicks;
                track.dateFileCreated = this.fileAccess.getDateCreatedInTicks(audioPath);
                track.dateLastSynced = dateNowTicks;
                track.dateFileModified = this.fileAccess.getDateModifiedInTicks(audioPath);
            }

            if (isCueTrack) {
                this.#applyCueSheet(track, fileMetadata, fillOnlyEssentialMetadata);
            }

            this.#applyAlbumDetails(track, audioPath, fillOnlyEssentialMetadata);

            track.needsIndexing = 0;
            track.needsAlbumArtworkIndexing = 1;
            track.indexingSuccess = 1;
            track.indexingFailureReason = '';
        } catch (e) {
            TrackFiller.#rethrowWhenUnreachable(e);

            track.indexingSuccess = 0;
            track.indexingFailureReason = e instanceof Error ? e.message : 'Unknown error';

            this.logger.error(
                e,
                `Error while retrieving tag information for file ${track.path}`,
                'TrackFiller',
                'addFileMetadataToTrackAsync',
            );
        }

        return track;
    }

    /**
     * The file could not be opened (share or drive went away, no permission right now). That says nothing about the song,
     * and a song marked as failed is hidden from the collection until a full refresh, so the caller must leave it as it is.
     */
    static #rethrowWhenUnreachable(error) {
        if (/^E[A-Z0-9]+$/.test(error?.code ?? '')) {
            throw error;
        }
    }

    async addReplayGainMetadataToTrack(track) {
        try {
            const fileMetadata = await this.fileMetadataFactory.create(CueTrackPath.getAudioPath(track), false, false);

            track.replayGainTrackGain = this.trackFieldCreator.createNumberField(fileMetadata.replayGainTrackGain);
            track.replayGainTrackPeak = this.trackFieldCreator.createNumberField(fileMetadata.replayGainTrackPeak);
            track.replayGainAlbumGain = this.trackFieldCreator.createNumberField(fileMetadata.replayGainAlbumGain);
            track.replayGainAlbumPeak = this.trackFieldCreator.createNumberField(fileMetadata.replayGainAlbumPeak);

            track.indexingSuccess = 1;
            track.indexingFailureReason = '';
        } catch (e) {
            TrackFiller.#rethrowWhenUnreachable(e);

            // Only the ReplayGain values are asked for here: the song itself was read before and stays in the collection.
            this.logger.error(
                e,
                `Error while retrieving ReplayGain information for file ${track.path}`,
                'TrackFiller',
                'addReplayGainMetadataToTrack',
            );
        }

        return track;
    }

    /**
     * Overrides the whole-file tags with the values of this track in the .cue sheet. Sheet values win when present;
     * tags of the album file are kept as fallback (e.g. a sheet without REM GENRE keeps the file's genre).
     * Throws when the track is no longer in the sheet, so the track is marked as failed instead of getting wrong data.
     */
    /** dopamine.json in the album folder wins over the tags and the cue sheet (see AlbumDetails). */
    #applyAlbumDetails(track, audioPath, fillOnlyEssentialMetadata) {
        if (this.albumDetails === undefined) {
            return;
        }

        const details = this.albumDetails.forFile(audioPath);

        if (details !== undefined) {
            if (details.albumTitle !== undefined) {
                track.albumTitle = details.albumTitle;
            }

            if (details.albumArtists !== undefined) {
                track.albumArtists = this.trackFieldCreator.createMultiTextField(details.albumArtists);
            }

            if (details.genres !== undefined) {
                track.genres = this.trackFieldCreator.createMultiTextField(details.genres);
            }

            if (details.year !== undefined) {
                track.year = details.year;
            }

            if (details.discNumber !== undefined) {
                track.discNumber = details.discNumber;
            }

            if (details.discCount !== undefined) {
                track.discCount = details.discCount;
            }

            if (details.albumTitle !== undefined || details.albumArtists !== undefined) {
                const albumArtists = details.albumArtists ?? this.#albumArtistsOf(track);
                track.albumKey = this.albumKeyGenerator.generateAlbumKey(track.albumTitle, albumArtists);
                track.albumKey2 = this.albumKeyGenerator.generateAlbumKey2(track.albumTitle);
            }
        }

        if (!fillOnlyEssentialMetadata) {
            // Changing dopamine.json must make its songs out of date (TrackVerifier and IndexablePathFetcher do the same).
            track.dateFileModified = Math.max(track.dateFileModified ?? 0, this.albumDetails.modifiedTicksForFile(audioPath));
        }
    }

    #albumArtistsOf(track) {
        return String(track.albumArtists ?? '')
            .split(';')
            .filter((x) => x.length > 0);
    }

    #applyCueSheet(track, fileMetadata, fillOnlyEssentialMetadata) {
        if (this.cueSheetReader === undefined) {
            throw new Error('Cue sheet support is not available');
        }

        const parsedPath = CueTrackPath.parse(track.path);
        const cueTrack =
            parsedPath === undefined ? undefined : this.cueSheetReader.getTrack(track.cuePath, track.audioPath, parsedPath.trackNumber);

        if (cueTrack === undefined) {
            throw new Error(`Track not found in cue sheet '${track.cuePath}'`);
        }

        const fileDurationMs = this.trackFieldCreator.createNumberField(fileMetadata.durationInMilliseconds);
        // A sheet can place the next track after the end of the file (wrong sheet for this rip): the file ends the track then.
        const endMs =
            fileDurationMs > 0
                ? Math.min(cueTrack.nextStartMs ?? fileDurationMs, fileDurationMs)
                : (cueTrack.nextStartMs ?? fileDurationMs);

        if (endMs <= cueTrack.startMs) {
            throw new Error(`Track ${cueTrack.number} in cue sheet '${track.cuePath}' starts after the end of the audio file`);
        }

        const albumTitle =
            cueTrack.sheet.title.length > 0 ? cueTrack.sheet.title : this.trackFieldCreator.createTextField(fileMetadata.album);
        const albumArtists =
            cueTrack.sheet.performer.length > 0
                ? [cueTrack.sheet.performer]
                : this.metadataPatcher.joinUnsplittableMetadata(fileMetadata.albumArtists);
        const performer = cueTrack.performer.length > 0 ? cueTrack.performer : cueTrack.sheet.performer;

        track.trackTitle = cueTrack.title;
        track.trackNumber = cueTrack.number;
        track.trackCount = cueTrack.trackCount;
        track.cueStartMs = cueTrack.startMs;
        track.cueEndMs = endMs;
        track.duration = endMs - cueTrack.startMs;
        track.fileName = this.fileAccess.getFileName(track.audioPath);

        if (performer.length > 0) {
            track.artists = this.trackFieldCreator.createMultiTextField([performer]);
        }

        if (cueTrack.composer.length > 0) {
            track.composers = this.trackFieldCreator.createMultiTextField([cueTrack.composer]);
        }

        if (cueTrack.sheet.genre.length > 0) {
            track.genres = this.trackFieldCreator.createMultiTextField([cueTrack.sheet.genre]);
        }

        if (cueTrack.sheet.year > 0) {
            track.year = cueTrack.sheet.year;
        }

        track.albumTitle = albumTitle;
        track.albumArtists = this.trackFieldCreator.createMultiTextField(albumArtists);
        track.albumKey = this.albumKeyGenerator.generateAlbumKey(albumTitle, albumArtists);
        track.albumKey2 = this.albumKeyGenerator.generateAlbumKey2(albumTitle);

        // Lyrics in the album file's tags belong to the whole album, not to this track.
        track.hasLyrics = 0;

        if (!fillOnlyEssentialMetadata) {
            // Must match the value IndexablePathFetcher uses, so the collection is not seen as outdated on every start.
            track.dateFileModified = Math.max(
                this.fileAccess.getDateModifiedInTicks(track.audioPath),
                this.fileAccess.getDateModifiedInTicks(track.cuePath),
            );
        }
    }

    #getMimeType(filePath) {
        return this.mimeTypes.getMimeTypeForFileExtension(this.fileAccess.getFileExtension(filePath));
    }

    #getHasLyrics(lyrics) {
        if (!StringUtils.isNullOrWhiteSpace(lyrics)) {
            return 1;
        }

        return 0;
    }
}

exports.TrackFiller = TrackFiller;
