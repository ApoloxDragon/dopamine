# Merging official Dopamine 3.1.0 into apolox-dev: scouting report (2026-12-28)

**Made by an agent at medium effort. The database part (section 1) must be checked again at high effort before anyone builds on it.**

Base `1fb6d52f`, ours `apolox-dev`, theirs `upstream/master` (`f9771217`). 102 commits, 361 files, 32 conflicts; 79 non-i18n files changed on both sides.
Marks: **[run]** = executed, **[read]** = verified by reading code, **[unverified]** = not verified.

What was run: the migration simulation (better-sqlite3, in memory); a throw-away merge tree with `-X ours`, type checked and unit tested
in the scratchpad (now deleted). Its failures are largely artifacts of taking "ours" in half a conflict; only those that say something are used here.
Nothing was run on Windows, in the real app or with sound.
Raw output next to this file: `ngc.txt`, `j.txt` (jest), `sim.js`.

---

## 1. Database

### How the migrator chooses [read] `src/app/data/database-migrator.ts` (same logic on both sides)
- Reads `PRAGMA user_version`; runs, in ascending order, every migration with `id > user_version`. Only the number counts, never the contents.
- Highest id equal to or below the version: nothing runs (a newer database is accepted silently).
- Each migration is its own transaction and sets `user_version = id` inside it.
- **A failed migration is logged, rolled back, and the loop goes on.** The next one that succeeds raises the version above the failed one, which is then never tried again.
- Statements are plain SQL strings; there is no way to express "add column if missing", and SQLite has no `ADD COLUMN IF NOT EXISTS`.
- Called once, `app.component.ts:152`, before anything else uses the database. The worker never migrates.
- Both apps use the same name and app id, so the **same `Dopamine.db`**: replacing official with ours continues on its database.

### Results [run]
| Start | Then | version | CUE query | ExcludedFolder |
| --- | --- | --- | --- | --- |
| new | ours 1-18 + 19 `IF NOT EXISTS` | 19 | ok | ok |
| our 3.4.0 (18) | + 19 | 19 | ok | ok |
| official 3.0.x (14) | ours 15-18 + 19 | 19 | ok | ok |
| official 3.1.0 (15) | **our released 3.4.0** | 18 | **no such column: AudioPath** | ok |
| official 3.1.0 (15) | ours + 19, no repair | 19 | **no such column: AudioPath** | ok |
| official 3.1.0 (15) | ours + 19 + repair | 19 | ok | ok |
| ours at 19 | official 3.1.0 | 19 | ok | ok |
| official 3.1.0 (15) | 19 as plain `CREATE TABLE` | stays 18, error at every start | broken | ok |

- **Case (c) is broken today, with our released 3.4.0**: every track query names `t.AudioPath` (both query-parts files), so the library cannot load.
  People who already switched have version **18**, so "if version is 15" cannot find them. The check must look at the schema.
- Official 3.0.x (14) is fine: `migration14.ts` is identical on both sides.
- Ours at 18 going to official 3.1.0 lacks `ExcludedFolder`; from 19 on that is fine too.

### Proposal
1. Keep our 15 to 18 untouched. Discard their `migration15.ts`; add `migration19.ts` with
   `CREATE TABLE IF NOT EXISTS ExcludedFolder (ExcludedFolderID INTEGER PRIMARY KEY, FolderID INTEGER NOT NULL, Path TEXT NOT NULL UNIQUE);`
2. Add a schema repair at the end of `migrate()`, **every start, whatever the version says** (also when nothing was applied). In one `IMMEDIATE` transaction,
   from `PRAGMA table_info` and `sqlite_master`, add only what is missing:
   - `Track`: AudioPath TEXT, CuePath TEXT, CueStartMs INTEGER, CueEndMs INTEGER, index TrackAudioPathIndex
   - `ListeningSession` (with EndReason, FurthestPositionMs), `ListeningSegment`, `Liked`, their indexes; `ExcludedFolder`
   It only adds, never drops, renames or changes `user_version`. Fixed names in code, no outside text. On failure: log, roll back, tell the user.
   This also heals databases already at 18, databases where a migration was skipped by the rule above, and the next clash (official will use 16, 17, ...).
3. Stop the loop at the first failed migration instead of going on. Safe with (2), small, recommended.
4. Later official migrations: always renumber to our next number and write them idempotent.

Rejected: a version-only rule (misses databases at 18); renumbering ours (already on computers); changing our 15 (does not run at 15 or above).

