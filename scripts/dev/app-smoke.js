#!/usr/bin/env node
// Smoke test of the real app (Electron, built with `npm run build:prod`) on a small real library: indexing, every page,
// playing from the song table, a CUE album, the context menus and the Settings pages. Fails on any error in the window.
// Usage: xvfb-run -a -s "-screen 0 1400x900x24" node scripts/dev/app-smoke.js [output-dir]
// A packaged app: DOPAMINE_APP=/path/to/opt/Dopamine/dopamine in front of it.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { createSandboxDatabase } = require('./db-sandbox');
const { _electron: electron } = require('playwright');

const root = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'dopamine-smoke-')));
// Not problems of the app: a computer without sound card or internet.
const expected = [/setSinkId|device default is not found/, /Http failure response|ERR_|net::|fetch failed|checkForUpdates/];
const results = [];
const check = (name, ok, detail = '') => {
    results.push(ok);
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === '' ? '' : `\n      ${detail}`}`);
};

function makeLibrary(music) {
    const ffmpeg = (...args) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args]);
    const tone = (hz, seconds) => ['-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=${seconds}`];
    for (let a = 1; a <= 3; a++) {
        const folder = path.join(music, `Band ${a}`, `200${a} - Album ${a}`);
        fs.mkdirSync(folder, { recursive: true });
        ffmpeg('-f', 'lavfi', '-i', `testsrc=size=300x300:rate=1:duration=1`, '-frames:v', '1', path.join(folder, 'cover.jpg'));
        for (let t = 1; t <= 4; t++) {
            const tags = {
                title: `Song ${a}-${t}`,
                artist: `Band ${a}`,
                album: `Album ${a}`,
                date: `200${a}`,
                genre: 'Metal',
                track: String(t),
            };
            ffmpeg(
                ...tone(200 + 50 * t, 20),
                ...Object.entries(tags).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]),
                path.join(folder, `${t}.flac`),
            );
        }
    }
    const cue = path.join(music, 'Cue Band');
    fs.mkdirSync(cue, { recursive: true });
    ffmpeg(...tone(330, 30), path.join(cue, 'Live.flac'));
    fs.writeFileSync(
        path.join(cue, 'Live.cue'),
        ['PERFORMER "Cue Band"', 'TITLE "Live"', 'FILE "Live.flac" WAVE']
            .concat(
                [0, 10, 20].flatMap((s, i) => [
                    `  TRACK 0${i + 1} AUDIO`,
                    `    TITLE "Cue ${i + 1}"`,
                    `    INDEX 01 00:${String(s).padStart(2, '0')}:00`,
                ]),
            )
            .join('\n'),
    );
}

