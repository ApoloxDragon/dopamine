# CUE sheet support: development log

A general overview of what was added and changed while adding single-file-album (`.flac`/`.wav` + `.cue`) support.
This is **not** a replacement for the git history. It records intent and impact in plain language.
Newest entries are at the bottom. Add entries with `scripts/dev/devlog.sh`.

Entry kinds: `Added`, `Changed`, `Fixed`, `Tooling`, `Note`. Anything uncertain or risky goes in [DRAFTS.md](DRAFTS.md) first.

## Design summary

- A CUE album is expanded into one **virtual track** per `TRACK` entry. The audio file is never modified or split.
- Each virtual track has a unique identity path of the form `<audio file path>|<track number>` (for example `/music/Oracles.flac|3`),
  so queue, play statistics and playlists keep working as they key on path.
- Each virtual track also stores the real audio file path plus a start and end offset in milliseconds.
- A track ends where the next one starts (`INDEX 01`), so pregap audio is never dropped. The last track ends at the end of the file.
- Time format is `mm:ss:ff` with 75 frames per second.

## How to verify

| What | Command |
| --- | --- |
| Unit tests for everything touched | `scripts/dev/check.sh main/background-work src/app/services src/app/common` |
| Indexing scenarios (10, real worker pipeline) | `scripts/dev/cue-scenarios.sh` |
| Playback in real Chromium (16 checks) | `node scripts/dev/playback-harness/run.js` |
| Index a folder and print the tracks | `node scripts/dev/index-sandbox.js <music-folder> [db-file]` |

The scenario and playback tools need `ffmpeg` and `better-sqlite3` built for Node (`npm rebuild better-sqlite3`).
None of this replaces trying it in the app with real albums: see "Testing in the app" below.

## Testing in the app

1. Build or run the app from this branch. The database is migrated automatically (Migration15 only adds columns).
2. Point a collection folder at a few single-file albums with `.cue` sheets and refresh the collection.
3. Check: each album shows its tracks with the sheet's titles and lengths; the long whole-file track is gone.
4. Play an album from the first track and listen across track boundaries. There should be no gap or click.
5. Seek inside a track, skip to the next and previous track, pause and resume, restart the app (it should resume at the same spot).
6. Try with gapless playback and crossfade turned on and off in the settings.
7. Try deleting or editing a CUE track: both are blocked (see DRAFTS D1).

## Log

- **2026-11-18** · `Tooling` · Added dev scripts in scripts/dev
    - check.sh: quiet jest/tsc runner
    - fixtures.sh: generates a synthetic FLAC/WAV + CUE album with ffmpeg
    - save.sh: commit with trailers and push with retries
    - devlog.sh: appends to this log

- **2026-11-18** · `Added` · CUE parser (main/background-work/indexing/cue-parser.js)
    - Decodes UTF-8/UTF-16/Windows-1252, parses REM/PERFORMER/TITLE/FILE/TRACK/INDEX, converts mm:ss:ff at 75 fps, builds track ranges

- **2026-11-18** · `Fixed` · CUE parser: TextDecoder now taken from Node util (works in jest and the worker), Latin-1 fallback

- **2026-11-18** · `Added` · CUE parser spec (31 tests) built from 3 real EAC sheets plus edge cases
    - Verified against all 4 uploaded sheets (Oracles 10, Mafia 5, Veleno 13, Agony 11 tracks) and the ffmpeg fixture

- **2026-11-18** · `Changed` · Database: Migration15 adds Track.AudioPath, CuePath, CueStartMs, CueEndMs (+ index on AudioPath)
    - Additive only (ALTER TABLE ADD COLUMN). Existing rows keep NULL and are treated as normal tracks.
    - Track entity (TS and worker JS), select query parts and both track repositories read and write the new columns.
    - Risk: low. Migrations cannot be rolled back, but adding nullable columns does not change existing data.

- **2026-11-18** · `Tooling` · scripts/dev/db-sandbox.js builds a SQLite db from the real migrations for repository checks
    - Requires better-sqlite3 built for Node (npm rebuild better-sqlite3)

- **2026-11-18** · `Added` · Worker indexing of CUE albums
    - cue-track-path.js: virtual path helpers ('<audio file>|<track number>')
    - cue-sheet-reader.js: reads and caches sheets, resolves the FILE line to an audio file on disk (see DRAFTS D7)
    - IndexablePathFetcher emits one path per cue track and skips the covered album file (DRAFTS D3)
    - TrackFiller reads tags from the real album file, then applies sheet values (title, performer, album, album artist, genre, year, number, count, start/end, duration). Lyrics and file rating are not copied to cue tracks.
    - TrackVerifier checks the album file and the sheet for changes; TrackRemover keeps cue tracks while file, sheet and track number exist
    - TrackAdder replaces an old whole-file row by the cue tracks (database row only, never the file)
    - All new constructor arguments are optional and last, so existing behaviour and the 152 existing tests are unchanged

- **2026-11-18** · `Fixed` · Whole-file track stayed listed until a second re-index after adding a sheet (indexer runs remove before add); TrackAdder now replaces it immediately

- **2026-11-18** · `Tooling` · index-sandbox.js runs the real indexing pipeline on a folder; cue-scenarios.sh runs 10 end-to-end scenarios; db-sandbox.js now reopens existing files
    - Verified with the real Oracles and Veleno sheets next to silent FLACs of album length

- **2026-11-18** · `Added` · Renderer understands CUE tracks
    - TrackModel: isCueTrack, audioPath, cueStartSeconds, cueEndSeconds; src/app/common/utils/cue-track-path.ts mirrors the worker helper
    - Artwork (album/track image, artwork indexing) and 'show in folder' use the real album file
    - File lyrics (embedded, .lrc, .srt) are not used for CUE tracks: they belong to the whole album

- **2026-11-18** · `Changed` · Safety guard for CUE tracks (minimal part of DRAFTS D1)
    - Delete skips CUE tracks (no file or row removed) and reports the existing error
    - Edit tracks shows a new message (en.json key cue-tracks-cannot-be-edited) instead of writing tags into the shared file
    - Album artwork embedding writes once per real file
    - Risk: low, it only blocks actions. Explained in DRAFTS D1.

