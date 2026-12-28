import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { SensitiveInformation } from '../../application/sensitive-information';
import { FanartApi } from './fanart.api';

describe('FanartApi', () => {
    const get = jest.fn();
    const api = new FanartApi({ get } as unknown as HttpClient);

    it('should only return encrypted image addresses', async () => {
        get.mockReturnValue(
            of({
                artistthumb: [
                    { url: 'http://assets.fanart.tv/a.jpg' },
                    { url: 'file:///etc/passwd' },
                    {},
                    { url: 'https://b.example/b.jpg' },
                ],
            }),
        );

        expect(await api.getAllArtistThumbnailsAsync('id')).toEqual(['https://assets.fanart.tv/a.jpg', 'https://b.example/b.jpg']);
        expect(await api.getArtistThumbnailAsync('id')).toBe('https://assets.fanart.tv/a.jpg');
    });

    // An artist without pictures is a 404. The logger writes every field of what it gets.
    it('should not give the API key away in the error', async () => {
        get.mockImplementation((url: string) => throwError(() => new HttpErrorResponse({ status: 404, url })));

        const error: Error = await api.getAllArtistThumbnailsAsync('id').then(
            () => new Error('should have failed'),
            (e: Error) => e,
        );

        expect(error).toBeInstanceOf(Error);
        expect(error.message).toBe('Fanart request failed (404)');
        expect(`${error.stack ?? ''}${JSON.stringify(error)}`).not.toContain(SensitiveInformation.fanartApiKey);
    });
});
