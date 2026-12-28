import { FileFormats } from '../../common/application/file-formats';
import { PlaylistImagePath } from './playlist-image-path';

describe('PlaylistImagePath', () => {
    const guid: string = '0f8fad5b-d9cb-469f-a165-70867728950e';

    it.each([`/P/Rock-${guid}-.png`, `/P/Rock-${guid}-.JPG`, `/P/Rock-${guid}-.jpeg`])('should recognize our own copy: %s', (imagePath) => {
        expect(PlaylistImagePath.isCreatedByDopamine('/P/Rock', imagePath)).toBe(true);
    });

    // Otherwise a cover that can be chosen would never be cleaned up.
    it.each(FileFormats.supportedPlaylistImageExtensions)('should recognize our own copy of every kind of picture: %s', (extension) => {
        expect(PlaylistImagePath.isCreatedByDopamine('/P/Rock', `/P/Rock-${guid}-${extension}`)).toBe(true);
    });

    it.each([
        '',
        'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
        '/P/Rock.jpg',
        '/P/Rock concert.jpg',
        '/P/Rock-2024.jpg',
        `/P/Rocky-${guid}-.png`,
        `/P/Rock-${guid}.png`,
        `/P/Rock-${guid}-.flac`,
        `/P/Rock-${guid}-.png\n`,
        `/P/Rock-${guid}-/../../song.png`,
        `/Q/Rock-${guid}-.png`,
        `/P/Rock-${guid}-${guid}-.png`,
    ])('should not claim any other file: %j', (imagePath) => {
        expect(PlaylistImagePath.isCreatedByDopamine('/P/Rock', imagePath)).toBe(false);
    });

    it('should treat special characters in the name as text', () => {
        expect(PlaylistImagePath.isCreatedByDopamine('/P/R.*k (1) [x]', `/P/R.*k (1) [x]-${guid}-.png`)).toBe(true);
        expect(PlaylistImagePath.isCreatedByDopamine('/P/R.*k', `/P/Rock-${guid}-.png`)).toBe(false);
    });

    it('should not claim anything without a playlist', () => {
        expect(PlaylistImagePath.isCreatedByDopamine('', `-${guid}-.png`)).toBe(false);
    });
});
