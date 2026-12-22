# ApoloxDragon's fork of Dopamine: overview

Everything in one place: what the fork has, what was checked and found, where official Dopamine (upstream) is, and what
comes next. Written 2026-11-27 from the change log, `cue-support/LOG.md`, `cue-support/DRAFTS.md`, the plans in `docs/`,
the pull requests and all branches. The detailed files stay the source; this is the map.

Free and open source under GPL-3.0, based on Dopamine 3.0.13 by Digimezzo.

## 1. Releases

| Version | Date | Pull requests | In short |
| --- | --- | --- | --- |
| 3.1.0-apolox | 2026-11-19 | 1–5 | CUE sheet albums, Discord "Listening to", Statistics page, parametric EQ, AutoEQ import, fade on pause, lock-screen cover (draft release only) |
| 3.2.0-apolox | 2026-11-19 | 6 | Security fixes (0 critical), faster CI, AppImage permissions, Discord progress bar |
| 3.2.1-apolox | 2026-11-19 | 7–9 | CUE albums whose FLAC cover has no MIME type; WAL database; Windows build fix |
| 3.2.2-apolox | 2026-11-19 | 10 | Detailed listening statistics (opt-in) |
| 3.3.0-apolox | 2026-11-19 | 11 | Fade-out fix, split-CD covers, torture tests and their fixes, real-library fixes |
| 3.3.1-apolox | 2026-11-24 | 12, 14 | Offline network folders keep their songs, like/dislike, sleep timer, smart shuffle, recently added/played, fast/full refresh, alac2flac tool |
| 3.3.2-apolox | 2026-11-25 | 13, 16 | Continuous play, album/artist likes (migration 18), `dopamine.json`, year in review, clearer input dialogs |
| 3.3.3-apolox | 2026-11-25 | 15, 17 | Connected network drives (opt-in), smb:// addresses, search box in Settings |
| 3.3.4-apolox | not released | 18–24 | Share under another name, reconnect, song cache, network drive nicknames, strict cache safety |
| 3.4.0-apolox | not released | upstream 3.0.13 merge | Angular 21, Electron 43, music-metadata, new Discord client, upstream's new features, startup share check in the background, Spanish |

Release process (from 2026-11-28, see `dev-builds.md`): work goes into `apolox-dev` by PR; for a release, `apolox-dev` is
merged into `apolox-master` and `release.yml` runs there with `publish=true` (tags cannot be pushed from the sessions). Notes come from the change log section via `scripts/release-notes.js`. Publish oldest first.

## 2. What the fork adds (by area)

- **CUE albums:** parser (EAC sheets, Latin-1/UTF-16), worker indexing, playback in all players, safety guards, loose
  FILE matching, covers in Artwork/Scans/Covers, split-disc covers, `dopamine.json` album details.
- **Playback:** fade on pause/resume/stop, sleep timer with fade, smart shuffle, continuous play, skipping songs on an
  offline share (max 10 in a row), reconnecting shares.
- **Equalizer:** parametric EQ, AutoEQ GraphicEQ import (fitted to 10 bands), response curve checked against Chromium.
- **Library:** like/dislike for songs, albums and artists; recently added/played rows; fast and full refresh; network
  folders that survive an offline server; network drives list, smb:// addresses, nicknames; song cache per music folder.
- **Statistics:** offline listening log, detailed statistics (opt-in), year in review, clear history.
- **Desktop:** Discord "Listening to" with cover and progress, lock-screen / MPRIS cover, Settings search.
- **Tools:** `tools/alac-to-flac` (bit-perfect, curses interface, Linux), `scripts/dev/*` (below).
- **Security and build:** 0 critical advisories, overrides kept compatible, WAL database, faster CI, nightly by hand only.

Database: migrations 15 (CUE columns), 16 (ListeningSession), 17 (ListeningSegment), 18 (Liked). Upstream is at 14.

## 3. What was checked, and what it found

### The owner's real data
- **Database, log, settings, file list (3.2.2):** integrity ok, WAL, 1938 tracks (1041 CUE tracks). No "database is
  locked", no CUE load failures after the 3.2.1 fixes. Found and fixed: CUE track count per FILE (Black Sabbath vinyl
  "N of 1"), ALAC bit rate 0, covers in subfolders (4 albums had none).
- **Total size 177 GB instead of 53 GB:** CUE album files counted once per track (173.9 GB for 140 files of 33.7 GB).
  Fixed in 3.3.0.