- **2026-11-18** · `Tooling` · Downloaded the Electron binary (node node_modules/electron/install.js) so renderer specs that import electron can run

- **2026-11-18** · `Added` · Playback of CUE tracks
    - LegacyAudioPlayer: CUE branch (only for CUE tracks) streams the album file, seeks to the track start, reports progress/length/seek relative to the track, detects the track end (50 ms check, file 'ended' for the last track)
    - Gapless within an album: at a boundary the audio keeps playing; when the next track is the adjacent range of the same file it is neither reloaded nor seeked
    - Overrun guard: if nothing takes over within 1 s after a track ends, the audio pauses
    - CueAwareAudioPlayer (new) routes CUE tracks to a streaming player and other tracks to the configured player; AudioPlayerFactory wraps every player in it (DRAFTS D2)
    - Risk: medium. Touches the audio path. Normal tracks run the unchanged code path; the CUE path is covered by 16 real-browser checks and 11 router unit tests

- **2026-11-18** · `Tooling` · scripts/dev/playback-harness: bundles the real players with esbuild and plays the ffmpeg fixture in headless Chromium
    - Checks relative progress/seek, restore, overrun guard, router switching and gapless continuity (same element, no seek, no stall)

- **2026-11-18** · `Fixed` · Translation key cue-tracks-cannot-be-edited added to all 25 language files (the i18n spec requires every file to have every key)
    - Non-English files contain the English text for now; translators can update it

- **2026-11-18** · `Note` · Full test run: 315 suites, 3200 passed, 3 failed before the i18n fix; after it the only failures are 2 in contact-information.spec.ts
    - contact-information.spec.ts fails on the base commit too (website URL changed in 'Update website'); not touched by this branch
    - Lint: no file changed by this branch has more errors than before; legacy-audio-player.ts keeps its 3 pre-existing errors in code that was not changed

- **2026-11-19** · `Changed` · Albums page is now visible by default (main/common/settings/default-settings.ts: showAlbumsPage true)
    - Applies to new installs and to installs where the Albums toggle was never changed; a stored choice is kept

- **2026-11-19** · `Changed` · Discord Rich Presence looks like Spotify's 'Listening to'
    - Song title, artist, album name (cover caption), album cover, progress bar (start and end time, adjusted for playback speed)
    - New DiscordAlbumArtResolver looks covers up on Last.fm and caches them; the Dopamine icon is shown until a cover is found or when there is none
    - New setting showAlbumCoverInDiscordRichPresence (default on) with a toggle under Settings > Online > Discord; 2 new text keys in all 25 languages (English placeholder)
    - Texts are trimmed to Discord's 2-128 character limits so long titles no longer make Discord reject the presence
    - Kept discord-rpc 4.0.1: npm audit reports no advisories for it, ws 7.5.13 or node-fetch 2.6.11
    - See DRAFTS D9 for the privacy default

- **2026-11-19** · `Note` · npm audit reports 110 vulnerable packages elsewhere in the dependency tree (not Discord related); not changed, worth a separate review

- **2026-11-19** · `Added` · Statistics page with an offline listening tracker
    - Migration16 adds a ListeningSession table (one row per time a song plays: path, snapshot of title/artists/album, start time, listened ms, counted-as-play). Additive only.
    - ListeningTrackerService records actual playing time (pauses excluded), saves every 15 s and when the app closes, drops sessions under 1 s, counts a play after half the song or 4 minutes
    - New Statistics tab (page 6): rolling periods (7/30/365 days, all time), listening time, plays, songs, albums, days with music, top 10 songs/albums/artists, listening history with 'Load more'
    - New settings showStatisticsPage (default on, toggle under Appearance > Pages) and statisticsSelectedPeriod; 14 new text keys in all 25 languages (English placeholder)
    - Everything stays in the local database. Open points in DRAFTS D10 (clearing history) and D11 (two kinds of play counts)

- **2026-11-19** · `Tooling` · check.sh --db runs repository specs against SQLite (src/app/data/repositories)

- **2026-11-19** · `Added` · Clear listening history button on the Statistics page, with a confirmation dialog (DRAFTS D10)
    - Deletes all ListeningSession rows only; the playing song keeps being recorded from that moment
    - 2 new text keys in all 25 languages (English placeholder)

- **2026-11-19** · `Note` · Dependency audit written to docs/dependency-audit.md: 110 vulnerable packages, 47 of them shipped in the app; nothing changed yet

- **2026-11-19** · `Changed` · Security updates: fast-xml-parser 4.3.2 -> 4.5.7 (removes the only critical issue in the app) and moment 2.29.4 -> 2.31.0
    - jimp 1.6.1 was tried and reverted: it does not fix its advisories (zod 3) and broke the artwork tests (ESM-only file-type 21). Details in docs/dependency-audit.md
    - Full test run: everything passes except the pre-existing contact-information.spec.ts failure

- **2026-11-19** · `Fixed` · contact-information.spec.ts expected the old website URLs; updated to the URLs the code uses since 'Update website'
    - The full test suite is now green (319 suites), which the CI build workflows require before they build

- **2026-11-19** · `Added` · docs/dependency-upgrade-plan.md: phased plan to fix all remaining vulnerable dependencies, with test gates, a smoke test and rollback rules
    - Found and documented an urgent risk: the Last.fm artist biography is inserted as HTML while the window has full Node access

- **2026-11-19** · `Note` · Built Linux packages in the container from commit dd7a88d: release/Dopamine-3.0.12.AppImage (fuse3 runtime) and release/Dopamine-3.0.12.deb
    - Same steps as the CI Linux job, but rpm/pacman/snap skipped (tools not available) and electron-builder's native rebuild turned off (-c.npmRebuild=false)
    - Reason: the network here blocks www.electronjs.org (Electron headers), needed only to compile register-scheme, an optional discord-rpc module that is never loaded under Electron. better-sqlite3 was rebuilt for Electron 38.8.6 and verified
    - Smoke test: AppImage starts on a virtual display, shows the welcome screen, creates a database at version 16 with the CUE columns and ListeningSession table

- **2026-11-19** · `Fixed` · appimagetool-x86_64.AppImage (15 MB build tool) was committed by accident in 114d3e7 and removed again; now in .gitignore, and save.sh refuses files over 5 MB
    - The binary is still in the branch history unless that commit is rewritten (your decision)

