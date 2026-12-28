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
        expect(global.fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    });

    it('should give up when Last.fm does not answer', async () => {
        const controller = new AbortController();
        const timeout = jest.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
        global.fetch = jest.fn(
            (_, options) => new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(new Error('timed out')))),
        );

        try {
            const pending = new LastfmApi().getAlbumInfoAsync('artist', 'album', true, '');
            controller.abort();

            await expect(pending).rejects.toThrow('timed out');
            expect(timeout).toHaveBeenCalledWith(10000);
        } finally {
            timeout.mockRestore();
        }
    });

    it('should only return encrypted image addresses', async () => {
        const image = [{ size: 'large', '#text': 'http://lastfm.example/a.jpg' }, { size: 'mega' }];
        global.fetch = jest.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ album: { image } }) }));

        const album = await new LastfmApi().getAlbumInfoAsync('artist', 'album', true, '');

        expect([album.imageMega, album.imageLarge]).toEqual(['', 'https://lastfm.example/a.jpg']);
    });

    it('should not try again without encryption when the connection fails', async () => {
        global.fetch = jest.fn(() => Promise.reject(new Error('certificate has expired')));

        await expect(new LastfmApi().getAlbumInfoAsync('artist', 'album', true, '')).rejects.toThrow('certificate has expired');
        expect(global.fetch).toHaveBeenCalledTimes(1);
    });
});
