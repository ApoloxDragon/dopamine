/** Throws when a MIDI file is damaged in a way that the MIDI library doesn't survive, or when it is too large. */
export function checkMidiFile(data: Uint8Array): void;
export function checkMidiFileSize(size: number): void;