- **2026-11-19** · `Changed` · Discord status now reads 'Listening to <artist>' instead of 'Listening to Dopamine' (status_display_type = 1)
    - patch-discord-rpc.js now also passes status_display_type; each field is patched on its own so existing installs pick it up on the next npm install
    - Field values checked against discord-api-types (StatusDisplayType: Name 0, State 1, Details 2); discord.com itself is not reachable from the build container

- **2026-11-19** · `Added` · Parametric equalizer engine (UI follows)
    - parametric-equalizer.ts: bands (peak, low/high shelf, low/high-pass, notch), limits, AutoEQ / Equalizer APO import and export, response curve
    - AudioEqualizer now builds input -> preamp -> N filters -> output; graphic mode is the same 10 filters as before; value changes update the existing nodes (no clicks)
    - EqualizerService: graphic/parametric mode, parametric profile saved in settings (audioEqualizerMode, audioEqualizerParametricProfile), add/remove/edit bands, preamp, prevent clipping
    - Low-pass/high-pass Q is converted to dB for Web Audio; shelves use Web Audio's fixed slope (about Q 0.71)

- **2026-11-19** · `Tooling` · scripts/dev/eq-harness/run.js compares the drawn response curve with Chromium's real BiquadFilterNodes (exact match) and checks the audio level through the filters

- **2026-11-19** · `Added` · Parametric equalizer UI (Settings: equalizer dialog > Parametric)
    - Graphic | Parametric switch; each mode keeps its own settings; the dialog widens to 760 px in parametric mode only
    - Response curve with draggable band handles (drag: frequency and gain, scroll: Q), band table (on/off, type, frequency, gain, Q, remove), preamp, clipping warning with 'Prevent clipping'
    - Import and export of AutoEQ ParametricEQ.txt / Equalizer APO files; DesktopBase save/open dialogs accept file type filters (default unchanged: images)
    - 24 new text keys in all 25 languages (English placeholder)
    - Checked in the real app (Electron, Playwright): both modes render, dragging a handle updates the band and the saved settings

- **2026-11-19** · `Tooling` · scripts/dev/app-screenshots.js launches the built app with a fresh profile and screenshots the equalizer (both modes) and the Statistics page

- **2026-11-19** · `Added` · Import of AutoEQ GraphicEQ files (fitted to the 10-band graphic equalizer)
    - graphic-eq.ts: parses 'GraphicEQ: f g; ...', least-squares fit of the 10 graphic gains taking band overlap into account, reports average (RMS) and largest deviation
    - One Import button in the dialog (both modes) detects the format: parametric filters -> parametric mode, GraphicEQ -> graphic mode; a successful import also turns the equalizer on
    - Export writes the current mode: GraphicEQ.txt (the graphic equalizer's real response at 127 AutoEQ-style frequencies) or ParametricEQ.txt
    - Checked with the real QCY H3 Pro AutoEQ files (kept as test data): ParametricEQ imports exactly; GraphicEQ fits within 1.4 dB on average, 4.9 dB at most (narrow 3.9 kHz peak)
    - Verified in the running app (Playwright, native file dialog stubbed in the main process)

- **2026-11-19** · `Added` · Fade on pause, resume and stop (Settings > Behavior > Fade on pause)
    - Off by default. One duration (1 ms to 60 s), plus an optional separate fade-in duration
    - Pause shows at once; the audio fades out and then pauses. Resume fades in from silence; pressing play during a fade-out turns it around from the current level. User stop (tray, media keys) fades out too
    - A new track, skipping, or the end of the queue always restores full volume and cancels a pending fade
    - Implemented as a fade gain at the start of the equalizer chain (all three players), exponential ramp (even in dB), cancelAndHoldAtTime for reversals
    - Checked in real Chromium (eq-harness): -20 dB a quarter in, -40 dB half way, ends in silence, no jump when reversed half way, 1 ms works
    - 7 new text keys in all 25 languages (English placeholder)

- **2026-11-19** · `Fixed` · Album cover missing (or stale) on the lock screen and OS media controls
    - Found with a private D-Bus session and the real app (MPRIS, what GNOME/KDE lock screens read): Electron's media session only shows data URLs (file:// covers are never loaded) and silently skips large covers (a 3000x3000 scan was ignored); a failed or missing cover leaves the previous song's cover in place
    - MediaSessionService now sends a cover made for this: embedded/folder cover, else the cached cover file read from disk, resized to at most 512x512 JPEG, as a data URL (MetadataService.createMediaSessionImageUrlAsync)
    - Songs without a cover show the Dopamine logo (new asset src/assets/images/media-session-placeholder.png), since the old cover cannot be cleared otherwise
    - Title/artist/album are set at once, the cover follows; a slow cover of an older song can no longer overwrite a newer one
    - Verified over MPRIS: a 6.9 MB embedded cover now shows; after Next to a song without cover the logo shows
    - Not verified: the Windows/macOS media controls (same Chromium media session code, likely to benefit too)

- **2026-11-19** · `Tooling` · scripts/dev/mpris-probe.sh and mpris-cover-check.js read what the app publishes to the Linux desktop over D-Bus

- **2026-11-19** · `Changed` · Release 3.1.0-apolox.1 prepared
    - Version 3.1.0 with versionSuffix apolox.1 (installers: Dopamine-3.1.0-apolox.1.*); CHANGELOG.md section for it
    - Update check and download link point to ApoloxDragon/dopamine (ProductInformation.releasesOwner)
    - VersionComparer: custom build lines (apolox.N) now compare correctly (3.1.0-apolox.1 < 3.1.0-apolox.2 < 3.2.0-apolox.1); official preview/rc rules unchanged
    - .github/workflows/release.yml: on a pushed v* tag builds all platforms (same jobs as nightly) and creates a DRAFT release with installers, SHA256SUMS.txt and the change log section; refuses a tag that does not match the app version; manual runs can publish at once

- **2026-11-19** · `Changed` · Version is now 3.1.0-apolox (tag v3.1.0-apolox); version comparison handles the suffix without an iteration

- **2026-11-19** · `Added` · Links to both the original Dopamine and this version
    - About page: 'About this version' section with this version's repository, its downloads, and the original Dopamine repository (the original author's contact links stay)
    - README: note at the top with the same links and a short list of what this version adds
    - 5 new text keys in all 25 languages (English placeholder)

