# Install Dopamine from its source code (Linux and Mac)

An installer with menus that builds Dopamine on your own computer, installs it and cleans up after itself.

**You may not need this.** Ready-made packages are on the [releases page](https://github.com/ApoloxDragon/dopamine/releases):
download, double-click, done. Use the installer when you want an app that is built from code you can read, or the newest
development version. On **Windows**, use the normal installer from the releases page.

## Start it

1. Download these two files into the same folder (open the link, then the download button at the top right of the file):
   - [dopamine-installer.sh](https://github.com/ApoloxDragon/dopamine/blob/apolox-master/scripts/dopamine-installer.sh), the menus
   - [install-from-source.sh](https://github.com/ApoloxDragon/dopamine/blob/apolox-master/scripts/install-from-source.sh), the part that does the work
2. Have a look at them if you like. They are plain text, and you should not run scripts from the internet that nobody can read.
3. Open a terminal in that folder (in most file managers: right-click, "Open in Terminal") and type:

   ```
   bash dopamine-installer.sh
   ```

Move with the arrow keys and press Enter. Not sure? Take **Install Dopamine (easy)**.
Don't put `sudo` in front of it: it asks for your password when it needs it.

## What it does

- It looks at which Linux you have, tells you what it found, and recommends the best way to install Dopamine **there**. You say yes,
  or pick another way. It only reads for this, and sends nothing anywhere.
- It gets the source code, builds the app and installs it. That takes about 5 to 15 minutes and downloads about 500 MB. It needs
  4 GB of free space while it works.
- It works in one temporary folder in `~/.cache` and removes it at the end, also when something fails or you stop it with Ctrl-C.
- Some systems lack a small tool that is needed to make a package. Then it says which one, asks before installing it, and offers to
  remove it again afterwards. It only removes what it added itself, and never something that was there before or that another
  program uses by now.
- It keeps a log of each installation in `~/.cache/dopamine-installer-logs`. You can delete those files at any time.
- It never touches your music. Your settings and collection stay, also when it replaces an older Dopamine.

**Advanced** lets you choose the version, the source, the way to install, the folder and what to keep, and shows the exact command
before it starts.

## Your system, and what you get

| Your system | What the installer recommends | How to remove it by hand |
| --- | --- | --- |
| Ubuntu, Debian, Linux Mint, Pop!_OS, Zorin, elementary, Kali, MX and relatives | a deb package | `sudo apt remove dopamine` |
| Fedora, Nobara, RHEL, Rocky, AlmaLinux, CentOS Stream | an rpm package | `sudo dnf remove Dopamine` |
| openSUSE Leap and Tumbleweed | an rpm package | `sudo zypper remove Dopamine` |
| Arch, Manjaro, EndeavourOS, CachyOS, Garuda | a pacman package | `sudo pacman -R Dopamine` |
| Systems that replace themselves when they update: Fedora Silverblue and Kinoite, Bazzite, openSUSE MicroOS, SteamOS | a copy only for you | `bash install-from-source.sh --uninstall` |
| Void, Gentoo and systems it does not know | a copy only for you | `bash install-from-source.sh --uninstall` |
| Alpine, NixOS, 32-bit systems, and systems from before about 2022 (such as Ubuntu 20.04, Debian 11, RHEL 8) | nothing: Dopamine cannot run there, and it says so before it starts | |

The easiest way to remove Dopamine is always the installer itself: start it again and choose **Uninstall Dopamine**. It finds all of
these. After that it asks if your settings, collection, ratings and play counts should go to the trash as well. The answer is no
unless you say otherwise.

## The ways to install

- **A normal package** (deb, rpm or pacman) is for everyone on the computer. Your system knows about it and can remove it cleanly.
  It asks for your password. The package is not signed: signatures are for files you get from others, and this one you just built
  yourself. Your system may mention that.
- **A copy only for you** goes into `~/.local/opt/dopamine` and gets a menu entry. No password, nothing changes in the system.
- **An AppImage** is one single file (in `~/Applications`, or a folder you choose). Double-click it to start Dopamine. No password and
  no menu entry. You can move it; then the installer does not find it any more, and you remove it by deleting the file.
- **Only the package** builds one of these and leaves it in a folder, for example for another computer.

If you are not in the group of people who may use `sudo`, it recommends the copy only for you.

## It does not know your system, or got it wrong

You can still install: the copy only for you and the AppImage work on nearly every Linux. Choose **Help to get this system
supported** to see exactly what it found, and if you like, copy that into a
[new report](https://github.com/ApoloxDragon/dopamine/issues). Nothing is sent by itself. If you know your system well, use
**Advanced** and "I know better: treat my system as ...".

## Without menus

`install-from-source.sh` works alone, for scripts and people who like options: `bash install-from-source.sh --help`. Some examples:

```
bash install-from-source.sh --detect                       # only show what it finds out about your system
bash install-from-source.sh --mode rpm --install-tools     # build an rpm, install it, and remove the added tools again
bash install-from-source.sh --mode files --package deb --output ~/packages
bash install-from-source.sh --uninstall --mode pacman
```

## What each kind of package needs

Found by building each one on clean systems. All of them need `git`, `curl`, `tar`, `find` and `awk`. A compiler is not needed.

| Package | Also needs | Where that comes from |
| --- | --- | --- |
| deb | `ar`, `xz`, `libcrypt.so.1` | Debian family: `binutils`, `xz-utils`, `libcrypt1` |
| rpm | `rpmbuild`, `libcrypt.so.1` | Fedora family: `rpm-build`, `libxcrypt-compat` (10 to 20 MB). openSUSE: `rpm-build`, `libcrypt1` (60 to 110 MB, because a compiler comes with it) |
| pacman | `bsdtar`, `xz`, `libcrypt.so.1` | Arch family: `libarchive`, `xz` (always there), `libxcrypt-compat` (less than 1 MB) |
| AppImage, copy only for you | nothing | |

## Known limits

- **What was really tried** (2026-12-29, on x86_64): building, installing and removing again on clean Debian 12, Fedora 41, Rocky 9,
  AlmaLinux 10, openSUSE Leap 15.6, openSUSE Tumbleweed and Arch. Those were containers, not computers with a desktop. The other
  systems in the table are recognised in tests only.
- **Linux on ARM** (64-bit, such as a Raspberry Pi) is experimental: the packages can be made, but nobody has started them yet.
- **Mac is experimental:** it is written for Apple chips and Intel, but nobody has tried it yet. Please
  [tell us](https://github.com/ApoloxDragon/dopamine/issues) how it went.
- On Ubuntu 24.04 and newer, a copy that is only for you may refuse to start, because the system only lets packages set up the
  sandbox that protects the app, and an AppImage starts without that sandbox, which is less safe. Take the package there (the easy
  way does it by itself).
- An AppImage needs the small package `fuse3`, which most desktops have. The installer says so if it is missing.
- On Arch and its relatives, update your system first (`sudo pacman -Syu`). Otherwise files that the package needs may not be found.
- After installing an rpm over an older one, the command `dopamine` in a terminal can be missing. The menu entry still works.
- It does not update Dopamine by itself. Run it again to get a newer version.

Something went wrong? [Report it](https://github.com/ApoloxDragon/dopamine/issues) and add the log file.