async function main() {
    fs.mkdirSync(out, { recursive: true });
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dopamine-smoke-home-'));
    const userData = path.join(home, '.config', 'Dopamine');
    const music = path.join(home, 'Music');
    fs.mkdirSync(userData, { recursive: true });
    makeLibrary(music);

    const db = createSandboxDatabase(path.join(userData, 'Dopamine.db'));
    db.prepare('INSERT INTO Folder (Path, SafePath, ShowInCollection) VALUES (?, ?, 1)').run(music, music.toLowerCase());
    db.close();
    fs.writeFileSync(
        path.join(userData, 'config.json'),
        JSON.stringify({
            showWelcome: false,
            devWarningShownForVersion: require(path.join(root, 'get-package-information.js')).getFullVersion(),
        }),
    );

    const app = await electron.launch({
        // DOPAMINE_APP: a packaged app (for example from a release's .deb) instead of this folder's build.
        executablePath: process.env.DOPAMINE_APP ?? path.join(root, 'node_modules/.bin/electron'),
        args: [...(process.env.DOPAMINE_APP ? [] : [root]), '--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required'],
        env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), NODE_OPTIONS: '' },
        timeout: 60000,
    });
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 300)));
    await page.setViewportSize({ width: 1280, height: 820 }).catch(() => {});
    const shot = (name) => page.screenshot({ path: path.join(out, `${name}.png`) });
    const text = () => page.evaluate(() => document.body.innerText);
    const tab = (name) => page.locator('app-sub-menu-item', { hasText: new RegExp(name, 'i') }).first();
    const waitForText = (needle, timeout = 15000) =>
        page
            .waitForFunction((n) => document.body.innerText.includes(n), needle, { timeout })
            .then(
                () => true,
                () => false,
            );

    try {
        await page.waitForSelector('.la-sliders-h', { timeout: 60000 });
        check('the library is indexed (3 albums and a CUE album)', (await waitForText('Cue Band', 40000)) && (await waitForText('Band 3')));
        await page.waitForTimeout(1500);
        await shot('1-artists');

        for (const [name, needle] of [
            ['genres', 'Metal'],
            ['albums', 'Album 3'],
            ['songs', 'Song 1-1'],
            ['playlists', ''],
            ['folders', 'Band 1'],
            ['statistics', ''],
            ['artists', 'Band 1'],
        ]) {
            const started = Date.now();
            await tab(name).click();
            const ok =
                needle === '' ||
                (await page
                    .waitForFunction(
                        (n) => {
                            const pages = [
                                ...document.querySelectorAll(
                                    'app-collection-genres,app-collection-albums,app-collection-tracks,app-collection-folders,app-collection-artists',
                                ),
                            ];
                            return pages.some((p) => p.innerText.includes(n));
                        },
                        needle,
                        { timeout: 8000 },
                    )
                    .then(
                        () => true,
                        () => false,
                    ));
            check(`the ${name} page opens${needle ? ` and shows "${needle}" (${Date.now() - started} ms)` : ''}`, ok);
            await page.waitForTimeout(400);
            await shot(`2-${name}`);
        }

        const playing = async (title) => {
            const shown = await page
                .waitForFunction(
                    (t) =>
                        document.querySelector('app-collection-playback-pane, app-playback-information')?.innerText.includes(t) ||
                        document.querySelector('app-collection-playback-pane')?.innerText.includes(t),
                    title,
                    { timeout: 8000 },
                )
                .then(
                    () => true,
                    () => false,
                );
            const time = async () =>
                page.evaluate(() =>
                    /(\d+):(\d\d)\s*\/\s*(\d+):(\d\d)/
                        .exec(document.querySelector('app-collection-playback-pane')?.innerText.replace(/\n/g, ' ') ?? '')
                        ?.slice(1)
                        .map(Number),
                );
            await page.waitForTimeout(2300);
            const t = await time();
            return { shown, seconds: t ? t[0] * 60 + t[1] : -1, total: t ? t[2] * 60 + t[3] : -1 };
        };

        await tab('songs').click();
        await waitForText('Song 2-3');
        await page.waitForTimeout(500);
        await page.locator('app-collection-tracks').getByText('Song 2-3', { exact: true }).first().dblclick();
        let p = await playing('Song 2-3');
        check('double-clicking a song in the table plays it', p.shown && p.seconds >= 1 && p.total === 20, JSON.stringify(p));
        await page.locator('app-collection-tracks').getByText('Cue 2', { exact: true }).first().dblclick();
        p = await playing('Cue 2');
        check(
            'a CUE track plays, with its own time (10 s, not the whole file)',
            p.shown && p.seconds >= 1 && p.seconds < 9 && p.total === 10,
            JSON.stringify(p),
        );
        await page.locator('app-collection-tracks').getByText('Song 1-1', { exact: true }).first().click({ button: 'right' });
        await page.waitForTimeout(400);
        await shot('3-context-menu');
        check('the right-click menu opens', (await page.locator('.mat-mdc-menu-panel').count()) > 0);
        await page.keyboard.press('Escape');

        await tab('albums').click();
        await page.waitForTimeout(900);
        await page
            .locator('app-album')
            .first()
            .click({ button: 'right' })
            .catch(() => {});
        await page.waitForTimeout(400);
        check('albums can be liked from their menu', /Like this album/.test(await text()));
        await page.keyboard.press('Escape');

        for (const [route, pages] of [
            ['settings', 5],
            ['managecollection', 3],
            ['information', 2],
        ]) {
            await page.evaluate((r) => (window.location.hash = `#/${r}`), route);
            await page.waitForTimeout(700);
            const items = page.locator('app-sub-menu-item');
            check(`${route} has its ${pages} pages`, (await items.count()) >= pages, `found ${await items.count()}`);
            for (let i = 0; i < (await items.count()); i++) {
                await items.nth(i).click();
                await page.waitForTimeout(500);
                await shot(`4-${route}-${i}`);
            }
        }
        await page.evaluate(() => (window.location.hash = '#/nowplaying'));
        await page.waitForTimeout(1500);
        await shot('5-now-playing');
        check('the now playing page shows the song', /Cue|Song/.test(await text()));

        const search = await (async () => {
            await page.evaluate(() => (window.location.hash = '#/settings'));
            await page.waitForSelector('app-settings-search input');
            return page.evaluate(() => getComputedStyle(document.querySelector('app-settings-search .app-search-box')).borderRadius);
        })();
        check('the Settings search box keeps its look after other pages closed', search === '15px', search);
    } finally {
        await app.close().catch(() => {});
    }
    const real = errors.filter((e) => !expected.some((x) => x.test(e)));
    check('no errors in the window', real.length === 0, [...new Set(real)].slice(0, 6).join('\n      '));
    const failed = results.filter((x) => !x).length;
    console.log(`${failed === 0 ? 'All smoke checks passed' : `${failed} smoke check(s) failed`}. Screenshots in ${out}`);
    process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
