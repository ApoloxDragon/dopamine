import fetch from 'node-fetch';
import { DateTime } from '../../date-time';
import { LastfmApi } from './lastfm.api';

jest.mock('node-fetch', () => ({ __esModule: true, default: jest.fn() }));

// Requests to Last.fm tell what the user listens to, and carry the session key: they must be encrypted.
describe('LastfmApi', () => {
    const fetchMock = fetch as unknown as jest.Mock;
    const hostile = 'http://evil.example/?a=b&method=x#ñ 音楽';
    let api: LastfmApi;

    beforeEach(() => {
        fetchMock.mockReset();
        fetchMock.mockResolvedValue({ ok: false });
        api = new LastfmApi(new DateTime());
    });

    const requests: [string, () => Promise<unknown>][] = [
        ['auth.getMobileSession', () => api.getMobileSessionAsync('user', 'password')],
        ['artist.getInfo', () => api.getArtistInfoAsync(hostile, true, 'en')],
        ['album.getInfo', () => api.getAlbumInfoAsync(hostile, hostile, true, 'en')],
        ['track.scrobble', () => api.scrobbleTrackAsync('key', hostile, hostile, hostile, new Date())],
        ['track.updateNowPlaying', () => api.updateTrackNowPlayingAsync('key', hostile, hostile, hostile, 100)],
        ['track.love', () => api.loveTrackAsync('key', hostile, hostile)],
        ['track.unlove', () => api.unloveTrackAsync('key', hostile, hostile)],
    ];

    it.each(requests)('should send %s encrypted, to Last.fm only', async (method, request) => {
        await request();

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const url = new URL(fetchMock.mock.calls[0][0] as string);
        expect(url.origin).toBe('https://ws.audioscrobbler.com');
        expect(url.searchParams.getAll('method')).toEqual([method]);
        expect(url.searchParams.has('sk')).toBe(false);
        expect(url.searchParams.has('password')).toBe(false);
    });

    it.each(requests)('should not try %s again without encryption when the connection fails', async (_, request) => {
        fetchMock.mockRejectedValue(Object.assign(new Error('certificate has expired'), { code: 'CERT_HAS_EXPIRED' }));

        await expect(request()).rejects.toThrow(/CERT_HAS_EXPIRED|certificate has expired/);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    // Fetch errors have the whole url in their message, and the callers write them to the log.
    it.each(['the request fails', 'the answer is not JSON'])('should not give the API key away in the error when %s', async (when) => {
        fetchMock.mockImplementation((url: string) => {
            const error = Object.assign(new Error(`request to ${url} failed`), { type: 'system' });
            return when === 'the request fails' ? Promise.reject(error) : Promise.resolve({ ok: true, json: () => Promise.reject(error) });
        });

        const error: Error = await api.getArtistInfoAsync('artist', true, 'en').then(
            () => new Error('should have failed'),
            (e: Error) => e,
        );

        expect(error.message).toBe("Last.fm request 'artist.getInfo' failed (system)");
        expect(error.stack).not.toContain('api_key');
    });
});
