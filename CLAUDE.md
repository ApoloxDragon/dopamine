# Working on this fork (ApoloxDragon/dopamine)

**Both apps (Dopamine and the Flick fork), history, decisions and open work: `docs/HANDOFF.md`.**

**Every change follows `docs/SECURE-CODING.md`.**

**Read `docs/SESSION-NOTES.md` first** (current state, known traps, commands and their times) and update it when you learn
something that cost time to find out.

Work directly on `apolox-dev`, the development branch (owner's choice, 2026-12-22): no `claude/...` branches or pull requests
unless asked. Nothing else reviews it, so run `scripts/dev/try-fix.sh` before pushing code. `apolox-master` only gets
`apolox-dev` merged in for a release; releases are built from `apolox-master`. Builds from anything but the release
workflow are dev builds (developer options, extra logging, a warning at startup); see `docs/dev-builds.md`. Write overviews in `docs/cue-support/LOG.md` (use `scripts/dev/devlog.sh`) and anything uncertain or risky in `docs/cue-support/DRAFTS.md`. Explain drafts and risky edits before doing them. Don't delete code just to delete it.

## Change log and release notes

`CHANGELOG.md` is what users read on the release page (`scripts/release-notes.js` turns a version's section into the page):
write each item in plain words for someone who just listens to music, say what they will notice, no internals or code
names. Headings: `### Added` (shown as "New"), `### Changed`, `### Fixed`, `### Good to know` (steps after updating).
Technical detail goes in `docs/cue-support/LOG.md` and the pull request. Each version's intro names the project the same way:
"ApoloxDragon's fork of Dopamine, based on Dopamine <upstream version> by Digimezzo." (free and open source, GPL-3.0).

## Effort and usage

The owner has a limited usage budget. Match the work to the session's effort level.

**Medium is fine for:**
- release and CI checks, rerunning workflows
- small UI, text or translation changes
- docs
- dependency bumps within a major version, checked with `scripts/dev/try-fix.sh`
- fixes where a log or test already shows the cause

**Needs high (or more):**
- Angular, Electron, RxJS or TypeScript major upgrades
- Electron hardening (contextIsolation, preload, removing @electron/remote)
- database migrations
- changes to audio playback (players, gapless, crossfade, equalizer, fade)
- security fixes
- refactors
- bugs that can't be reproduced

A UserPromptSubmit hook (`scripts/dev/effort-check.js`) flags these. If it fires and you don't know the session is on high, say so in one line and ask before starting.

**Limits that hold at every effort level:**
- After 2 failed attempts at the same fix, stop and report what you found instead of trying a third approach.
- Run single specs while working (`scripts/dev/check.sh <pattern>`) and the full suite once at the end. Use `scripts/dev/try-fix.sh` for dependency changes.
- After UI or dependency changes run `scripts/dev/app-smoke.js` (the real app on a small library); tests alone missed broken playback once.
- Use the tools in `scripts/dev` (listed in `docs/dependency-upgrade-plan.md`) instead of doing the same steps by hand. If a repeated task has no tool yet, write one.
- Don't read large files whole: search them, or read the part you need. Keep command output short (`tail`, `grep`, quiet flags).
- Keep replies short. Only send files for major releases, or when asked.
- Subagents (owner's wish, 2026-12-28): fine for separate pieces of work from `docs/HANDOFF.md`, with the agents in
  `.claude/agents`. Small things stay in the session, and each agent costs usage: say how many before starting them.
  Start agents that change or review code with effort `high` or above (owner's wish, 2026-12-28).
  Which model (owner's wish, 2026-12-29): the owner prefers **Opus 5.5** over newer Opus versions and runs the session on it
  (`/model claude-opus-5-5`). The agent files say `model: inherit`, so agents follow the session: for high-effort work start them
  WITHOUT a `model` argument (passing `opus` would pick the newest Opus instead). Reading, searching, docs, checks and other medium
  or lower work goes to a Sonnet agent (`model: sonnet`, effort `medium`) to save usage. Say which you chose for each agent. If the
  session is not on Opus 5.5 when high-effort work comes up, say so and ask before starting.
