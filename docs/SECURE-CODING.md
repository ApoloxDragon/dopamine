# Secure code: rules for every change

For people and agents, in Dopamine and the Flick fork. Taken from the
[Electron security checklist](https://www.electronjs.org/docs/latest/tutorial/security) and the
[OWASP cheat sheets](https://cheatsheetseries.owasp.org/) (Input Validation, Node.js Security, NPM Security, Secure Code Review,
Mobile Application Security), and from bugs we really had. Official code breaks some of these today; new code must not, and a change
must never make one worse.

## What we protect
The user's files and library first, then their privacy, then the app itself. Untrusted input is everything we did not write: tags,
file and folder names, CUE sheets, playlists, covers, lyrics, cache and backup files, servers, web answers.

## Files
1. **Never delete recursively.** Delete only files the app made or the user picked, one by one, and a folder only when empty.
2. Decide what may be deleted by an exact allowlist, never "everything except". Don't follow links out of the folder.
3. A name from outside never becomes a path unchecked: resolve it, then check it is still inside the folder it belongs to.
4. "Can't open it" is not "it is gone". An offline drive must never lead to deleting or forgetting anything.
5. Write to a temporary file, then rename. A failed write must leave the old file whole.
6. A CUE song's path is `album.flac|3`, and its file belongs to the whole album: never delete or write it for one song.

## Input
7. Parse, then check type, length, range and count, with limits on size and depth. Bad input gives a clean refusal, not a crash.
8. SQL values escaped or bound, never pasted. No `eval`, no `new Function`, no shell with outside text (`execFile` with a list).
9. No outside text as HTML (`innerHTML`, `bypassSecurityTrust...`). Parse pages with `DOMParser`.
10. No regular expression that can hang on long input.

## Network
11. `https` only. Never switch off certificate checks. A time limit and a size limit on every request.
12. Off until the user switches it on, and send only what is needed. No other personal data.
13. Open outside links only when they are `https` or `http`. Never open a file or program that outside text names.

## Electron and Android
14. Don't add uses of Node, Electron or `@electron/remote` in the window; go through the existing services. Never loosen
    `webSecurity`, `contextIsolation` or `nodeIntegration` further. Check the arguments and sender of new IPC messages.
15. Android: least permissions, no exported component without need, secrets in the Keystore.

## Secrets, logs, libraries
16. No keys, passwords or tokens in code, logs, errors or tests.
17. No new library when a few lines do. A new one needs a reason, a look at who maintains it and the exact name checked.
    Keep the lock file; `scripts/dev/vuln-report.js` must not show new critical or high advisories.

## Errors and tests
18. Handle every rejected promise. Never swallow an error silently: log it and leave a safe state.
19. Every fix gets a test that fails without it. Add hostile cases: `../`, links, odd Unicode, empty, huge, cut off, offline.
20. Before handing in, read your own change as an attacker: which input reaches this, and what is the worst it can do?
