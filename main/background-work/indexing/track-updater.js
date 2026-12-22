const { UpdatingTracksMessage } = require('./messages/updating-tracks-message');
const { Timer } = require('../common/scheduling/timer');
const { MathUtils } = require('../common/utils/math-utils');

class TrackUpdater {
    constructor(trackRepository, trackVerifier, trackFiller, workerProxy, logger, folderReachability = undefined) {
        this.folderReachability = folderReachability;
        this.trackRepository = trackRepository;
        this.trackVerifier = trackVerifier;
        this.trackFiller = trackFiller;
        this.workerProxy = workerProxy;
        this.logger = logger;
    }

    async updateTracksThatAreOutOfDateAsync(forceUpdateExistingTracks = false) {
        const timer = new Timer();
        timer.start();

        try {
            const tracks = this.trackRepository.getAllTracks() ?? [];
            // Songs in a folder that cannot be reached are not read (each attempt on an offline share can take seconds).
            const isUnreachable = this.folderReachability?.check(tracks) ?? (() => false);

            let numberOfUpdatedTracks = 0;

            const loggedPercentages = new Set();

            for (let i = 0; i < tracks.length; i++) {
                const track = tracks[i];
                try {
                    if (isUnreachable(tracks[i])) {
                        continue;
                    }

                    if (
                        forceUpdateExistingTracks ||
                        // Failed before (and hidden since): the file may be fine now, for example a server that was asleep.
                        track.indexingSuccess === 0 ||
                        this.trackVerifier.doesTrackNeedIndexing(track) ||
                        this.trackVerifier.isTrackOutOfDate(track)
                    ) {
                        const filledTrack = await this.trackFiller.addFileMetadataToTrack(track, false);
                        this.trackRepository.updateTrack(filledTrack);
                        numberOfUpdatedTracks++;

                        const percentageOfProcessedTracks = MathUtils.calculatePercentage(i + 1, tracks.length);

                        if (
                            (percentageOfProcessedTracks % 20 === 0 || percentageOfProcessedTracks === 100) &&
                            !loggedPercentages.has(percentageOfProcessedTracks)
                        ) {
                            this.logger.info(`Processed ${i + 1} tracks`, 'TrackUpdater', 'updateTracksThatAreOutOfDateAsync');
                            loggedPercentages.add(percentageOfProcessedTracks);
                        }

                        // Only send message once
                        if (numberOfUpdatedTracks === 1) {
                            this.workerProxy.postMessage(new UpdatingTracksMessage());
                        }
                    }
                } catch (e) {
                    this.logger.error(
                        e,
                        `A problem occurred while updating track with path='${track.path}'`,
                        'TrackUpdater',
                        'updateTracksThatAreOutOfDateAsync',
                    );
                }
            }

            timer.stop();

            this.logger.info(
                `Updated tracks: ${numberOfUpdatedTracks}. Time required: ${timer.getElapsedMilliseconds()} ms`,
                'TrackUpdater',
                'updateTracksThatAreOutOfDateAsync',
            );
        } catch (e) {
            timer.stop();

            this.logger.error(e, 'A problem occurred while updating tracks', 'TrackUpdater', 'updateTracksThatAreOutOfDateAsync');
        }
    }

    async reindexReplayGainForExistingTracks() {
        const timer = new Timer();
        timer.start();

        try {
            const tracks = this.trackRepository.getAllTracks() ?? [];
            const isUnreachable = this.folderReachability?.check(tracks) ?? (() => false);
            let numberOfUpdatedTracks = 0;

            const loggedPercentages = new Set();

            for (let i = 0; i < tracks.length; i++) {
                const track = tracks[i];
                try {
                    if (isUnreachable(track)) {
                        continue;
                    }

                    const filledTrack = await this.trackFiller.addReplayGainMetadataToTrack(track);
                    this.trackRepository.updateTrack(filledTrack);
                    numberOfUpdatedTracks++;

                    const percentageOfProcessedTracks = MathUtils.calculatePercentage(i + 1, tracks.length);

                    if (
                        (percentageOfProcessedTracks % 20 === 0 || percentageOfProcessedTracks === 100) &&
                        !loggedPercentages.has(percentageOfProcessedTracks)
                    ) {
                        this.logger.info(`Processed ${i + 1} tracks`, 'TrackUpdater', 'reindexReplayGainForExistingTracks');
                        loggedPercentages.add(percentageOfProcessedTracks);
                    }

                    if (numberOfUpdatedTracks === 1) {
                        this.workerProxy.postMessage(new UpdatingTracksMessage());
                    }
                } catch (e) {
                    this.logger.error(
                        e,
                        `A problem occurred while reindexing ReplayGain for track with path='${track.path}'`,
                        'TrackUpdater',
                        'reindexReplayGainForExistingTracks',
                    );
                }
            }

            timer.stop();

            this.logger.info(
                `Updated ReplayGain for tracks: ${numberOfUpdatedTracks}. Time required: ${timer.getElapsedMilliseconds()} ms`,
                'TrackUpdater',
                'reindexReplayGainForExistingTracks',
            );
        } catch (e) {
            timer.stop();

            this.logger.error(
                e,
                'A problem occurred while reindexing ReplayGain for existing tracks',
                'TrackUpdater',
                'reindexReplayGainForExistingTracks',
            );
        }
    }
}

exports.TrackUpdater = TrackUpdater;
