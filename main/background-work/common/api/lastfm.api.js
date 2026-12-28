const { StringUtils } = require('../utils/string-utils');
const { LastfmAlbum } = require('./lastfm-album');
const { SensitiveInformation } = require('../application/sensitive-information');

class LastfmApi {
    async getAlbumInfoAsync(artist, album, autoCorrect, languageCode) {
        const method = 'album.getInfo';
        const parameters = new Map([
            ['artist', artist],
            ['album', album],
            ['autocorrect', autoCorrect ? '1' : '0'],
            ['api_key', SensitiveInformation.lastfmApiKey],
        ]);

        if (!StringUtils.isNullOrWhiteSpace(languageCode)) {
            parameters.set('lang', languageCode);
        }

        const jsonResponse = await this.#performGetRequestAsync(method, parameters);
        const lastfmAlbum = new LastfmAlbum();

        if (this.#isJsonResponseValid(jsonResponse)) {
            // http://www.last.fm/api/show/album.getInfo
            lastfmAlbum.artist = jsonResponse.album.artist;
            lastfmAlbum.name = jsonResponse.album.name;
            lastfmAlbum.url = jsonResponse.album.url;
            lastfmAlbum.imageSmall = this.#getArtistImageOfSpecifiedSize(jsonResponse.album.image, 'small');
            lastfmAlbum.imageMedium = this.#getArtistImageOfSpecifiedSize(jsonResponse.album.image, 'medium');
            lastfmAlbum.imageLarge = this.#getArtistImageOfSpecifiedSize(jsonResponse.album.image, 'large');
            lastfmAlbum.imageExtraLarge = this.#getArtistImageOfSpecifiedSize(jsonResponse.album.image, 'extralarge');
            lastfmAlbum.imageMega = this.#getArtistImageOfSpecifiedSize(jsonResponse.album.image, 'mega');
        }

        return lastfmAlbum;
    }

    #isJsonResponseValid(jsonResponse) {
        return jsonResponse !== undefined && jsonResponse !== null && (jsonResponse.error === undefined || jsonResponse.error === null);
    }

    #getArtistImageOfSpecifiedSize(images, imageSize) {
        for (let i = 0; i < images.length; i++) {
            const size = images[i].size;

            if (size === imageSize) {
                return typeof images[i]['#text'] === 'string' ? images[i]['#text'].replace(/^http:\/\//i, 'https://') : '';
            }
        }

        return '';
    }

    async #performGetRequestAsync(method, parameters) {
        const searchParams = new URLSearchParams();
        parameters.forEach((value, key) => {
            searchParams.append(key, value);
            searchParams.append('format', 'json');
        });

        const url = `${this.#getMethodUrl(method)}&${searchParams.toString()}`;
        const response = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(10000) });

        if (response.ok) {
            return await response.json();
        }

        return undefined;
    }

    #getMethodUrl(method) {
        return `https://ws.audioscrobbler.com/2.0/?method=${method}`;
    }
}

exports.LastfmApi = LastfmApi;
