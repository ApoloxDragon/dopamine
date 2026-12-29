# Session notes: start here

What a new session needs to know without finding it out again. Facts that took time to learn, not a log (that is
`cue-support/LOG.md`). Keep it short; correct it when something changes. Last update: 2026-12-22.

## Where things are

- History, decisions, the Flick fork and open work in pieces: `HANDOFF.md`.
- **Official Dopamine 3.1.0 has a `migration15` of its own. Ours (CUE) is on users' computers: theirs must become 19.** `HANDOFF.md`, D1.
- **3.4.1-apolox is released** (2026-12-28; official Dopamine up to 1fb6d52f). Data-loss and security fixes; the published deb passes the
  smoke test. No ARM Mac build (see Traps). **Next:** merge official 3.1.0, plan in `merge-3.1.0.md` and `HANDOFF.md` D1.
- **Work directly on `apolox-dev`** (owner's choice), no `claude/...` branches. A release: PR `apolox-dev` → `apolox-master` →
  `release.yml` on `apolox-master` with `publish=true`. **Nothing is released without the owner saying so.**
- A scheduled Claude task looks for new official changes every Monday at noon and reports to the owner; it changes nothing.
- **The fork will be called Reuptake from 3.5.0** (not earlier); why and how: `feature-ideas.md`, 3.5.
- Plans: `feature-ideas.md` (3.4.x, 3.5), D21 (sync between computers, "Continue on this PC" in its first version), D22 (tabs in
  memory, not urgent). Overview of everything: `PROJECT-OVERVIEW.md`.

## Open, needs the owner

1. **GitHub Actions** was off from about 2026-12-14 to 2026-12-22 (error 422 "Actions has been disabled for this repository") and
   is on again. Most likely GitHub did it to save compute on an idle fork, as in November; sessions cannot read the setting. If
   it happens again: the banner on the Actions tab, then Settings → Actions → General, then GitHub Support. Since then "Merge
   builds" is Linux only and nothing runs on a schedule: keep it that way.
2. **Windows and Mac installers were never started by hand,** only built (with the unit tests on each). Run "Nightly builds" (by
   hand, about an hour of compute) before a release when dependencies or the build changed.
3. Not testable in a session: a real network share (gvfs), real Discord, sound, GNOME media controls.

## What bug reports are usually about

- The deb package on GNOME; many albums as one FLAC + .cue, some ALAC.
- The same music on a Samba share opened in Files, so under `/run/user/<uid>/gvfs/smb-share:server=...,share=...` (with
  `,user=...` when opened with a user name), on a server that sleeps.
- Answers: short, plain words, really tested, with "break it" tests. The owner decides about releases.

## Traps

- **CUE songs share one file.** `track.path` is `album.flac|3`: never open, write next to, or read tags from it. Use
  `CueTrackPath.getAudioPath(track)` / `track.audioPath`, and check `track.isCueTrack` before writing any file. Look for this in
  every upstream merge: `git diff <old>..upstream/master | grep -E "track\.path|writeToFile"`.
- **"Could not open the file" is not "the song is broken".** `IndexingSuccess = 0` hides a song. System errors (ENOENT, EIO,
  EHOSTDOWN, ...) must leave the row alone (`TrackFiller`).
- **Never ask a share something synchronously in the window** (`existsSync` can hang for a minute): `checkAsync`, 3 s limit.
- **Angular removes the styles of closed components.** Classes that several components share belong in `src/css` (as the search box
  since upstream's 4cb094f5), not in one component's scss.
- **An upstream merge without conflicts can still break the build:** look for files they moved or deleted that our code uses, and
  for fixes both sides made (the same constructor argument twice). New Spanish texts arrive in English; `i18n.spec.ts` lists them.
- **Lint baseline is 151 since the merge of official 3.1.0** (was 113): 38 new complaints are in official's own new code (images, Wikipedia,
  album sorting, MIDI, dock). Fix them one file at a time when touching those files, and lower `scripts/dev/lint-baseline.txt`.
- **An album without a cover has `Constants.emptyImage`** (transparent, truthy) as its picture.
- **`tar` is pinned to 8** (7 has high advisories), and version 8 refuses streams: `node-gyp` must be 13, and `pacote` cannot unpack
  (Angular's tools only look up versions with it, `ng update` works). Sessions install with `--ignore-scripts` and have cached
  headers, so only the `clean-install` step of `try-fix.sh` sees a broken install script like CI does.
- **typemoq** copies arguments given to `.returns()` callbacks: use a plain fake when the test must change them.
- **`music-metadata` is ES-module only:** tests that really read files run with `npm run test:esm`, under plain jest they fail.
- **Release builds run the tests with `apoloxChannel=release`:** a test must not assume a dev build. Check with
  `npm pkg set apoloxChannel=release`, run the tests, set it back to `dev`.
- **Installer tests (`scripts/tests/installer.test.sh`, 387 checks, 2 to 3 minutes) must run as a normal user, not root** (the scripts refuse
  root, so uninstall and menu tests are skipped), and on a quiet machine. Package managers are pretended (`scripts/tests/fake-system`).
- **Building packages on other distributions:** electron-builder's fpm needs `libcrypt.so.1` (Fedora, RHEL, Arch: `libxcrypt-compat`), and
  `ar` for a deb. The rpm and pacman package are called `Dopamine`, the deb `dopamine`. The app needs glibc 2.34 (better-sqlite3).
- **Docker works in a session** for real tests on other distributions: start `dockerd` by hand, `--network host`, give the container
  the proxy variables and `/root/.ccr/ca-bundle.crt`, and use https mirrors. Don't edit a script while a container runs it.
- **There is no ARM Mac (Apple chip) build since 3.4.1:** GitHub had no free ARM Mac runner on 2026-12-28 (`macos-15` and `macos-26`,
  four release tries, a 15 minute wait each). Apple Silicon runs the Intel build. See the comment in `release.yml` to bring it back.
- **A release stops when one platform's build does.** "The job was not acquired by Runner" (ARM Macs are scarce) is not our fault:
  `gh api -X POST repos/ApoloxDragon/dopamine/actions/runs/<id>/rerun-failed-jobs` keeps the finished builds and then publishes.
- **Windows runs the unit tests in CI:** paths in expectations with `path.join`, stored paths with `/`.
- Upstream sends Discord times in seconds; Discord wants milliseconds (progress bar ended in 1970). Keep ours when merging.

## Commands

| What | Command | Time |
| --- | --- | --- |
| Everything before a pull request | `bash scripts/dev/try-fix.sh` | 3 min |
| One test file | `npx jest <pattern>` | seconds |
| Type check app / tests | `npx ngc -p tsconfig.app.json --noEmit` / `npx tsc -p tsconfig.spec.json --noEmit` | 6 s / 10 s |
| The real app on a small library | `npm run build:prod && xvfb-run -a -s "-screen 0 1400x900x24" node scripts/dev/app-smoke.js` | 40 s + 40 s |
| CUE albums through the real indexer | `bash scripts/dev/cue-scenarios.sh` | 10 s |
| Equalizer, fades / gapless and CUE playback | `node scripts/dev/eq-harness/run.js` / `node scripts/dev/playback-harness/run.js` | 1 min |
| Linux package | `bash scripts/dev/build-linux.sh deb` | 4 min |
| New texts in 25 languages | `node scripts/dev/i18n-add.js <after-key> <keys.json>` | |
| Log entry | `scripts/dev/devlog.sh Fixed "summary" "detail"` | |
| Upstream news | `git fetch https://github.com/digimezzo/dopamine.git master:refs/remotes/upstream/master` then `scripts/dev/upstream-diff.sh upstream/master` | |

GitHub: `gh api` (REST) works; `gh pr` and friends do not. Pushing to `claude/...` and `apolox-dev` works; deleting branches,
pushing tags and changing Actions settings does not.

## Deleted branches (2026-12-22), and how to get one back

Kept: `apolox-master` (releases), `apolox-dev` (development) and `master` (copy of official Dopamine). The owner deleted all
others after a check that nothing exists only there. To restore one, while GitHub still has the commit: `git push origin <commit>:refs/heads/<name>`.

| Branch | Last commit | Why it could go |
| --- | --- | --- |
| `1101_mediaControlIssue` | `a4843a34ad68` | same branch still on digimezzo/dopamine |
| `1215_turkishAlphabet` | `bca38dc33179` | same branch still on digimezzo/dopamine |
| `1279_MissingMetadata` | `1671bcb411cd` | same branch still on digimezzo/dopamine |
| `armBuild` | `a46d04bce874` | same branch still on digimezzo/dopamine |
| `audioDeviceSelection` | `40fb4f5400f4` | same branch still on digimezzo/dopamine |
| `claude/beautiful-faraday-hdjqhv` | `c288aefb5986` | every commit is in `apolox-dev` |
| `claude/beautiful-faraday-hdjqhv-3.2.2` | `28a36ebeb2d1` | every commit is in `apolox-dev` |
| `claude/beautiful-faraday-hdjqhv-3.2.3` | `aa16a0cbbc4a` | every commit is in `apolox-dev` |
| `claude/beautiful-faraday-hdjqhv-3.3.1` | `6d1b1fe326d8` | every commit is in `apolox-dev` |
| `claude/beautiful-faraday-hdjqhv-3.3.2` | `29fd6f81ab83` | every commit is in `apolox-dev` |
| `claude/beautiful-faraday-hdjqhv-3.3.4` | `d35199347dda` | its commits are in `apolox-dev` (two re-applied there) |
| `claude/beautiful-faraday-hdjqhv-3.3.4-extras` | `c288aefb5986` | every commit is in `apolox-dev` |
| `claude/beautiful-faraday-hdjqhv-3.3.4-fixes` | `70e20bc0c8aa` | every commit is in `apolox-dev` |
| `claude/beautiful-faraday-hdjqhv-ci` | `26cb359c93eb` | every commit is in `apolox-dev` |
| `claude/beautiful-faraday-hdjqhv-dev-workflow` | `d7d525ab8c26` | every commit is in `apolox-dev` |
| `claude/beautiful-faraday-hdjqhv-lan-sync-plan` | `aea4c261e7e5` | every commit is in `apolox-dev` |
| `claude/beautiful-faraday-hdjqhv-merge-all` | `f3d26bde0d49` | every commit is in `apolox-dev` |
| `claude/beautiful-faraday-hdjqhv-network-drives` | `40fdd55989e8` | every commit is in `apolox-dev` |
| `claude/beautiful-faraday-hdjqhv-settings-search` | `e942345001db` | every commit is in `apolox-dev` |
| `claude/beautiful-faraday-hdjqhv-upstream-3.0.13` | `3dd54f175165` | pull request 25, merged into `apolox-dev` |
| `claude/beautiful-faraday-hdjqhv-upstream-sync` | `09042e87c276` | every commit is in `apolox-dev` |
| `claude/experimental` | `7b2a71d38edc` | every commit is in `apolox-dev` |
| `claude/release-3.2.1` | `67da8db4e0bd` | its change is in `release.yml` since 3.3 |
| `claude/release-3.3.1-apolox` | `a2c0e9db6054` | every commit is in `apolox-dev` |
| `claude/release-3.3.2-apolox` | `29fd6f81ab83` | every commit is in `apolox-dev` |
| `discord` | `6d20ceb7a892` | same branch still on digimezzo/dopamine |
| `fix1241` | `b2d296491d53` | same branch still on digimezzo/dopamine |
| `fix1262` | `94bfd6953967` | same branch still on digimezzo/dopamine |
| `supportWebPCovers` | `d78d070a6f50` | its fix is in official Dopamine 3.0.12 |
