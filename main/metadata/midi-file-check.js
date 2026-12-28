// The MIDI library believes every length in a file: a track that claims to be 4 GB long, in a file of 60 bytes, fills the memory until
// the application stops. So the structure of a file is checked before the library sees it.
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_EVENTS = 500000;
// Files whose last track is cut off are common. The library fills up what is missing.
const MAX_MISSING_BYTES = 64 * 1024;

const HEADER_CHUNK_SIZE = 14;
const CHUNK_HEADER_SIZE = 8;

const throwDamaged = (reason) => {
    throw new Error(`Damaged MIDI file: ${reason}`);
};

const hasType = (data, position, type) => [...type].every((x, i) => data[position + i] === x.charCodeAt(0));
const readUint32 = (data, position) => new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(position);

// Returns the value and the position after it. Never goes past the end.
const readLength = (data, position, end) => {
    let value = 0;

    for (let i = 0; i < 4 && position < end; i++) {
        const byte = data[position++] ?? 0;
        value = value * 128 + (byte & 0x7f);

        if (byte < 0x80) {
            return { value, position };
        }
    }

    return throwDamaged('invalid length');
};

/** Counts the events of a track the way the library reads them. */
const countEvents = (data, start, end, maximum) => {
    let position = start;
    let runningStatus;
    let count = 0;

    while (position < end) {
        if (++count > maximum) {
            throw new Error('MIDI file has too many events');
        }

        position = readLength(data, position, end).position;
        // Bytes that are missing are 0 to the library
        let status = data[position] ?? 0;

        if (status >= 0x80) {
            position++;
        } else if (runningStatus !== undefined) {
            status = runningStatus;
        } else {
            throwDamaged('event without a type');
        }

        if (status < 0xf0) {
            runningStatus = status;
            position += status >> 4 === 0xc || status >> 4 === 0xd ? 1 : 2;
        } else if (status === 0xf0 || status === 0xf7 || status === 0xff) {
            const length = readLength(data, status === 0xff ? position + 1 : position, end);
            position = length.position + length.value;
        }

        // Not when only the last note is cut off
        if (position > end + 2) {
            throwDamaged('event is longer than its track');
        }
    }

    return count;
};

/** Throws when a MIDI file is damaged in a way that the library doesn't survive, or when it is too large. */
exports.checkMidiFile = (data) => {
    exports.checkMidiFileSize(data.length);

    if (data.length < HEADER_CHUNK_SIZE || !hasType(data, 0, 'MThd') || readUint32(data, 4) !== 6) {
        throw new Error('Not a MIDI file');
    }

    const numberOfTracks = (data[10] << 8) | data[11];
    let position = HEADER_CHUNK_SIZE;
    let numberOfEvents = 0;

    for (let track = 0; track < numberOfTracks; track++) {
        const start = position + CHUNK_HEADER_SIZE;

        if (start > data.length || !hasType(data, position, 'MTrk')) {
            throwDamaged('track is missing');
        }

        const end = start + readUint32(data, position + 4);

        if (end > data.length + MAX_MISSING_BYTES) {
            throwDamaged('track is longer than the file');
        }

        numberOfEvents += countEvents(data, start, end, MAX_EVENTS - numberOfEvents);
        position = end;
    }
};

exports.checkMidiFileSize = (size) => {
    if (size > MAX_FILE_SIZE) {
        throw new Error(`MIDI file is too large: ${size} bytes`);
    }
};