Tests: the table above, plus "repair twice changes nothing", "play counts, ratings and likes survive", and "19 fails, then succeeds at the next start".

### Copies of the schema or queries to keep in step
| Where | Note |
| --- | --- |
| `src/app/data/query-parts.ts` | Merges by itself. Theirs adds `MIN(NULLIF(t.Path,'')) AS representativeTrackPath`: for CUE albums that is `album.flac|1` |
| `main/background-work/data/query-parts.js` | Not touched by theirs, no change needed |
| `main/background-work/data/track-repository.js` | `updateTrack` became `updateTracks` (batches of 100). Merged version **keeps our four CUE columns** [read] |
| `main/background-work/data/folder-repository.js` | New `getExcludedFolders`; deliberately **not caught** in `IndexablePathFetcher`, so a missing table stops all indexing |
| `src/app/data/repositories/track-repository.ts` | Own INSERT/UPDATE with CUE columns, merges by itself |
| `scripts/dev/db-sandbox.js` | Loads `migrationN.ts` by file name, position = version: needs file `migration19.ts`, no gaps. Does not run the repair |
| Hand-written `CREATE TABLE`s in specs | `indexing-worker.integration.spec.js` (theirs adds ExcludedFolder), `track-repository.spec.ts`, two artwork specs |

---

## 2. Data loss and security fixes in their range

"Ours" was checked in the release tag `v3.4.0-apolox`. Playlist, indexing, metadata and installer code did not change between it and `apolox-dev`.

| # | Commit | Bug | In our release? |
| --- | --- | --- | --- |
| 1 | `aed8fdac` | **Windows: updating or uninstalling deletes everything in the install folder.** The electron-builder template does `RMDir /r $INSTDIR`. It adds a `Dopamine` subfolder only when the chosen path does not already contain that word, so `D:\Dopamine music` is used as it is. Choosing `Music` gives `Music\Dopamine`, **where our app keeps Playlists and Ratings** | **Yes** [read]: our `uninstaller.nsh` has no guard, `allowToChangeInstallationDirectory` is on. Not run on Windows |
| 2 | `8ec36b37` | Deleting a playlist folder deletes songs in it | **Yes** [read]. Other agent |
| 3 | `ef48e045` | Removing or reordering songs rewrites the playlist from the songs that exist now: those on an unplugged drive or offline share are gone from the file | **Yes** [read]: `playlist.service.ts` 199-220 and 393-399 |
| 4 | `cf98e48f` | Relative playlist entries resolve against the playlist's **file name** (`getDirectoryOrFileName`), so against the app's working folder: never found, not shown, and dropped by the next edit (as 3). Also non-UTF-8 playlists and `.M3U` | **Yes** [read] |
| 5 | `2e5e8282` | Editing a playlist deletes the old image **before** copying the new one, which can be the same file: image lost on a rename. A loose name match can also take, and then delete, a neighbour's image (`Rock` / `Rock 2-....jpg`) | **Yes** [read] |
| 6 | `7590bf5e` | "Date added" is reset whenever a file changes or is read again | **Yes** [read]: `track-filler.js:85` |
| 7 | `b6c5fed3` | The backup sync ignores dislikes (`love > 0`); play and skip counts are not backed up | **Yes** [read] |
| 8 | `55455780` | MP3 with several ID3 tags: stale tag is read; editing keeps both | **Yes** [read]. Wrong data, audio not damaged |
| 9 | `3f6e7ea0` | Artists vanish when their name equals part of "AC/DC" | **Yes** [read]. **Upstream fixed one of two copies**: `main/background-work/indexing/metadata-patcher.js`, used by the indexer, still has it. Port the fix |
| 10 | `7c94977b` | Null character in a tag breaks queries; the album key is pasted into SQL | Half: we have our own `char(0)` fix, but `track-repository.ts:219` still pastes `'${albumKey}'`. A quote in it breaks the query. Take their bound parameter |
| 11 | `27e75856` | Edited tags shown although saving the file failed | **Yes** by their diff [read] |
| 12 | `bc7aa001` | Smart playlist names and values such as `007` become numbers, and are saved like that | **Yes** (file identical to the base) |

Not data loss but broken in our release: **drag and drop of files** uses `File.path`, removed from Electron before our version 43 (`event-listener.service.ts:35`; theirs uses `webUtils`). [read, not run]
Their range has no fix for a remotely exploitable hole that I could find.

