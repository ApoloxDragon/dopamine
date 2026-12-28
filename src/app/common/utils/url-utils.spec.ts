import { UrlUtils } from './url-utils';

describe('UrlUtils', () => {
    it.each([
        ['http://a.example/b.jpg?c=http://d', 'https://a.example/b.jpg?c=http://d'],
        ['HTTP://a.example/ñ 音楽.jpg', 'https://a.example/ñ 音楽.jpg'],
        ['  http://a.example/b.jpg\n', 'https://a.example/b.jpg'],
        ['https://a.example/b.jpg', 'https://a.example/b.jpg'],
        ['file:///etc/passwd', ''],
        ['javascript:alert(1)//http://a.example', ''],
        ['http:/a.example', ''],
        ['../../b.jpg', ''],
        ['', ''],
        [undefined, ''],
        [null, ''],
        [{ url: 'http://a.example' }, ''],
    ])('should turn %p into %p', (url, expected) => {
        expect(UrlUtils.toHttps(url)).toBe(expected);
    });
});
