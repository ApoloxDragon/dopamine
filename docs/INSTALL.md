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

- It gets the source code, builds the app and installs it. That takes about 5 to 15 minutes and downloads about 500 MB. It needs
  4 GB of free space while it works.
- On Ubuntu, Debian, Mint and similar systems it makes a normal package and asks for your password once, at the end, to install it. On
  other systems it installs Dopamine only for you, in `~/.local/opt/dopamine`, without a password.
- It works in one temporary folder in `~/.cache` and removes it at the end, also when something fails or you stop it with Ctrl-C.
- It keeps a log of each installation in `~/.cache/dopamine-installer-logs`. You can delete those files at any time.
- When `git` or another small tool is missing, it says so. On Ubuntu and Debian it offers to install it.
- It never touches your music. Your settings and collection stay, also when it replaces an older Dopamine.

**Advanced** lets you choose the version, the source, the folder and what to keep, and shows the exact command before it starts.

## Uninstall

Start the installer again and choose **Uninstall Dopamine**. It removes only what was installed. After that it asks if your settings,
collection, ratings and play counts should go to the trash as well. The answer is no unless you say otherwise.

By hand: `sudo apt remove dopamine` for the package, `bash install-from-source.sh --uninstall` for the copy that is only for you.

## Without menus

`install-from-source.sh` works alone, for scripts and people who like options: `bash install-from-source.sh --help`.

## Known limits

- **Linux on normal PCs (x86_64) is tested.** Linux on ARM is not supported yet.
- **Mac is experimental:** it is written for Apple chips and Intel, but nobody has tried it yet. Please
  [tell us](https://github.com/ApoloxDragon/dopamine/issues) how it went.
- Fedora, Arch, openSUSE and others should work, installed only for you, but nobody has tried them yet.
- On Ubuntu 24.04 and newer, a copy that is only for you may refuse to start, because the system only lets packages set up the
  sandbox that protects the app. Take the package there (the easy way does it by itself).
- It does not update Dopamine by itself. Run it again to get a newer version.

Something went wrong? [Report it](https://github.com/ApoloxDragon/dopamine/issues) and add the log file.