### Playlist paths that escape (`../../x`)
Their fix resolves them against the playlist's folder and does **not** confine them. That is normal for M3U: such entries are only read, never written or deleted. Side effects:
- After any edit a relative playlist is saved with absolute paths, and `#EXTINF` lines are lost (as before).
- `http://...` lines are rewritten as a broken local path (`<folder>/http:/...`) instead of being dropped. Better: keep the raw text of entries we did not change.

### Found here, fixed by neither side
- **CUE songs vanish from normal playlists** [read]. Adding one writes `album.flac|3`, but `FileValidator.isPlayableAudioFile` asks `existsSync('album.flac|3')`, which is false: the song is never
  shown, and the next edit deletes its line. Their fix 3 keeps the line, still hidden. Needs a CUE check (test the real file, accept the row from the database).
- Renaming a playlist to a name in use overwrites the other one (`renameSync`, no check). The new name is not sanitized either (user's own typing). [read]
- The installer guard only helps new choices. If the program is already installed in a shared folder, the **old** uninstaller still runs at the next update. Put a warning in "Good to know".
- Their uninstaller lists every new file type except `mid`/`midi`, so that association stays behind.

---

## 3. Silent breakage

**Deleted or renamed files:** none [run]. Removed members our code uses:
- `cannotPlayM4aFileAsync`, `queuePersister.restore()` (now `restoreAsync`), `trackRepository.updateTrack` in the worker, `deleteDirectoryRecursively`, `downloadArtistInformationFromLastFm`, `showRichLyrics`, `richLyricsLineCount`.
- `fileAccess` and `FileFormats` disappear from the merged `PlaybackService` constructor and imports **without a conflict there**, while our unreachable-share code needs them. The compiler reports it.

**Breaks although nothing reports it (most important):**
1. **`CueAwareAudioPlayer.preloadNext`** reads `track.isCueTrack`; theirs now calls `preloadNext(undefined)` on every queue, shuffle, loop or love change. TypeScript accepts the narrower parameter
   (the check confirmed it lists only the missing `canPreservePitch`/`setPreservesPitch`). Result: a crash inside "play next", shuffle and so on. For `undefined` **and for a CUE track**, call `mainPlayer.preloadNext(undefined)`, or the old next song still starts.
   Also store the pitch setting for the CUE player that is created later.
2. **CUE at startup.** Their `startPausedAsync` calls the new `loadAndPlayAsync`, not `playAsync`, where our CUE branch sits. A restored CUE song would open `album.flac|3` and fail. If the branch stays in `playAsync`,
   their new resets there also lose "start paused". Put the branch at the top of `loadAndPlayAsync`.
3. **`TrackRemover` constructor**: sixth argument is their `folderRepository`, ours `cueSheetReader`. Use `(..., logger, folderRepository, cueSheetReader, folderReachability)`, and update `ioc.js` and `folder-reachability.spec.js:194` in step.
   Swapped, the CUE reader would be used as a repository; the error is caught and only logged.
4. **Unreachable songs are judged by `currentTrack`**, which is still the *previous* song when the normal player fails (failure is reported before `postPlay`). Use `_playRequest?.track ?? currentTrack`. Keep our check before theirs: theirs has no limit of 10 and no notice.
5. **"Stop after this song" (sleep timer) with gapless**: the next song is now scheduled on the audio clock, so a moment of it can be heard. Return no track from `getTrackToPreload()` while `stopAfterCurrentTrack` is set, and call `updatePreloadedTrack()` when it changes.
6. **Media controls**: their proxy does `artwork.split(',')[1]`; ours passes `''` for "no cover" and would throw. Theirs also reads covers with `readFileSync` in the window.
7. **`queue-persister.ts`** calls synchronous `pathExists` per song outside the collection: an offline share can freeze startup (our known trap). Use the async check with the 3 s limit.
8. **Shared `Audio` elements**: our identity checks (`audio !== this._audio`) are no longer valid, because the same two elements return. Compare request numbers.

**Same fix on both sides (keep one):**
| Fix | Keep |
| --- | --- |
| Synced lyrics in the cache | Ours (validated), but also read their `textLines`/`startTimeStamps`: switchers have such files |
| Null character in SQL | Ours, identical |
| FLAC with a bad cover | Both: theirs for normal songs (whole file in memory), our `dopamine-audio://` for CUE, which must not load a whole album |
| Media session race and cover | Ours, plus their `keepAlive` |
| Skipping songs that can't be played | Both, ours first |
| Crossfade stuck | Other agent's area; theirs resets `_isCrossfading` in the same place |
| `defaultPath` in the folder picker | One of the two lines |

**CUE paths in new code** [read]:
- Safe: excluded folders (only the parent folder is used), playlist rewriting, love and count updates by path, `containsMultipleAlbums`, `representativeTrackPath` as a sort key.
- Safe **by accident**: rating writes. `canSaveRatingToFile` sees the extension `.flac|3`. They now also write FLAC, OGG and Opus, and "write all ratings" walks the whole library. Add an explicit `isCueTrack` check in both places plus a test, or one refactor writes a song's rating into an album file.
- `DecodedAudioSource` ignores `album.flac|3`. For CUE keep the direct path: decoding a one-hour album would need over 1 GB.
- `path-utils.ts` now escapes `%` first. It merges by itself and suits our CUE paths, since we pass `audioPath`.

**Performance to watch:** every MP3 is read whole and scanned in JavaScript before playing (over a network share too), every FLAC header is inspected, and each finished or skipped song rewrites the whole ratings backup file synchronously.

---

## 4. The 32 conflicts

| File | Ours / theirs | Resolution | Level |
| --- | --- | --- | --- |
| CHANGELOG.md | both | Our section; describe their items in plain words | easy |
| track-filler.js | `audioPath` / keep date | `track.dateAdded ||= dateNowTicks` **and** `audioPath` | easy |
| track-filler.spec.js | two new files | Keep both `describe`s; theirs needs our constructor | easy |
| track-remover.js | CUE, reachability / exclusions | Both methods; constructor order from 3.3; mind the shared closing braces | needs work |
| ioc.js | arguments | Same order as above | easy |
| default-settings.ts | `showLove: true` / new `skipUnlovedTracks: false` | Keep `true`, add theirs | easy |
| package.json | version | Our version, suffix, channel; their two dependencies come in by themselves | easy |
| package-lock.json | version | Our version, then `npm install --package-lock-only`; check `stb-vorbis` | easy |
| i18n.spec.ts | key list | Generate: ours + 32 new - 5 removed | easy |
| product-information.spec.ts | version | Ours | easy |
| desktop.base.ts | filters / image extensions | Keep our general `filters`; adapt their two callers (playlist dialogs), which pass strings | easy |
| desktop.ts | as above | As above; one `defaultPath` | easy |
| media-session-proxy.ts | empty artwork / blob | Our `setMetadata` with their `keepAliveAsync`; adapt their spec | needs work |
| media-session.service.ts | cover in two steps / race check | Ours, plus `keepAlive()` (`PlaybackService` calls it) | needs work |
| settings.ts | both add | Keep both blocks | easy |
| path-utils.spec.ts | two new files | Combine; expect `%25` | easy |
| clause-creator.ts | LIKE escaping, OR tree / null | Ours entirely | easy |
| database-migrator.ts | 16-18 / 15 | Section 1 | needs work |
| migration15.ts | **clash** | Ours; theirs becomes 19 | **risky** |
| folder.service.ts | skip own data folder / excluded | Both conditions | easy |
| external-artwork-path-getter.ts | pattern order, artwork subfolders / no folder image in mixed folders | File-name image, then folder image, then subfolders; the last two only without several albums. **Several CUE albums in one folder would lose `cover.jpg`**: decide | needs work |
| lyrics-cache.ts | same fix | Ours, plus reading their fields | easy |
| metadata.service.ts | `!isCueTrack` / more formats | Both, also in `writeAllRatingsToFilesAsync` | needs work |
| legacy-audio-player.ts | CUE playback / two fixed elements, decoding | Rewrite our CUE part on theirs: use `_nextAudio` and swap, no `new Audio()`, no `connectVisualizer()` (an element can be connected only once), request numbers, 3.2 | **risky** |
| playback.service.ts | fade, unreachable, sleep, continuous play / skipping, preload | Merge by hand: `resetFade()` before the request; restore `fileAccess` as a late constructor argument; 3.4, 3.5; pass `skipIfUnplayable` for continuous play | **risky** |
| playback.service.spec.ts | imports | Both; then argument order and `fileAccessMock` | needs work |
| queue.ts | smart shuffle / skip unloved | `settings` required (theirs), then optional `likeService` | easy |
| album-browser.component.scss | blank line | Theirs | easy |
| appearance-settings.component.html | search marker / zoom | Both; `data-settings-section` on the zoom title; drop the two rich lyrics settings | easy |
| behavior-settings.component.html | markers / reformatted | Our file plus four additions: scroll after restart, write all ratings, skip unloved, their handlers | needs work |
| en.json | texts | Ours plus `skip-unloved-tracks` (use our word "disliked") | easy |
| es.json | 5 blocks | Our Spanish plus theirs; 6 need translating (zoom and the write-ratings texts) [run] | easy |

Also fix without a conflict: `cue-aware-audio-player.ts` and its spec, `settings-search-index.ts` (lines 80 and 182 use text keys they removed or renamed, so settings search loses them),  statistics and sleep timer specs, `behavior-settings.component.spec.ts` (10 arguments), `external-artwork-path-getter.spec.ts` (3 arguments).
`gapless-audio-player.ts` and `crossfade-audio-player.ts` merge cleanly and fades still go through the shared equalizer [read], but nobody has listened: run both audio harnesses.

---

## 5. Dependencies, online, on by default

| Package | What | Notes |
| --- | --- | --- |
| `@jsquash/jpeg` 1.6.0 | Decoder (WebAssembly) for damaged JPEG covers | Apache-2.0, same author as our `@jsquash/webp` |
| `spessasynth_core` ^4.4.16 | MIDI synthesizer, 5.7 MB unpacked | Apache-2.0, one maintainer. **Parses untrusted files in the indexer and the window.** Playback is limited to 1 hour; reading has no size limit |
| `stb-vorbis` 0.0.8 (through it) | Vorbis decoder | Same maintainer. Asked for as **`latest`**: only the lock file holds it. Pin it with an override |
| `GeneralUser-GS.sf3` | SoundFont, 10.5 MB in every installer | Licence file included; text not reviewed |

No install scripts appear in the lock entries. Advisories were not checked: run `scripts/dev/vuln-report.js`. MIDI could be left out if the owner doesn't want it.

**Online:** no new host or service. Last.fm lookups moved behind a `DownloadService`. `downloadArtistInformation` stays off by default and the old setting is carried over. The lyrics pane only goes online when `downloadLyricsOnline` (off) is on.

**On by default or changed for everyone:**
- `preservePitch: false`: **changing the speed now changes the pitch**, unlike before. Consider `true` for us.
- `albumBrowserShowLyrics`, `miniPlayerShowLyrics`, `rememberScrollPositionAfterRestart`: on.
- Rich lyrics switch gone: synced lyrics are always shown, also for people who had turned them off.
- `.mid`, `.aac`, `.m4r`, `.oga`, `.aif`, `.caf` files in music folders now appear in the library and register as file types.
- Unplayable songs are skipped with only a log line. Playback pauses when headphones disconnect.
- Play and skip counts go into the ratings backup in the music folder.
- `skipUnlovedTracks`: off. It only looks at songs, not at our disliked albums and artists.

---

## 6. Recommended order

1. **Before the merge, for a quick 3.4.1:** `aed8fdac` + `b4d38734` (installer), `ef48e045`, `cf98e48f`, `2e5e8282`, `7590bf5e`, the CUE playlist fix, and the **schema repair** (it fixes a crash of the released version by itself).
   Expected to apply easily, since we changed none of those files except `track-filler.js`. Not tried. If the playlist-folder fix was taken as it is, git sees the same change later.
2. Merge: small conflicts, texts, versions, lock file.
3. Database and indexing: migration 19, `TrackRemover`, `ioc.js`, second metadata patcher. Database tests, `cue-scenarios.sh`.
4. Settings, metadata, lyrics, covers, media session.
5. Playback last, by one person: interface and `CueAwareAudioPlayer`, then `LegacyAudioPlayer`, then `PlaybackService`. Both harnesses, `app-smoke.js`.
6. New tests: `preloadNext(undefined)` and a CUE next track; CUE restored paused; rating never written for CUE; CUE in playlists; offline song when the previous one was reachable.

## 7. Not looked at
- Interface code only skimmed: album browser and cover player lyrics, docked queue, toast, now playing, zoom, themes. Layout was not viewed.
- ALAC, CAF and AIFF decoders: not reviewed for hostile files. MIDI only for its limits.
- The installer script was read, not built or run. Mac and Linux packaging not checked.
- Translations other than English and Spanish; README and docs beyond a glance; most of their new tests.
- How `music-metadata` saves files (whether a failed rating write can damage a FLAC): **worth checking before offering "write all ratings"**.
- Whether each fix works as claimed: read, not reproduced.