- **Veleno:** a second .cue copy in Scans/ points to a .wav that does not exist (warning in every refresh; D18).
- **"Database is locked" (3.2.0 log):** statistics lost while indexing. Fixed with WAL (D14).
- **3.1.0 CUE FLAC fails after 15 ms:** FLAC cover with an empty MIME type (D12), fixed in 3.2.1.
- **1,878 items / network share (3.3.3 log, 2026-11-25):** the share was open in Files but not at the stored gvfs path
  (ENOENT); on 11-24 the same path worked. Most likely opened with a user name (`,user=...`). Fixed in 3.3.4 (find it
  under its new name, reconnect, clearer log). Owner tested the 3.3.4 build: playback from the share works.
- **Mac ARM release build broke on 3.2.1:** runner/hdiutil flakiness; rerun worked. Rule: rerun failed jobs once.

### Torture tests ("a tester walks into a bar")
- CUE: duplicate/negative/huge track numbers, odd UTF-16, NaN ranges, ranges past the end, 2 GB sheets (now 10 MB
  limit). Fades: failed fades lost pause/stop and left volume at 0. Discord: odd text, surrogate pairs, bad timestamps.
- Real SQLite: NUL in tags, >1000 OR conditions, Infinity in smart playlists, LIKE wildcards, odd LIMITs.
  `electron-jest.js` ignored Jest's exit code (failures looked green): fixed, and the database tests run in CI.
- Since then every feature ships with "trying to break it" cases (song cache: zip bomb, path tricks, symlinks; share
  names with `; rm -rf ~`; Settings search: regex/HTML/100 000 characters; and so on).

### Harnesses (scripts/dev)
`check.sh` (single specs, `--db`), `try-fix.sh` (dependency changes), `build-linux.sh`, `index-sandbox.js` (real indexer;
`--song-cache --full`), `cue-scenarios.sh`, `db-sandbox.js`, `db-lock-check.js`, `playback-harness/` (real players in
Chromium, `real-music.js`), `eq-harness/`, `app-screenshots.js` (real app: equalizer, statistics, Settings search),
`app-smoke.js` (real app on a small real library: indexing, every page, playback, CUE, menus; fails on any error),
`mpris-probe.sh` + `mpris-cover-check.js`, `seed-statistics.js`, `fixtures.sh`, `i18n-add.js`, `apply-overrides.js`,
`vuln-report.js`, `upstream-diff.sh`, `devlog.sh`, `effort-check.js`.

### Numbers (2026-11-26)
- Tests: 349 suites, 4011 passed (20 todo); database integration: 6 suites.
- Song cache on 300 songs: a new library used the cache for all 300 and opened none of the files; results identical.
  About 0.5 KB per song; limits 64 MB file / 512 MB unpacked (around 700 000 songs).
- `npm audit` (2026-11-19): critical 0; 88 advisories left (high 41, moderate 41, low 6), almost all Angular 16,
  Electron 38, jimp and build tools; 47 direct packages a major version behind (see `3.4.0-plan.md`).

## 4. Upstream (official Dopamine)

Merged 2026-12-22: Digimezzo `master` at `46870fba` (release 3.0.13 plus the start of 3.0.14), 60 commits since `713ada97`.
Upstream did most of our 3.4 plan itself: Angular 16 → 21, Electron 38 → 43, TypeScript 5.9, RxJS 7, Jest 30,
better-sqlite3 13 (works in Node and Electron without a rebuild).

How the 34 conflicts were solved, for next time:
- **Templates** (upstream moved to `@if`/`@for`): upstream's file, then our additions put back; our own templates were
  converted with `ng generate @angular/core:control-flow`. Every component needs `standalone: false`.
- **Tags:** TagLib is gone. `main/metadata/music-metadata-adapter.js` gives the same fields, asynchronously. CUE tracks read
  `CueTrackPath.getAudioPath(track)`, never `track.path`. ALAC has a real bit rate now, so our estimate was dropped.
- **Indexing:** upstream's batch writer (`TrackImportWriter`) closes its own connection. Our CUE handling sits in the
  `TrackAdder` loop.
- **Discord:** upstream's own client replaces `discord-rpc` and our patch. Kept from ours: times in **milliseconds**
  (upstream sends seconds, which ends the progress bar in 1970), text cleaning, the icon as fallback.
- **Translations:** merged key by key; all 25 files must have the same keys (`i18n.spec.ts`).

Bugs in upstream 3.0.13 that are fixed here (worth reporting): 27 strict template errors (`ng build` fails on their
master), one of them breaks playing from the song table (`settings` missing in `CollectionTracksTableComponent`); Discord
times in seconds; the playback queue's search box loses its look when the main search box is not on screen (Angular
removes the styles of closed components).