- **2026-11-19** · `Tooling` · Security tooling
    - scripts/dev/vuln-report.js: compact npm audit report per vulnerable package (app or dev, fix within the compatible range or major, which direct dependencies pull it in); --write-baseline / --check for new critical/high advisories
    - scripts/dev/audit-baseline.json: the 139 known critical/high advisories as of today
    - scripts/dev/try-fix.sh: after a dependency change, runs install, unit tests, database tests, production build and the advisory check, printing PASS/FAIL per step

- **2026-11-19** · `Changed` · CI workflows (nightly, merge, release): faster and safer
    - actions/checkout v2 -> v4 and actions/setup-node @master (unpinned branch) -> v4
    - Removed the third-party notiz-dev/github-action-json-property steps (12): their output was never used
    - npm install -> npm ci (exact lockfile install) with the npm download cache; Electron and electron-builder downloads cached per lockfile

- **2026-11-19** · `Fixed` · Security: 40 critical/high advisories fixed with npm overrides kept within compatible versions
    - piscina ^4.9.4 (critical), follow-redirects ^1.16.2 (in the app), joi, js-yaml, node-forge, picomatch, postcss, minimatch 3.x, tmp 0.2.x
    - npm audit: critical 2 -> 1, high 64 -> 57; all gates pass (unit and database tests, production build); baseline updated

