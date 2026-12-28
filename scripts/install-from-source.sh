#!/usr/bin/env bash
# Builds Dopamine (ApoloxDragon's fork) from its open source code on your own computer, installs it, and removes everything it
# needed for the build. Nothing is trusted but the code you read here and the source you choose.
#
#   bash install-from-source.sh [--ref apolox-master] [--mode deb|user|files] [--prefix DIR] [--output DIR] [--keep] [--yes]
#
# What it does:
#   1. Checks your system, and asks before doing anything (unless --yes).
#   2. Makes ONE temporary folder in ~/.cache (named dopamine-build.XXXXXX, with a marker file). Everything it downloads goes there:
#      the source, npm packages, the Electron runtime, and Node itself when your Node is not version 22.
#      Node is checked against the checksum list of nodejs.org (both over https).
#   3. Builds the app as a release build (no developer options).
#   4. Installs it (see --mode) and deletes the temporary folder. The folder is only deleted when it is exactly the one this script
#      made: same path, a real folder (no link), inside ~/.cache, with the marker file in it.
#
# Modes:
#   deb    (default where apt exists) builds a .deb and installs it with `sudo apt install`. Remove it later with `sudo apt remove dopamine`.
#   user   installs into ~/.local/opt/dopamine for your user only, no sudo. Remove: rm -r ~/.local/opt/dopamine ~/.local/share/applications/dopamine.desktop
#          Note: Chromium's sandbox needs a setuid helper that only the .deb sets up. On Ubuntu 24.04 and newer the app may refuse to
#          start from here; --allow-no-sandbox then adds --no-sandbox to the launcher, which makes Dopamine less safe. Prefer the deb.
#   files  builds the .deb and copies it into --output DIR. Installs nothing.
#
# Needs: Linux x86_64, bash, git, curl, tar, sha256sum, about 4 GB free in ~/.cache, an internet connection (about 1 GB of downloads),
# and for the deb: apt and sudo. Takes 5 to 15 minutes. Never run it as root.
set -euo pipefail

REPO="https://github.com/ApoloxDragon/dopamine.git"
REF="apolox-master"
MODE=""
PREFIX="$HOME/.local/opt/dopamine"
OUTPUT=""
KEEP=0
YES=0
NO_SANDBOX=0
NODE_VERSION="v22.24.0" # the major version the app is built and tested with (see .github/workflows)
MARKER=".dopamine-build-dir"
WORK=""

say() { printf '== %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

usage() { sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

while [ $# -gt 0 ]; do
    case "$1" in
        --repo) REPO="${2:?--repo needs a value}"; shift 2 ;;
        --ref) REF="${2:?--ref needs a value}"; shift 2 ;;
        --mode) MODE="${2:?--mode needs a value}"; shift 2 ;;
        --prefix) PREFIX="${2:?--prefix needs a value}"; shift 2 ;;
        --output) OUTPUT="${2:?--output needs a value}"; shift 2 ;;
        --keep) KEEP=1; shift ;;
        --yes|-y) YES=1; shift ;;
        --allow-no-sandbox) NO_SANDBOX=1; shift ;;
        -h|--help) usage 0 ;;
        *) usage 1 >&2 ;;
    esac
done

