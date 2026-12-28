const { LastfmApi } = require('./lastfm.api');

// Requests to Last.fm tell which albums the user has: they must be encrypted.
describe('LastfmApi', () => {
    const originalFetch = global.fetch;

    beforeEach(() => {
        global.fetch = jest.fn(() => Promise.resolve({ ok: false }));
    });

    afterEach(() => {
        global.fetch = originalFetch;
    });

    it('should look up albums encrypted, to Last.fm only', async () => {
        const hostile = 'http://evil.example/?a=b&method=x#ñ 音楽';

        await new LastfmApi().getAlbumInfoAsync(hostile, hostile, true, 'en');

        expect(global.fetch).toHaveBeenCalledTimes(1);
        const url = new URL(global.fetch.mock.calls[0][0]);
        expect(url.origin).toBe('https://ws.audioscrobbler.com');
        expect(url.searchParams.getAll('method')).toEqual(['album.getInfo']);
        expect(url.searchParams.get('artist')).toBe(hostile);
    });

    it('should not try again without encryption when the connection fails', async () => {
        global.fetch = jest.fn(() => Promise.reject(new Error('certificate has expired')));

        await expect(new LastfmApi().getAlbumInfoAsync('artist', 'album', true, '')).rejects.toThrow('certificate has expired');
        expect(global.fetch).toHaveBeenCalledTimes(1);
    });
});