- **2026-11-19** · `Fixed` · Security: last critical advisory fixed (tar 6 -> 7 for Angular CLI's pacote/cacache/node-gyp)
    - npm did not re-resolve the locked nested tar 6 copies after adding the override; their lockfile entries were removed so npm resolved them again (a known npm limitation)
    - Checked: Angular CLI's pacote downloads and extracts a real package with tar 7; npm ci accepts the lockfile; all gates pass
    - npm audit: critical 0 (was 2), high 50 (was 64)

- **2026-11-19** · `Fixed` · Security: more advisories fixed (critical 0, high 64 -> 41 packages; 164 -> 77 advisories in total, none new)
    - Overrides (nested where npm needs it): serialize-javascript 7, webpack-dev-middleware 7 (also under webpack-dev-server), vite 6, pacote 21 + sigstore 4 (Angular CLI), tmp 0.2 (external-editor), @babel/runtime, ajv
    - Checked at the tools that use them: production build, ng serve, ng update, external-editor temp files; nx 22 tried and reverted (breaks the ESLint builder)

- **2026-11-19** · `Fixed` · AppImage folders were owner-only (0700) after the fuse3 repackaging; other users could get 'Permission denied' (also in CI release builds)
    - scripts/repackage-appimage-fuse3.sh now runs chmod -R a+rX before repackaging, as appimagetool recommends; verified: 0 warnings, all folders 0755

- **2026-11-19** · `Fixed` · Discord progress bar missing: start/end times are now sent in milliseconds (Discord's unit), and the end time falls back to the track length when the player does not know it yet

- **2026-11-19** · `Changed` · Faster builds and checks
    - Unit tests use the available cores (51 s -> 20 s locally, stable over repeated runs)
    - Angular build cache enabled on CI for nightly and merge builds (66 s -> 21 s when warm); release builds always build from scratch
    - New workflow pull-request.yml: unit tests and the advisory check on every pull request and push to apolox-master, advisory check weekly
    - Release workflow can rerun: it updates an existing draft release (replaces installers and notes) and refuses to change a published one

- **2026-11-19** · `Tooling` · apply-overrides.js (applies and verifies npm overrides), build-linux.sh (fast local Linux build), lint gate in try-fix.sh (baseline 114 pre-existing errors)

- **2026-11-19** · `Changed` · Version 3.2.0-apolox (security fixes, AppImage and Discord fixes); update check accepts capitalized tags (V3.1.0-Apolox)

- **2026-11-19** · `Tooling` · Release installers: copy workflow and AppImage permission check
    - New workflow release-copy-installers.yml (run by hand): copies Dopamine-* installers from one release (a draft is fine) to another, repackages AppImages with the permission fix, rewrites SHA256SUMS.txt; title and notes of the target are kept
    - scripts/check-appimage-permissions.sh: fails when anything inside an AppImage is not usable by other users; runs at the end of repackage-appimage-fuse3.sh, so every CI build checks it (squashfs-tools added to the Linux jobs)

- **2026-11-19** · `Fixed` · CUE: loose FILE name match and trimmed titles, from a user's real sheets
    - '13. Molested,Digested.flac' finds '13. Molested, Digested.flac' (letters and digits compared, only when exactly one file matches); exact matches still win
    - Quoted titles keep no leading/trailing spaces (EAC sheet with TITLE " High Wood..."); new cue-sheet-reader.spec.js with three real sheets in test-data/cue

- **2026-11-19** · `Note` · User report: a CUE track of a FLAC album fails to load in the installed 3.1.0 (media element error after 15 ms)
    - Not reproduced: plain, 24-bit/96 kHz, ID3-prefixed, embedded-cuesheet, large-picture and Ogg FLAC all load in Electron 38 through the same file:// URL; the user's three sheets parse correctly
    - The error log now includes the media error code and message; waiting for the file's details from the user

- **2026-11-19** · `Tooling` · Real-music playback checks: scripts/dev/playback-harness/real-music.js
    - Builds a CD-style album (FLAC + CUE, tracks on whole cue frames) from given recordings, plays it in headless Chromium through the real LegacyAudioPlayer and AudioEqualizer, records the output on the audio thread (AudioWorklet) and compares it sample by sample with the album
    - Checks: every track boundary and a boundary inside loud music (output equals the album: max difference 0.00001, no skipped or repeated audio), fade out/in (even 2.2-2.6 dB per 23 ms, silent between, exactly back to full level), graphic equalizer (measured change per band within 0.5 dB of Chromium's filter response), plus a self-test that a 50 ms skip is detected (measured 49.9 ms)
    - Recordings used: Musopen, Albinoni Oboe Concerto Op. 9 No. 2, three movements, CC0 (commons.wikimedia.org, 'Albinoni, Concerto for Oboe and Strings No. 2 in D minor, Op. 9'); not committed (12 MB)
    - First version recorded with a ScriptProcessorNode, which dropped 128-frame blocks whenever the page was busy; the AudioWorklet recorder has none

- **2026-11-19** · `Note` · A real 1896 FLAC (96 kHz, 16-bit, from the user) plays in Electron 38 and indexes normally; its embedded title tag is from another song (file's own tags)

- **2026-11-19** · `Tooling` · Effort and usage guard: CLAUDE.md rules and a UserPromptSubmit hook (scripts/dev/effort-check.js) that flags high-effort prompts
    - Skip per prompt with #high or #medium; edit the pattern list at the top of the script

- **2026-11-19** · `Note` · Real-music checks also pass on 5 public-domain FLAC transfers (Schubert, Winterreise 1-5, 44.1 kHz/16-bit, 16.5 min album): 4 boundaries + mid-music cut exact, fade even, EQ within 1 dB

- **2026-11-19** · `Note` · Found why the user's CUE album does not play: its FLAC cover has an empty MIME type, which Chromium's FFmpeg refuses (see DRAFTS D12)
    - Reproduced with a 30 MB sample of the real file and with an empty-MIME cover added to a good FLAC; a metaflac re-import fixes it losslessly

- **2026-11-19** · `Fixed` · CUE albums whose FLAC cover has no MIME type now play (draft D12, option 2)
    - main/audio-protocol.js: dopamine-audio:// streams the file with PICTURE blocks hidden (type byte -> PADDING, same offsets, ranges); LegacyAudioPlayer falls back to it for CUE tracks on media error 4
    - Checked: audio-protocol.spec.js (24 tests), path-utils.spec.ts, electron-fallback.js in real Electron with the user's sample (plays, seeks; good files keep file://); unit tests 3367 pass
    - Follow-up D13: normal tracks with such covers fail in all three players (also upstream)

- **2026-11-19** · `Changed` · Version 3.2.1-apolox (CUE fix for FLAC covers without a MIME type); 3.2.0 was not released on its own

- **2026-11-19** · `Fixed` · Listening statistics lost songs played during indexing ('database is locked' in the user's 3.2.0 log)
    - ListeningTrackerService keeps sessions it could not create or finish and writes them at the next save; warns once per failure period; 5 new specs
    - Draft D14: WAL journal mode as the root fix (needs a decision)

- **2026-11-19** · `Changed` · Database in WAL journal mode (draft D14, approved): the window no longer blocks or fails while the indexer writes
    - Both DatabaseFactory classes set journal_mode=WAL on open; scripts/dev/db-lock-check.js: default mode 1 window write in 4 s (blocked 4 s), WAL 58 writes, none failed, longest 28 ms

- **2026-11-19** · `Added` · Detailed statistics (3.2.2, opt-in): skips/completion, heard parts, when you listen, streaks, first/last played
    - Data: Migration17 (EndReason, FurthestPositionMs, ListeningSegment); recording: ListeningDetailRecorder in ListeningTrackerService; page: cards with icons, completion ring, ranked lists with share lines, heatmap with legend, bar chart, chips and heard-part strips; theme variables only (dark and light checked in the real app)
    - Tests incl. break-it cases and a seeded chaos test; unit 3415, database 46; tools: i18n-add.js, seed-statistics.js, SEED_STATISTICS/LIGHT for app-screenshots.js

- **2026-11-19** · `Note` · Android plan written as a draft (docs/android-plan.md, D15), on hold; leaning towards forking an existing FOSS Android player

- **2026-11-19** · `Fixed` · Fade out cut instead of fading after any earlier fade in
    - Cause: the exponential ramp started at the previous timeline event (the end of the last fade in, possibly minutes ago). Fix: always setValueAtTime(current, now) first. New eq-harness check reproduces it (-50 dB 10 ms into a 500 ms fade before, -1.6 dB after).

- **2026-11-19** · `Added` · Discord cover for split-disc albums
    - DiscordAlbumArtResolver keys the cache on the title without the disc part and falls back to it on Last.fm when the exact title has no cover. Regexes are bounded (a break-it test caught quadratic backtracking).

- **2026-11-19** · `Tooling` · Torture specs ("a tester walks into a bar") for CUE, the audio protocol, fades, equalizer imports and Discord
    - cue.torture.spec.js, audio-protocol.torture.spec.js, equalizer.torture.spec.ts, discord-api.torture.spec.ts (in src/ because main/api/discord/*.js is generated and ignored), plus fade torture cases in playback.service.spec.ts. Each also checks the ordinary case still works.

- **2026-11-19** · `Fixed` · What the torture specs found
    - CUE: duplicate/negative/1e5/30-digit track numbers (now unique, next free number), UTF-16 BE with an odd byte threw, ranges for unknown durations were NaN, ranges past the file end, zero-length tracks, quadratic numbering, 2 GB .cue read whole (now 10 MB limit), CueTrackPath.parse threw on non-strings and accepted unsafe integers.
    - Fades: a failed or throwing fadeAsync lost the pause/stop and left the volume at 0 on resume. Discord: non-string/blank text, surrogate pairs cut at 128, Infinity/string timestamps, non-https cover keys, setActivity throwing.
    - Audio protocol and equalizer imports: no failures (43 + 35 cases).

- **2026-11-19** · `Fixed` · Found by checking the owner's real library (database, log, settings, file list)
    - Database healthy (integrity ok, WAL, v17, 1938 tracks, 1041 CUE tracks). 3.2.2 sessions in the log are clean: no 'database is locked', no CUE load failures, so the 3.2.1 fixes hold.
    - Fixed: CUE trackCount per FILE instead of per sheet (Black Sabbath vinyl: 'N of 1'); ALAC m4a bit rate 0 (estimated from size/length); covers in Artwork/Scans/Covers subfolders (4 Black Sabbath albums had none).
    - Drafted: D16 clipping warning (preamp 0 with +12 dB band), D17 merging (CD1)/(CD2) albums, D18 duplicate Veleno sheet in Scans/.

- **2026-11-19** · `Fixed` · Real-SQLite torture spec (database.torture.spec.ts, built by the app's own DatabaseMigrator)
    - Found: NUL in a tag broke queries (now char(0)); >1000 OR conditions hit SQLite's depth limit (balanced tree); Infinity in smart playlist rules; LIKE wildcards % and _ in names; LIMIT 1.5/1e21.
    - electron-jest.js never passed on Jest's exit code (failures looked green); fixed, and the database tests now run in the Linux CI job.

- **2026-11-19** · `Note` · Version 3.3.0-apolox

- **2026-11-19** · `Fixed` · Total file size counted CUE album files once per track
    - Owner's library: 173.9 GB counted for CUE tracks whose 140 album files are 33.7 GB. TrackModels now counts each audio file once (the stored FileSize stays the whole file: TrackVerifier compares it with the file on disk).

- **2026-11-19** · `Note` · Plans: docs/3.4.0-plan.md (everything up to date) and D19 (album details from a dopamine.json file)
    - npm outdated: 47 direct packages a major behind (Angular 16→22, Electron 38→45, TypeScript 4.9, RxJS 6). npm audit: 88 advisories (high 41, critical 0).

- **2026-11-20** · `Note` · Plan for following official Dopamine: docs/upstream-sync-plan.md, tool scripts/dev/upstream-diff.sh
    - master stays an exact copy of upstream; each upstream release is merged through a sync/upstream-<version> branch. Biggest risk: migration numbers (ours are 15-17); upstream's new ones get the next free numbers and must be safe to re-run.

- **2026-11-20** · `Tooling` · Release notes: change log section + GitHub's generated notes (pull requests, contributors, full changelog link)
    - scripts/release-notes.js combines them; release.yml asks GitHub for its notes since the last published release. If that fails the change log alone is used, so a release never fails because of the notes.

- **2026-11-20** · `Tooling` · Release notes in the fork's own format
    - release-notes.js now writes one page: What's Changed, intro, New / Changed / Fixed / Good to know from CHANGELOG.md (written in plain words, rule in CLAUDE.md), then only the pull request lines and the Full Changelog link from GitHub's generated notes. 3.3.0 and Unreleased entries rewritten in plain words.

- **2026-11-20** · `Added` · Fast refresh and Full refresh buttons (Settings, Collection)
    - The manual 'Refresh now' was already a full refresh (task 'always', forceUpdateExistingTracks=true); only the startup refresh is fast, and it first guesses with isCollectionOutdatedAsync. New task 'fast' runs indexTracksAsync(false) without guessing. The planned migration to re-read affected tracks was dropped: a full refresh does it.

- **2026-11-20** · `Tooling` · tools/alac-to-flac: bit-perfect ALAC to FLAC converter with a curses interface
    - ffmpeg converts (tags, cover, bit depth kept); every file is verified by SHA-256 of the decoded samples at s32 (a 16-bit check would miss 24-bit differences; a test flips the lowest 24-bit bit). Written to a temp name, renamed only after verification; originals kept, moved or deleted only after it. AAC skipped.
    - Tests: 25 (unittest, real files from ffmpeg). Driving the interface in a pty found a real bug: prompts used the main loop's 150 ms input timeout, so every y/n answer was read as no.

- **2026-11-20** · `Fixed` · alac2flac: always opens the text interface, starting with a folder browser
    - Started without a folder (or in one without .m4a files) it quit with 'No .m4a files found'. Now: browser (enter/←, s search here, g type a path), search runs in the background, b goes back from the file list. Batch mode only with --yes/--dry-run or without a terminal.

- **2026-11-20** · `Added` · alac2flac: output folder and originals folder picked in the folder browser
    - o opens the browser for the output folder (Use this folder / Next to the originals / m new folder); r -> move does the same for the originals. The music folder itself is refused for originals and means 'next to the originals' for output; a folder inside the music folder gets a warning (Dopamine would see both). Long paths show their end.

- **2026-11-20** · `Added` · alac2flac: sort into Artist/Album (Year)/NN Title.flac from the tags (l key, --layout tags)
    - Needs an output folder (asked for in the browser; cancelling switches back). Names are made safe: no path separators or '..', Windows-reserved names and characters, 180-byte limit cut on a character. Targets are planned before converting so equal names get (2), (3) (case-insensitive).
    - Torture tests found: Arabic-Indic and superscript digits passed isdigit() as track numbers; 'com1.txt' is still reserved on Windows. Both fixed.

- **2026-11-20** · `Changed` · alac2flac: Linux only for now; tag layout is Artist/Year - Album/NN Title.flac
    - Names only lose what Linux forbids (/, control characters); Windows rules removed until a cross-platform version.

- **2026-11-24** · `Fixed` · Offline network folders no longer empty the collection (LAN, part 1)
    - TrackRemover deleted every song whose file was not found, so an offline share or unplugged drive removed the whole folder from the database (play counts, ratings, likes; ListeningSession survives). New FolderReachability: one readdir per collection folder per refresh; unreachable when it cannot be listed, or empty while it has songs (unmounted share on Linux). TrackRemover and TrackUpdater skip songs there (also avoids a network timeout per song).
    - Spec folder-reachability.spec.js: offline/timeout/EACCES/missing, empty mount point, /music vs /music2, Windows case and slashes, UNC and mapped drives, CUE tracks, nested folders, broken folder list, 100k songs, real temp folders, remover and updater integration.

- **2026-11-24** · `Added` · LAN part 2: offline notice, skip unreachable songs, add a network folder by path
    - Worker posts foldersUnreachable (FolderReachability); IndexingService shows it after the refresh ends (the end of a refresh dismisses notices). PlaybackService: on a playback failure, if the song's audio file does not exist, notify and play next instead of the dialog; 10 quick misses in a row stop playback. AddFolderComponent: 'Add a network folder' (input dialog), NetworkFolderPath refuses URLs (smb://) and relative paths, strips quotes and trailing separators; unreachable paths need a confirmation.

- **2026-11-24** · `Added` · Like / dislike for songs (thumbs), replacing the heart
    - Same storage (Track.Love: 1 like, -1 dislike, 0 none; the heart already cycled through -1 as a 'broken heart'). Two buttons, each toggles its own state; Last.fm 'love' only for a like. showLove now defaults to true (new installs and users who never changed it). Not checked visually (screenshot tool has no songs).

- **2026-11-24** · `Added` · Sleep timer
    - SleepTimerService (presets, custom, +15, end of song, 24 h cap, re-checks after a late timer e.g. sleep); stops with PlaybackService.stopPlayback(10000) (new optional fade length). End of song: PlaybackService.stopAfterCurrentTrack, checked when a song finishes and in the gapless preloaded path (the next song is stopped at once). Moon button with countdown in the collection playback pane.

- **2026-11-24** · `Added` · Recently added / recently played album rows
    - AlbumShelvesComponent above the album browser (12 each, from AlbumModel dateAdded / dateLastPlayed; albums without a date left out). Click selects through AlbumsAlbumsPersister, double-click plays. Folded state in the new setting showAlbumShelves (default open).

- **2026-11-24** · `Added` · Smart shuffle
    - SmartShuffler: weighted random order (Efraimidis-Spirakis; like x3, rating 4-5 x2, 1-2 x0.5, skip ratio), disliked songs last, then a spread-out pass (look-ahead 8; when one artist has more left than all others, it is spread first). Queue uses it when the new setting useSmartShuffle is on.

- **2026-11-25** · `Tooling` · Nightly builds: no schedule any more (run by hand)
    - GitHub disabled workflows on the fork to reduce wasted compute; nightly.yml built every platform every night. pull-request.yml keeps its light weekly advisory check.
- **2026-11-24** · `Added` · Continuous play (3.3.2)
    - ContinuousPlay.pick: weighted random (0.2 base, +3 same artist, +2 same genre, +1 within 5 years of the last 10 songs, +2 liked, +1 rated 4-5), never disliked or already queued, each path once. PlaybackService adds 10 when the queue ends (not with repeat all), marks them (continuousPlayPaths, accent line in the queue), and plays the first. Setting useContinuousPlay (off).

- **2026-11-24** · `Added` · dopamine.json album details (D19, 3.3.2)
    - AlbumDetails (worker): one read per folder per refresh, 64 KB limit, strict fields (albumTitle, albumArtist, genre, year 1000-9999, discNumber/discCount 1-999, discNumber <= discCount), BOM accepted, bad values ignored and logged. TrackFiller applies it after tags and the cue sheet (new album key). Its mtime is part of dateFileModified in TrackFiller, TrackVerifier and IndexablePathFetcher, so editing it re-reads the folder.

- **2026-11-24** · `Added` · Year in review (3.3.2)
    - StatisticsService.getYearInReview (since 1 January, local): summary, top 5 lists, mostPlayedDay (ties to the earlier day, garbage ignored), longest streak counting only this year's days, first listen (reduce, not Math.min spread: 300 000 plays tested). Card section on the Statistics page, 'so far' before December. Not done: first song title (needs a new query) and saving as an image.

- **2026-11-24** · `Added` · Album and artist like/dislike (3.3.2, migration 18)
    - Migration18 adds table Liked (Kind, Key, Value, LikedAtMs; PK Kind+Key); nothing existing changes. LikedRepository (upsert / delete on 0), LikeService (cached, artist keys lower case, failures logged and the old value kept). Context menu items in the album and artist browsers, 'Liked albums' shelf row (memoised filter). SmartShuffler and ContinuousPlay take an isDisliked predicate fed by LikeService. Real-SQLite spec: migrates to 18, hostile keys kept exactly.

- **2026-11-25** · `Changed` · Input dialogs can explain what to type
    - InputData/showInputDialogAsync take an optional description (shown above the field, pre-line) and icon; the field is full width. Used by 'Add a network folder' (Windows/Linux paths, smb:// not openable) and the sleep timer's custom time; placeholders shortened in all languages.

- **2026-11-25** · `Added` · Network drives in 'Add a network folder' (opt-in), smb:// addresses
    - NetworkDrives (renderer, Linux): GNOME gvfs (/run/user/<uid>/gvfs/smb-share:server=…,share=…), KDE kio-fuse, and cifs/nfs/sshfs/davfs from /proc/mounts (octal escapes decoded); each path once. smb://host/share/path -> the gvfs folder (case of server/share lowered like gvfs; .. and NUL refused). NetworkDrivesService: only with the new setting lookForNetworkDrives (off); guest connect via execFile('gio', ['mount','--anonymous', smb://host/share]) only after a confirmation. New NetworkFolderDialog lists drives (picker opens inside one: showSelectFolderDialogAsync got defaultPath) or takes a typed path/smb:// address.

- **2026-11-25** · `Note` · 3.3.3-apolox: network drives (PR 15)
    - 3.3.2 changelog section finalized; the network drives entry moved to a new 3.3.3 section; version 3.3.3.

- **2026-11-25** · `Added` · 3.3.3: search box in Settings
    - settings-search/: static index of 42 sections (Settings, Manage collection, equalizer) with label keys and English search words; titles got data-settings-section anchors; spec keeps the index in sync with the templates
    - Matching: every typed word must appear (accent/case-insensitive) in the translated title, labels or the words; Manage collection jumps go through SettingsJump; 2 new i18n keys in 25 languages; app-screenshots.js now shows the search

- **2026-11-26** · `Added` · 3.3.4: network share under another name, reconnect, song cache
    - NetworkDrives.sharePathOf/findShareRoots/findMovedShare/describeMissing/smbUrlOf; PathRelocationRepository moves stored paths in one transaction (11 columns); NetworkShareGuardService: relocate at startup (before the queue is restored), optional gio mount at startup, ask/connect at play time (PlaybackService.skipIfUnreachableAsync, TrackModel.relocate for the queue)
    - SongCache (worker): <folder>/Dopamine/cache.json.gz, used when size+mtime match, wraps FileMetadataFactory for TrackFiller only, saved after indexing and pruned to the DB's songs; settings useSongCache (on) and reconnectNetworkDrives (off); index-sandbox.js --song-cache --full. See D20.

- **2026-11-26** · `Changed` · 3.3.4: a broken song cache is deleted and rebuilt
    - Too big / not gzip / not JSON / unknown version -> deleted; I/O errors (EIO, EACCES) leave it. Rebuilt by the next refresh that reads songs (Full refresh: all).

- **2026-11-26** · `Changed` · 3.3.4: song cache deletes and writes only its own file
    - safeUnlink: name allow-list, lstat regular file, real (non-link) Dopamine folder, unlinkSync only; reads ignore links; temp file random name + 'wx'; tests with planted symlinks, a folder named like the cache, a symlinked Dopamine folder.

- **2026-11-26** · `Added` · 3.3.4: nicknames for network drives
    - NetworkDriveNicknames (settings JSON keyed by host/share, so it survives a renamed gvfs folder); pencil in the folder list, used in the network-drives list and the connect question.

- **2026-11-27** · `Note` · Project overview: docs/PROJECT-OVERVIEW.md; upstream checked (3 commits since 19bd0ab8: patches/ folder, node-taglib-sharp ^1.0.5)
    - Claude branches collapsed into claude/beautiful-faraday-hdjqhv (everything from PRs 1-19).

- **2026-11-28** · `Fixed` · 3.3.4 review: Cancel in text dialogs really cancels; nicknames can be removed
    - showInputDialogOrCancelAsync + InputData.allowEmpty; the rest of the review is listed in PROJECT-OVERVIEW.md section 8.

- **2026-11-28** · `Changed` · 3.3.4: quicker tab switches
    - longListLoadDelayMilliseconds 500 -> 100, shortListLoadDelayMilliseconds 50 -> 0 (data loads in <20 ms per the owner's log). Keeping tabs alive is listed in PROJECT-OVERVIEW section 8.

- **2026-11-28** · `Tooling` · Workflow: apolox-dev for development, apolox-master for releases; dev builds
    - apoloxChannel in package.json (dev unless release.yml sets release); DevBuild.isActive gates the startup warning, About label, developer options (extra logging: Logger.debug, worker flag). Safeguards: check-release-channel.js before and after building, release only from apolox-master, tests. docs/dev-builds.md.

- **2026-11-28** · `Note` · Plan: sync between your own Dopamine installs (D21, 3.5)
    - Local network only, peer to peer, flexible for power users; stronger devices take the heavy jobs (song cache, scans, hashes, covers).

- **2026-12-01** · `Fixed` · Merge of everything into apolox-master: gates green
    - cross-spawn 6.0.6/7.0.6 -> 6.0.10/7.1.2 (npm overrides; build tools only, critical Windows advisories 1250822/1250823 published since the last check); 4 lint errors from 3.3.4 fixed (nickname regex written with escapes, String(userId)); audit baseline updated (glob fixed). try-fix.sh: all gates pass.

- **2026-12-22** · `Changed` · 3.4.0: upstream 3.0.13 merged (Angular 21, Electron 43, RxJS 7, Jest 30, music-metadata, native Discord client)
    - 34 conflicts; upstream's own bugs fixed on the way (27 template errors, song table click, Discord seconds). Details and traps for next time: PROJECT-OVERVIEW.md section 4.
    - Checked with: try-fix.sh, 11 CUE scenarios, eq and playback harnesses, app-smoke.js (new), app-screenshots.js, deb build.

- **2026-12-22** · `Fixed` · 3.4.0: overview to-dos and bugs found with the real app
    - Song cache reader version; share check in the background (3 s, once per share); no stat for uncached songs; Spanish complete; album rows show albums without cover (emptyImage is truthy); Folders page hides the app's own Dopamine folder; search box styles loaded where used.

- **2026-12-22** · `Fixed` · 3.4.0 review after the merge: songs hidden by a sleeping server, lyrics of the wrong song, Windows cache paths, release-mode test
    - TrackFiller rethrows system errors; failed songs retried; ReplayGain refresh skips unreachable folders; no .lrc for CUE; LRCLIB title/instrumental/length checks; synced lyrics in LyricsCache; F5 = fast refresh; Ctrl+F in Settings.
    - docs/SESSION-NOTES.md: starting point for new sessions.

- **2026-12-22** · `Changed` · CI: merge builds for Linux only, no weekly check
    - GitHub most likely turned Actions off on the fork for compute use (28 h in a month, 15 h of it merge builds on every platform). Arch, Mac and Windows: Nightly builds by hand, or a release.

- **2026-12-22** · `Fixed` · npm ci failed on CI (tar 8 with node-gyp 12)
    - "extract needs input or file" while unpacking the Node headers; not seen in sessions (install scripts skipped, headers cached). node-gyp pinned to 13, try-fix.sh has a clean-install step.

- **2026-12-22** · `Fixed` · Nightly builds: checksum step
    - The merge kept both ways of passing the Windows installer (ours: separate upload, upstream's: unpack the .7z), so 7z asked to overwrite and aborted. Upstream's way kept.

- **2026-12-22** · `Changed` · Merged upstream 4cb094f5 (search box colours on now playing and highlight)
    - They moved search-box.component.scss to src/css/search-box.scss; the queue and the Settings search no longer load the old file. Work happens directly on apolox-dev from now on.

- **2026-12-22** · `Added` · 3.4.0-apolox released
    - Run 51021874628: the ARM Mac job found no machine at first, rerun published it. app-smoke.js can run a packaged app (DOPAMINE_APP); the published deb passes.

- **2026-12-23** · `Changed` · Merged upstream up to 1fb6d52f (3.0.14)
    - 11 conflicts. Kept ours for Discord (status shows the artist via status_display_type; their activity name is supported by the client but not sent). Songs table: both sides added 'settings', ours removed. New crossfade-audio-player.spec.ts; Spanish leftovers translated, with a test.

- **2026-12-23** · `Security` · cheerio and node-html-parser removed
    - New domutils advisories (GHSA-42h4-gpjh-8xhf, GHSA-67qx-9g9r-35qr) without a fix for version 3. AZLyrics uses DOMParser; same result on a real page. In the app: 15 -> 6 vulnerable packages, high 7 -> 0.

- **2026-12-28** · `Fixed` · Data-loss and security round for 3.4.1, by agents at high effort, reviewed
    - Playlist deletes/overwrites, CUE in playlists, smart playlist rules, encodings, SchemaRepairer for official 3.1.0 databases, installer folder, crossfade failures, https only, keys out of the log. docs/SECURE-CODING.md.
