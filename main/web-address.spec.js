const { isWebAddress } = require('./web-address');

describe('isWebAddress', () => {
    it.each([
        'https://www.last.fm/music/Agalloch',
        'http://a.example',
        'HTTPS://a.example/?q=file:///etc/passwd#x',
        'https://日本.example/音楽',
    ])('allows %s', (address) => expect(isWebAddress(address)).toBe(true));

    it.each([
        'javascript:alert(1)',
        ' java\tscript:alert(1)//https://a.example',
        'file:///usr/bin/reboot',
        'file://server/share/a.exe',
        'smb://server/share',
        '\\\\server\\share',
        '//server/share',
        'C:\\Windows\\System32\\calc.exe',
        'ms-msdt:/id',
        'data:text/html,x',
        'www.a.example',
        '/usr/bin/reboot',
        '',
        undefined,
        null,
        {},
        ['https://a.example'],
    ])('refuses %p', (address) => expect(isWebAddress(address)).toBe(false));
});