For the next release: `scripts/dev/upstream-diff.sh`, then `upstream-sync-plan.md`.

## 5. What comes next

- **3.4.0:** this merge. Owner tests the deb (network share, CUE albums, Discord, the look), then `apolox-dev` →
  `apolox-master` and `release.yml`.
- **After that (3.4.x):** Navidrome/Subsonic client, bit-perfect output on Linux with optional EQ, MusicBrainz tagging +
  batch tag editor + file organiser; small ones: queue improvements, Ctrl+K, duplicate finder.
- **3.5.0:** Electron hardening (contextIsolation, preload, no @electron/remote, CSP) first, then the **phone remote**
  (local web page, off by default, paired with a code), CD ripping, casting and device sync. An Android companion app can
  use the same connection later (`android-plan.md`, D15).
- **Remote control today:** KDE Connect (Android) + GSConnect/KDE Connect controls Dopamine through MPRIS (play/pause,
  next, seek, volume, cover), local network only, no code needed.

## 6. Open decisions (from DRAFTS.md)

| Draft | Subject | Status |
| --- | --- | --- |
| D1 | Destructive file actions on CUE tracks | minimal guard done, full UX draft |
| D2, D3, D7, D9 | Whole-file loading in gapless/crossfade; hiding the raw album file; guessing FILE names; Discord cover lookup on by default | done, need your review |
| D4, D5, D6, D8, D13 | Embedded CUESHEET; multi-FILE sheets; hidden track one; Folders view; same FLAC as normal tracks | drafts, not started |
| D11 | Two kinds of play counts | note, needs review |
| D15 | Android version | on hold |
| D16 | EQ clipping warning | low priority (you keep 0 dB on purpose) |
| D17 | Merging "(CD1)"/"(CD2)" albums | needs your decision (`dopamine.json` discNumber is a workaround) |
| D18 | Duplicate Veleno sheet in Scans/ | note |
| D20 | Share relocation, reconnect, song cache | done, risky parts noted |

## 7. Branches and pull requests

- `master`: mirror of upstream. `apolox-dev`: development, every PR lands here. `apolox-master`: released versions
  (gets `apolox-dev` merged in for a release). Dev builds vs release builds and their safeguards: `dev-builds.md`.
- All work from these sessions is in one branch, `claude/beautiful-faraday-hdjqhv` (see the commit that collapsed the
  others). PRs 1–19 are merged; 20 (upstream sync) and 21 (review fixes) are open.
- Old branches to delete by hand on GitHub (the sessions cannot delete branches): the merged `claude/beautiful-faraday-hdjqhv-*`
  branches and `claude/release-*`. Keep `claude/experimental`.
- Release branches (`claude/release-3.2.1`, `claude/release-3.3.1-apolox`, `claude/release-3.3.2-apolox`) were used for
  release builds, not PRs. `claude/experimental` was never used in a PR.
- Older non-Claude branches (`armBuild`, `audioDeviceSelection`, `discord`, `fix1241`, `fix1262`, `1101_…`, `1215_…`,
  `1279_…`, `supportWebPCovers`) come from upstream's history and are left alone.

## 8. Review of 3.3.4 (2026-11-28): fixed and still to do

Fixed (PR 21):
- Cancel in text dialogs gave back what was typed (nicknames, sleep timer custom time, sort prefixes, artist
  separators, playlist folders). Cancel now gives nothing; `DialogService.showInputDialogOrCancelAsync` tells cancel
  apart from an empty answer.
- A nickname could not be removed (OK was off with an empty field): `InputData.allowEmpty`.

- Tab switches felt like reloading the whole library: each collection tab waited 500 ms + 50 ms per list before
  filling (`Constants.longListLoadDelayMilliseconds` / `shortListLoadDelayMilliseconds`, from upstream), while the data
  loads in under 20 ms (owner's log). Now 100 ms + 0.

Done in 3.4.0: the song cache stores its tag reader (`SongCache.reader`) and is not used by another one; the startup share
check runs in the background (`checkAsync`, 3 s, once per share; "no answer" never moves a share); no disk check for
uncached songs; Spanish is complete.

Still open:
1. **Translations:** about 180 texts of this fork (and some upstream ones) are still English in the other 23 languages.
2. **Tabs kept in memory:** D22 in `cue-support/DRAFTS.md`. Much less urgent now: a tab shows its content 150–210 ms after
   the click (`app-smoke.js`).
3. **Advisories left:** `parse5` 7 (reading lyrics pages; version 8 is ES-module only) and `plist` 3 (only used to build
   the Mac version). Both can only crash or hang on crafted input. Try again when cheerio and electron-builder update.
