const { checkMidiFile, checkMidiFileSize } = require('./midi-file-check');

const text = (value) => [...value].map((x) => x.charCodeAt(0));
const uint32 = (value) => [value >>> 24, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
const track = (events, length = events.length) => [...text('MTrk'), ...uint32(length), ...events];
const midi = (tracks, numberOfTracks = tracks.length) =>
    new Uint8Array([...text('MThd'), 0, 0, 0, 6, 0, 1, numberOfTracks >> 8, numberOfTracks & 0xff, 0, 96, ...tracks.flat()]);

const tempo = [0, 0xff, 0x51, 3, 7, 0xa1, 0x20];
const notes = [0, 0xc0, 5, 0, 0x90, 60, 100, 0x81, 0x40, 60, 0, 0, 0xf0, 3, 1, 2, 0xf7, 0, 0x80, 60, 0];
const end = [0, 0xff, 0x2f, 0];

describe('checkMidiFile', () => {
    it('accepts normal files, with running status, system exclusive and meta events', () => {
        expect(() => checkMidiFile(midi([track([...tempo, ...end]), track([...notes, ...end])]))).not.toThrow();
    });

    it('accepts a file whose end is cut off', () => {
        const events = [...notes, ...end];

        expect(() => checkMidiFile(midi([track(events.slice(0, 7), events.length)]))).not.toThrow();
    });

    // Without the check, each of these files of less than 100 bytes makes the library use several GB of memory.
    it.each([
        ['a track that claims to be 4 GB long', midi([track([...notes, ...end], 0xff00002d)])],
        ['an event that claims to be 256 MB long', midi([track([0, 0xff, 1, 0xff, 0xff, 0xff, 0x7f])])],
        ['a system exclusive event that is longer than its track', midi([track([0, 0xf0, 0xff, 0x7f, 1])])],
        ['a length that never ends', midi([track([0, 0xff, 1, ...new Array(40).fill(0xff)])])],
        ['more tracks than there are', midi([track([...notes, ...end])], 65535)],
        ['an event without a type', midi([track([0, 60, 100])])],
        ['no tracks after the header', midi([], 1)],
    ])('refuses %s', (_, data) => {
        expect(() => checkMidiFile(data)).toThrow('Damaged MIDI file');
    });

    it.each([
        ['nothing', new Uint8Array(0)],
        ['only a header type', new Uint8Array(text('MThd'))],
        ['a tracker module or something else', new Uint8Array(2000).fill(65)],
        ['a RIFF file', new Uint8Array([...text('RIFF'), ...new Array(100).fill(0xff)])],
    ])('refuses %s', (_, data) => {
        expect(() => checkMidiFile(data)).toThrow('Not a MIDI file');
    });

    it('refuses files with more data or events than any music has', () => {
        expect(() => checkMidiFileSize(10 * 1024 * 1024)).not.toThrow();
        expect(() => checkMidiFileSize(10 * 1024 * 1024 + 1)).toThrow('too large');

        const events = new Uint8Array(1200000).fill(0);
        events.set([0, 0xc0, 5]);
        const header = midi([[...text('MTrk'), ...uint32(events.length)]]);
        const data = new Uint8Array(header.length + events.length);
        data.set(header);
        data.set(events, header.length);

        expect(() => checkMidiFile(data)).toThrow('too many events');
    });
});