# ---- checks ----
[ "$(id -u)" -ne 0 ] || die "do not run this as root: it runs the build scripts of hundreds of npm packages. It asks for sudo only to install the .deb."
[ "$(uname -s)" = "Linux" ] || die "this script is for Linux"
[ "$(uname -m)" = "x86_64" ] || die "only x86_64 is supported for now (found $(uname -m))"
[[ "$REF" =~ ^[A-Za-z0-9._/-]+$ ]] || die "--ref may only contain letters, digits, . _ / -"
[[ "$REF" != -* ]] || die "--ref must not start with a dash"
if [[ "$REPO" =~ ^https://[A-Za-z0-9._/-]+$ ]]; then :; elif [ -d "$REPO/.git" ]; then REPO="$(cd "$REPO" && pwd)"; else die "--repo must be an https address or a local git folder"; fi
for tool in git curl tar sha256sum; do command -v "$tool" >/dev/null || die "missing tool: $tool"; done
if [ -z "$MODE" ]; then if command -v apt >/dev/null; then MODE=deb; else MODE=user; fi; fi
case "$MODE" in deb|user|files) ;; *) die "--mode must be deb, user or files" ;; esac
if [ "$MODE" = deb ]; then command -v apt >/dev/null && command -v sudo >/dev/null || die "--mode deb needs apt and sudo; use --mode user"; fi
if [ "$MODE" = files ]; then [ -n "$OUTPUT" ] || die "--mode files needs --output DIR"; fi
[[ "$PREFIX" = /* ]] || die "--prefix must be an absolute path"

CACHE_HOME="${XDG_CACHE_HOME:-$HOME/.cache}"
[[ "$CACHE_HOME" = /* ]] || die "XDG_CACHE_HOME must be an absolute path"
mkdir -p "$CACHE_HOME"
free_kb="$(df -Pk "$CACHE_HOME" | awk 'NR==2 {print $4}')"
[ "${free_kb:-0}" -ge 4000000 ] || die "less than 4 GB free in $CACHE_HOME"

cat <<EOF
Dopamine, built from source
  source:   $REPO ($REF)
  mode:     $MODE
  work in:  $CACHE_HOME/dopamine-build.XXXXXX (removed at the end$([ "$KEEP" = 1 ] && echo ", except with --keep"))
  installs: $([ "$MODE" = deb ] && echo "a .deb with sudo apt" || ([ "$MODE" = user ] && echo "$PREFIX, your user only" || echo "nothing; copies the result to $OUTPUT"))
EOF
if [ "$YES" != 1 ]; then
    read -r -p "Go on? [y/N] " answer
    [[ "$answer" =~ ^[Yy]$ ]] || die "stopped, nothing was changed"
fi

# ---- the one temporary folder, and the only thing this script ever deletes ----
WORK="$(mktemp -d "$CACHE_HOME/dopamine-build.XXXXXX")"
: > "$WORK/$MARKER"

cleanup() {
    local status=$?
    if [ -n "$WORK" ]; then
        if [ "$KEEP" = 1 ]; then
            say "kept the build folder: $WORK"
        elif [ -d "$WORK" ] && [ ! -L "$WORK" ] && [ -f "$WORK/$MARKER" ] \
            && [[ "$WORK" == "$CACHE_HOME"/dopamine-build.* ]] && [ "$(dirname "$WORK")" = "$CACHE_HOME" ]; then
            say "removing the build folder (source, Node, npm packages, Electron)"
            rm -rf --one-file-system -- "$WORK"
        else
            printf 'NOT removing %s: it is not the folder this script made\n' "$WORK" >&2
        fi
    fi
    exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# Everything the tools cache goes into the temporary folder as well.
export npm_config_cache="$WORK/npm-cache" ELECTRON_CACHE="$WORK/electron-cache" ELECTRON_BUILDER_CACHE="$WORK/electron-builder-cache"
export npm_config_devdir="$WORK/node-gyp" npm_config_update_notifier=false npm_config_fund=false npm_config_audit=false
export CI=true

# ---- Node 22 ----
if command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" = "22" ] && command -v npm >/dev/null; then
    say "using your Node $(node -v)"
else
    say "downloading Node $NODE_VERSION from nodejs.org (into the build folder only)"
    base="https://nodejs.org/dist/$NODE_VERSION"
    file="node-$NODE_VERSION-linux-x64.tar.xz"
    curl -fsSL --proto '=https' --tlsv1.2 -o "$WORK/$file" "$base/$file"
    curl -fsSL --proto '=https' --tlsv1.2 -o "$WORK/SHASUMS256.txt" "$base/SHASUMS256.txt"
    (cd "$WORK" && grep " $file\$" SHASUMS256.txt | sha256sum -c --quiet -) || die "the checksum of Node does not match"
    tar -xJf "$WORK/$file" -C "$WORK"
    export PATH="$WORK/node-$NODE_VERSION-linux-x64/bin:$PATH"
    say "Node $(node -v), checksum verified"
fi

# ---- source ----
say "getting the source"
git clone --quiet --depth 1 --branch "$REF" -- "$REPO" "$WORK/src" 2>&1 | tail -2
cd "$WORK/src"
say "building commit $(git rev-parse --short HEAD), version $(node -p "require('./package.json').version")-$(node -p "require('./package.json').versionSuffix")"

# ---- build ----
say "installing packages (the longest step)"
npm ci --no-audit --no-fund --loglevel=error
npm pkg set apoloxChannel=release >/dev/null # a normal build for use, without developer options and the dev warning
node scripts/dev/check-release-channel.js >/dev/null
say "building the app"
npm run --silent build:prod >/dev/null
if [ "$MODE" = deb ] || [ "$MODE" = files ]; then
    say "packaging the .deb"
    npx --no-install electron-builder build --linux deb --x64 --config electron-builder.config.js -c.npmRebuild=false >/dev/null
    DEB="$(ls release/*.deb | head -n 1)"
else
    say "packaging the app folder"
    npx --no-install electron-builder build --linux dir --x64 --config electron-builder.config.js -c.npmRebuild=false >/dev/null
fi

# ---- install ----
case "$MODE" in
    deb)
        say "installing $(basename "$DEB") (asks for your password)"
        sudo apt install -y "$PWD/$DEB"
        say "installed. Start 'Dopamine' from your menu. Remove it with: sudo apt remove dopamine"
        ;;
    files)
        mkdir -p -- "$OUTPUT"
        cp -- "$PWD/$DEB" "$OUTPUT/"
        say "copied to $OUTPUT/$(basename "$DEB")"
        ;;
    user)
        src_app="$PWD/release/linux-unpacked"
        [ -x "$src_app/dopamine" ] || die "the build has no release/linux-unpacked/dopamine"
        install_marker=".installed-by-dopamine-install-from-source"
        if [ -e "$PREFIX" ]; then
            [ -f "$PREFIX/$install_marker" ] || die "$PREFIX exists and was not made by this script: not touching it (use --prefix)"
            [ ! -L "$PREFIX" ] || die "$PREFIX is a link: not touching it"
        fi
        say "installing into $PREFIX"
        mkdir -p -- "$(dirname "$PREFIX")"
        rm -rf --one-file-system -- "$PREFIX.new"
        cp -a -- "$src_app" "$PREFIX.new"
        : > "$PREFIX.new/$install_marker"
        [ ! -e "$PREFIX" ] || mv -- "$PREFIX" "$PREFIX.old"
        mv -- "$PREFIX.new" "$PREFIX"
        [ ! -d "$PREFIX.old" ] || { [ -f "$PREFIX.old/$install_marker" ] && rm -rf --one-file-system -- "$PREFIX.old"; }
        apps="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
        icons="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/512x512/apps"
        mkdir -p -- "$apps" "$icons"
        icon="$(ls build/icons/512x512.png build/icons/icon.png 2>/dev/null | head -n 1 || true)"
        [ -z "$icon" ] || cp -- "$icon" "$icons/dopamine.png"
        extra=""; [ "$NO_SANDBOX" = 1 ] && extra=" --no-sandbox"
        cat > "$apps/dopamine.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Dopamine
Comment=The audio player that keeps it simple
Exec="$PREFIX/dopamine"$extra %U
Icon=dopamine
Terminal=false
Categories=AudioVideo;Audio;Player;
MimeType=audio/mpeg;audio/flac;audio/ogg;audio/x-opus+ogg;audio/mp4;audio/wav;
DESKTOP
        say "installed. Start 'Dopamine' from your menu, or run $PREFIX/dopamine"
        say "remove it with: rm -r '$PREFIX' '$apps/dopamine.desktop'"
        ;;
esac
cd /
say "done"
