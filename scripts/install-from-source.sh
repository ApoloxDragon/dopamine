#!/usr/bin/env bash
# Builds Dopamine (ApoloxDragon's fork) from its open source code on your own computer, installs it, and removes everything it
# needed for the build. Nothing is trusted but the code you read here and the source you choose.
# Want menus and explanations instead of options? Run dopamine-installer.sh, it uses this script.
#
#   bash install-from-source.sh [options]
#
#   --ref NAME           branch or tag to build (default: apolox-master, the stable version; apolox-dev is the newest)
#   --repo ADDRESS       https address or local git folder with the source (default: the official repository of this fork)
#   --mode MODE          deb, user or files, see below
#   --prefix DIR         user mode: where to install (default: ~/.local/opt/dopamine, on a Mac ~/Applications/Dopamine.app)
#   --output DIR         files mode: where to put the finished package
#   --allow-no-sandbox   user mode on Linux: start Dopamine without Chromium's sandbox. Less safe, see below
#   --keep               do not remove the build folder at the end
#   --yes                do not ask before starting
#   --check              only check the options and this computer, change nothing (exit 3: tools are missing)
#   --uninstall          remove what user mode installed in --prefix. Settings, collection and music stay
#   --help               this text
#
# What it does:
#   1. Checks your system, and asks before doing anything (unless --yes).
#   2. Makes ONE temporary folder in ~/.cache (named dopamine-build.XXXXXX, with a marker file). Everything it downloads goes there:
#      the source, npm packages, the Electron runtime, and Node itself when your Node is not version 22 (checked against the
#      checksum written in this script).
#   3. Builds the app as a release build (no developer options).
#   4. Installs it (see modes) and deletes the temporary folder. The folder is only deleted when it is exactly the one this script
#      made: same path, a real folder (no link), inside ~/.cache, with the marker file in it.
#   Each step prints a line like "STEP 3/7 Getting the source code".
#
# Modes:
#   deb    (default where apt exists) builds a .deb and installs it with `sudo apt install`. Remove it later with `sudo apt remove dopamine`.
#   user   installs for your user only, no sudo. Remove it with: bash install-from-source.sh --uninstall
#          Note for Linux: Chromium's sandbox needs help from the system that only the .deb sets up. On Ubuntu 24.04 and newer the
#          app may refuse to start from here; --allow-no-sandbox then adds --no-sandbox to the menu entry, which makes Dopamine
#          less safe: a harmful file or web answer could do more damage. Prefer the deb.
#   files  builds the package (.deb, on a Mac .dmg) and copies it into --output DIR. Installs nothing.
#
# Needs: bash, git, curl, tar (for the deb also xz, apt and sudo), about 4 GB free in ~/.cache, and an internet connection (about
# 500 MB of downloads). Takes 3 to 15 minutes. Never run it as root. No compiler is needed: the install scripts of the npm packages
# are not run, which is also safer. Only old versions of Dopamine (before 3.4) need python3, make and g++ as well.
#
# Systems: Linux on x86_64 is tested. macOS (Apple chips and Intel) is EXPERIMENTAL: written with care, but nobody has tried it yet.
set -euo pipefail
unset CDPATH

# shellcheck disable=SC2034 # read by dopamine-installer.sh, so that it never drives a version it does not know
INSTALLER_PROTOCOL=1
OFFICIAL_REPO="https://github.com/ApoloxDragon/dopamine.git"
STABLE_REF="apolox-master"
NODE_VERSION="v22.24.0" # the major version the app is built and tested with (see .github/workflows)
# From https://nodejs.org/dist/<version>/SHASUMS256.txt, for node-<version>-<platform>.tar.gz. Change them with the version.
NODE_SHA256_LINUX_X64="041b90ba23e6cdf953295aa9eb437e4eba1e161eb492d52b63c1860ae428a463"
NODE_SHA256_DARWIN_X64="c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741"
NODE_SHA256_DARWIN_ARM64="3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b"
FOLDER_MARKER=".dopamine-installer-folder"
INSTALL_MARKER=".installed-by-dopamine-install-from-source"
INSTALL_MARKER_HEADER="dopamine installed from source, format 1"
DESKTOP_KEY="X-Dopamine-Installed-From-Source"
STEP_COUNT=7

say() { printf '== %s\n' "$*"; }
warn() { printf 'WARNING: %s\n' "$*" >&2; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
usage() { sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; }

step_name() {
    case "$1" in
        1) echo "Checking your computer" ;;
        2) echo "Getting the build tools" ;;
        3) echo "Getting the source code" ;;
        4) echo "Getting the parts it is made of" ;;
        5) echo "Building the app" ;;
        6) echo "Packing it" ;;
        7) echo "Putting it in place" ;;
    esac
}
step() { printf 'STEP %s/%s %s\n' "$1" "$STEP_COUNT" "$(step_name "$1")"; }

# ---- the computer ----
is_mac() { [ "$(uname -s)" = "Darwin" ]; }
has_apt() { ! is_mac && command -v apt >/dev/null 2>&1 && command -v dpkg >/dev/null 2>&1 && command -v sudo >/dev/null 2>&1; }

default_prefix() { if is_mac; then printf '%s' "$HOME/Applications/Dopamine.app"; else printf '%s' "$HOME/.local/opt/dopamine"; fi; }
data_home() { case "${XDG_DATA_HOME:-}" in /*) printf '%s' "$XDG_DATA_HOME" ;; *) printf '%s' "$HOME/.local/share" ;; esac; }
cache_home() { case "${XDG_CACHE_HOME:-}" in /*) printf '%s' "$XDG_CACHE_HOME" ;; *) printf '%s' "$HOME/.cache" ;; esac; }
desktop_file() { printf '%s' "$(data_home)/applications/dopamine.desktop"; }

# True when this Linux forbids what Chromium's sandbox needs, unless a package sets it up (Ubuntu 24.04 and newer do).
sandbox_needs_package() {
    local value
    ! is_mac || return 1
    value="$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || true)"
    [ "$value" != 1 ] || return 0
    value="$(cat /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null || true)"
    [ "$value" != 0 ] || return 0
    value="$(cat /proc/sys/user/max_user_namespaces 2>/dev/null || true)"
    [ "$value" = 0 ]
}

# Prints the names of missing tools. Only the .deb needs xz.
missing_tools() {
    local tool out=""
    if is_mac && ! xcode-select -p >/dev/null 2>&1; then
        printf 'xcode-command-line-tools' # without them git is only a stand-in that opens a window
        return 0
    fi
    for tool in git curl tar; do command -v "$tool" >/dev/null 2>&1 || out="$out $tool"; done
    if ! is_mac && [ "${1:-}" != user ]; then command -v xz >/dev/null 2>&1 || out="$out xz"; fi
    printf '%s' "${out# }"
}

# The command that installs the missing tools on this system, or nothing when we don't know.
tools_command() {
    if is_mac; then echo "xcode-select --install"
    elif has_apt; then echo "sudo apt install git curl tar xz-utils"
    elif command -v dnf >/dev/null 2>&1; then echo "sudo dnf install git curl tar xz"
    elif command -v pacman >/dev/null 2>&1; then echo "sudo pacman -S --needed git curl tar xz"
    elif command -v zypper >/dev/null 2>&1; then echo "sudo zypper install git curl tar xz"
    fi
}

# ---- checks of what people type. Each prints the problem and returns 1 when the value is not acceptable. ----
has_control_characters() { case "$1" in *[[:cntrl:]]*) return 0 ;; *) return 1 ;; esac; }

check_ref() {
    local LC_ALL=C
    local allowed='^[A-Za-z0-9._/-]+$'
    if [ -z "$1" ]; then echo "The version must not be empty."; return 1; fi
    if [ "${#1}" -gt 200 ]; then echo "The version name is too long."; return 1; fi
    if ! [[ "$1" =~ $allowed ]]; then echo "A version may only contain letters, digits and the characters . _ / -"; return 1; fi
    case "$1" in
        -*) echo "A version must not start with a dash."; return 1 ;;
        /*|*/|*//*|*..*|*.lock|.*|*/.*) echo "That is not a valid branch or tag name."; return 1 ;;
    esac
}

check_repo() {
    local LC_ALL=C
    local allowed='^https://[A-Za-z0-9][A-Za-z0-9.-]*/[A-Za-z0-9._/-]+$'
    if [ -z "$1" ]; then echo "The source must not be empty."; return 1; fi
    if [ "${#1}" -gt 1000 ]; then echo "The source address is too long."; return 1; fi
    if has_control_characters "$1"; then echo "The source contains characters that are not allowed."; return 1; fi
    if [[ "$1" =~ $allowed ]]; then return 0; fi
    case "$1" in
        -*) echo "The source must not start with a dash."; return 1 ;;
        *://*) echo "The source must be an https address (without user name or password) or a folder on this computer."; return 1 ;;
    esac
    if [ -d "$1" ] && [ -e "$1/.git" ]; then return 0; fi
    echo "The source must be an https address or a local git folder."
    return 1
}

# The path with links in its existing part resolved, so that a link to the home folder is recognised.
real_path_of() {
    local path="$1" rest="" base
    while [ ! -d "$path" ]; do
        rest="/$(basename -- "$path")$rest"
        path="$(dirname -- "$path")"
    done
    base="$(cd -P -- "$path" 2>/dev/null && pwd -P)" || return 1
    [ "$base" != / ] || base=""
    printf '%s' "$base$rest"
}

strip_slashes() {
    local path="$1"
    while [ "${#path}" -gt 1 ] && [ "${path%/}" != "$path" ]; do path="${path%/}"; done
    printf '%s' "$path"
}

# A folder that the app may be installed into (and removed from later).
check_prefix() {
    local path="$1" real home_real one other
    if [ -z "$path" ]; then echo "The install folder must not be empty."; return 1; fi
    if [ "${#path}" -gt 1000 ]; then echo "The install folder's path is too long."; return 1; fi
    if has_control_characters "$path"; then echo "The install folder contains characters that are not allowed."; return 1; fi
    case "$path" in
        /) echo "The install folder must not be the whole disk."; return 1 ;;
        /*) ;;
        *) echo "The install folder must be a full path that starts with /"; return 1 ;;
    esac
    case "$path" in *\\*|*\"*|*\'*|*\`*|*\$*|*%*) echo "The install folder must not contain quotes, backslashes, backticks, \$ or %"; return 1 ;; esac
    case "$path/" in */../*|*/./*|*//*) echo "The install folder must not contain . or .. or empty parts."; return 1 ;; esac
    if is_mac; then
        case "$path" in *.app) ;; *) echo "On a Mac the install folder must end in .app"; return 1 ;; esac
    fi
    real="$(real_path_of "$path")" || { echo "The install folder cannot be opened."; return 1; }
    home_real="$(cd -P -- "$HOME" && pwd -P)" || { echo "Your home folder cannot be opened."; return 1; }
    for one in "$path" "$real"; do
        for other in "$HOME" "$home_real"; do
            case "$other/" in "$one"/*) echo "The install folder must not be your home folder or a folder around it."; return 1 ;; esac
        done
    done
}

check_output() {
    if [ -z "$1" ]; then echo "The output folder must not be empty."; return 1; fi
    if has_control_characters "$1"; then echo "The output folder contains characters that are not allowed."; return 1; fi
    case "$1" in /*) ;; *) echo "The output folder must be a full path that starts with /"; return 1 ;; esac
    if [ -e "$1" ] && [ ! -d "$1" ]; then echo "The output folder is a file."; return 1; fi
}

# ---- temporary folders: the only things that are ever deleted as a whole ----
# make_own_folder NAME: makes ~/.cache/NAME.XXXXXX with a marker file that holds its path, and prints the path.
make_own_folder() {
    local cache folder
    cache="$(cache_home)"
    mkdir -p -- "$cache" || return 1
    folder="$(mktemp -d "$cache/$1.XXXXXX")" || return 1
    printf '%s\n' "$folder" > "$folder/$FOLDER_MARKER" || return 1
    printf '%s' "$folder"
}

is_own_folder() {
    local folder="${1:-}" name="${2:-}" cache suffix
    [ -n "$folder" ] && [ -n "$name" ] || return 1
    cache="$(cache_home)"
    case "$cache/" in */../*|*/./*) return 1 ;; esac
    suffix="${folder#"$cache/$name."}"
    [ "$suffix" != "$folder" ] || return 1
    case "$suffix" in ??????) ;; *) return 1 ;; esac
    case "$suffix" in *[!A-Za-z0-9]*) return 1 ;; esac
    [ "$(dirname -- "$folder")" = "$cache" ] || return 1
    [ -d "$folder" ] && [ ! -L "$folder" ] && [ -O "$folder" ] || return 1
    [ -f "$folder/$FOLDER_MARKER" ] && [ ! -L "$folder/$FOLDER_MARKER" ] || return 1
    [ "$(head -n 1 "$folder/$FOLDER_MARKER")" = "$folder" ]
}

# remove_own_folder PATH NAME: deletes a folder of make_own_folder NAME, and refuses anything else.
remove_own_folder() {
    if ! is_own_folder "${1:-}" "${2:-}"; then
        printf 'NOT removing "%s": it is not a folder this script made\n' "${1:-}" >&2
        return 1
    fi
    if is_mac; then
        rm -rf -- "${1:?}"
    else
        rm -rf --one-file-system -- "${1:?}"
    fi
}

# ---- a copy installed for one user. It is removed file by file from the list written when it was installed. ----
# On a Mac the list lies next to the app: a file inside would break the app's signature.
install_marker_of() {
    if is_mac; then printf '%s' "$(dirname -- "$1")/.$(basename -- "$1")$INSTALL_MARKER"; else printf '%s' "$1/$INSTALL_MARKER"; fi
}
app_sum() { if [ -f "$1/Contents/Resources/app.asar" ]; then cksum < "$1/Contents/Resources/app.asar"; else echo none; fi; }

is_installed_copy() {
    local marker
    [ -n "${1:-}" ] || return 1
    check_prefix "$1" >/dev/null || return 1
    [ -d "$1" ] && [ ! -L "$1" ] || return 1
    marker="$(install_marker_of "$1")"
    [ -f "$marker" ] && [ ! -L "$marker" ] || return 1
    [ "$(head -n 1 "$marker")" = "$INSTALL_MARKER_HEADER" ] || return 1
    # A Mac app that was replaced by hand (another version from the website) is not ours any more.
    if is_mac; then [ "$(sed -n 2p "$marker")" = "sum $(app_sum "$1")" ] || return 1; fi
}

write_file_list() { # write_file_list APP TARGET EXTRA_FILE...
    local app="$1" target="$2" extra
    shift 2
    {
        printf '%s\nsum %s\n' "$INSTALL_MARKER_HEADER" "$(if is_mac; then app_sum "$app"; else echo none; fi)"
        (cd -- "$app" && find . \( -type f -o -type l \) | sed 's/^\.\//file /')
        for extra in ${1+"$@"}; do printf 'file %s\n' "$extra"; done
    } > "$target"
}

# Deletes the files of a list in a folder, one by one, then the folders that are empty. Anything else stays.
remove_listed_files() {
    local folder="$1" list="$2" kind name part parent rest safe good=""
    [ -n "$folder" ] && [ -d "$folder" ] && [ ! -L "$folder" ] && [ -f "$list" ] || return 1
    while read -r kind name; do
        [ "$kind" = file ] && [ -n "$name" ] || continue
        case "/$name/" in */../*|*/./*|*//*) continue ;; esac
        part="$(dirname -- "$name")"
        if [ "$part" != . ] && [ "$part" != "$good" ]; then
            # Never through a link that somebody put in place of a folder.
            parent="$folder" rest="$part/" safe=1
            while [ -n "$rest" ]; do
                parent="$parent/${rest%%/*}"
                rest="${rest#*/}"
                if [ -L "$parent" ] || [ ! -d "$parent" ]; then safe=0; break; fi
            done
            [ "$safe" = 1 ] || continue
            good="$part"
        fi
        if [ -f "$folder/$name" ] || [ -L "$folder/$name" ]; then rm -f -- "${folder:?}/${name:?}"; fi
    done < "$list"
    find "$folder" -depth -type d ! -path "$folder" -exec rmdir {} \; 2>/dev/null || true
}

is_our_desktop_file() { # is_our_desktop_file FILE PREFIX
    [ -f "$1" ] && [ ! -L "$1" ] && grep -Fxq -- "$DESKTOP_KEY=$2" "$1"
}

# The folders where a copy of ours may be: the usual one, and the one our menu entry names.
installed_copies() {
    local usual named=""
    usual="$(default_prefix)"
    if is_installed_copy "$usual"; then printf '%s\n' "$usual"; fi
    if ! is_mac && [ -f "$(desktop_file)" ]; then
        named="$(sed -n "s/^$DESKTOP_KEY=//p" "$(desktop_file)" | head -n 1)"
        if [ -n "$named" ] && [ "$named" != "$usual" ] && is_installed_copy "$named"; then printf '%s\n' "$named"; fi
    fi
}

uninstall_copy() {
    local prefix="$1" marker desktop
    is_installed_copy "$prefix" || die "$prefix was not installed by this script (or its marker file is gone): not touching it"
    marker="$(install_marker_of "$prefix")"
    remove_listed_files "$prefix" "$marker"
    rm -f -- "${marker:?}"
    rmdir -- "$prefix" 2>/dev/null || true
    desktop="$(desktop_file)"
    if ! is_mac && is_our_desktop_file "$desktop" "$prefix"; then rm -f -- "${desktop:?}"; fi
    if [ -d "$prefix" ]; then
        say "removed Dopamine. $prefix has other files in it that this script did not put there, so the folder stays"
    else
        say "removed Dopamine from $prefix"
    fi
    say "your settings, collection and music were not touched"
}

STAGE=""         # the new copy while it is being put in place
OLD_COPY=""      # the copy it replaces, moved aside for a moment
OLD_COPY_HOME="" # where that one belongs
install_copy() { # install_copy BUILT_APP PREFIX
    local app="$1" prefix="$2" parent list="$WORK/installed-files"
    parent="$(dirname -- "$prefix")"
    mkdir -p -- "$parent"
    if is_mac; then write_file_list "$app" "$list"; else write_file_list "$app" "$list" dopamine.png; fi
    STAGE="$(mktemp -d "$parent/.dopamine-new.XXXXXX")"
    cp -a "$app/." "$STAGE/"
    if ! is_mac; then
        cp -- "$WORK/src/build/icons/512x512.png" "$STAGE/dopamine.png"
        cp -- "$list" "$(install_marker_of "$STAGE")"
    fi
    chmod 755 "$STAGE"
    if [ -e "$prefix" ] || [ -L "$prefix" ]; then
        is_installed_copy "$prefix" || die "$prefix was not made by this script: not touching it (use --prefix)"
        cp -- "$(install_marker_of "$prefix")" "$WORK/old-installed-files"
        OLD_COPY_HOME="$prefix"
        OLD_COPY="$(mktemp -d "$prefix.old.XXXXXX")"
        rmdir -- "$OLD_COPY"
        mv -- "$prefix" "$OLD_COPY"
    fi
    mv -- "$STAGE" "$prefix" # when this fails, cleanup puts the old copy back
    STAGE=""
    if is_mac; then cp -- "$list" "$(install_marker_of "$prefix")"; fi
    if [ -n "$OLD_COPY" ]; then
        remove_listed_files "$OLD_COPY" "$WORK/old-installed-files"
        is_mac || rm -f -- "${OLD_COPY:?}/${INSTALL_MARKER:?}"
        rmdir -- "$OLD_COPY" 2>/dev/null || say "the folder that was replaced had other files in it; they are in $OLD_COPY"
        OLD_COPY=""
    fi
}

write_desktop_file() { # write_desktop_file PREFIX EXTRA_ARGUMENTS
    local file new
    file="$(desktop_file)"
    if { [ -e "$file" ] || [ -L "$file" ]; } && ! grep -q "^$DESKTOP_KEY=" "$file" 2>/dev/null; then
        warn "$file exists and is not from this script: left as it is, so the menu entry does not start this copy"
        return 0
    fi
    mkdir -p -- "$(dirname -- "$file")"
    new="$(mktemp "$file.XXXXXX")"
    cat > "$new" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Dopamine
Comment=The audio player that keeps it simple
Exec="$1/dopamine"$2 %U
Icon=$1/dopamine.png
Terminal=false
StartupWMClass=Dopamine
Categories=AudioVideo;Audio;Player;
MimeType=audio/mpeg;audio/flac;audio/ogg;audio/x-opus+ogg;audio/mp4;audio/wav;
$DESKTOP_KEY=$1
DESKTOP
    chmod 644 "$new"
    mv -f -- "$new" "$file"
}

# ---- the build ----
WORK=""
KEEP=0

cleanup() {
    local status=$?
    set +e # one thing that fails, or a closed terminal, must not stop the rest
    trap '' INT TERM HUP
    cd /
    if [ -n "$OLD_COPY" ] && [ -d "$OLD_COPY" ] && [ ! -e "$OLD_COPY_HOME" ]; then
        mv -- "$OLD_COPY" "$OLD_COPY_HOME" && say "put the copy that was installed before back in $OLD_COPY_HOME"
    fi
    if [ -n "$STAGE" ] && [ -d "$STAGE" ] && [ -f "$WORK/installed-files" ]; then
        remove_listed_files "$STAGE" "$WORK/installed-files" || true
        rm -f -- "${STAGE:?}/${INSTALL_MARKER:?}"
        rmdir -- "$STAGE" 2>/dev/null || warn "could not remove $STAGE"
    fi
    if [ -n "$WORK" ]; then
        if [ "$KEEP" = 1 ]; then
            say "kept the build folder: $WORK"
        else
            say "removing the build folder (source, Node, npm packages, Electron)"
            # A second try after a moment: a program that was just stopped may still have written a file.
            remove_own_folder "$WORK" dopamine-build || { sleep 2; remove_own_folder "$WORK" dopamine-build; } || warn "could not remove $WORK"
        fi
    fi
    exit "$status"
}

# Runs a build command with a home folder of its own, so that no tool leaves caches or settings in yours.
in_build() {
    (
        export npm_config_userconfig="${npm_config_userconfig:-${NPM_CONFIG_USERCONFIG:-$HOME/.npmrc}}"
        export HOME="$WORK/home" TMPDIR="$WORK/tmp"
        export XDG_CACHE_HOME="$WORK/home/.cache" XDG_CONFIG_HOME="$WORK/home/.config"
        export XDG_DATA_HOME="$WORK/home/.local/share" XDG_STATE_HOME="$WORK/home/.local/state"
        # Only for the tools that look at them. Electron's download follows HOME and XDG_CACHE_HOME above, whatever these say.
        export electron_config_cache="$WORK/electron-cache" ELECTRON_CACHE="$WORK/electron-cache"
        export ELECTRON_BUILDER_CACHE="$WORK/electron-builder-cache"
        export npm_config_cache="$WORK/npm-cache" npm_config_devdir="$WORK/node-gyp"
        export npm_config_update_notifier=false npm_config_fund=false npm_config_audit=false
        export CI=true NG_CLI_ANALYTICS=false
        cd -- "$WORK/src"
        "$@"
    )
}

# The database library comes with a finished file for each system. Old versions of Dopamine use one that must be built.
prepare_database() { # prepare_database ARCH
    local platform=linux missing=""
    ! is_mac || platform=darwin
    if [ -f "$WORK/src/node_modules/better-sqlite3/prebuilds/$platform-$1.node" ]; then return 0; fi
    command -v python3 >/dev/null 2>&1 || missing="$missing python3"
    command -v make >/dev/null 2>&1 || missing="$missing make"
    command -v g++ >/dev/null 2>&1 || command -v c++ >/dev/null 2>&1 || missing="$missing g++"
    [ -z "$missing" ] || die "this version of Dopamine can only be built with these tools, which are missing:$missing"
    say "building the database library"
    in_build npx --no-install electron-builder install-app-deps "--$1"
}

file_sha256() { if is_mac; then shasum -a 256 "$1"; else sha256sum "$1"; fi | awk '{print $1}'; }

prepare_node() {
    local found="" platform sum file
    if command -v node >/dev/null 2>&1 && [ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null)" = "22" ]; then
        # The real program, not the stand-in of a version manager, which would not find its settings during the build.
        found="$(dirname -- "$(node -p 'process.execPath')")"
        if [ -x "$found/node" ] && [ -x "$found/npm" ]; then
            export PATH="$found:$PATH"
            say "using your Node $(node -v)"
            return 0
        fi
    fi
    case "$(uname -s)-$(uname -m)" in
        Linux-x86_64) platform=linux-x64; sum="$NODE_SHA256_LINUX_X64" ;;
        Darwin-x86_64) platform=darwin-x64; sum="$NODE_SHA256_DARWIN_X64" ;;
        Darwin-arm64) platform=darwin-arm64; sum="$NODE_SHA256_DARWIN_ARM64" ;;
        *) die "there is no Node for this computer" ;;
    esac
    say "downloading Node $NODE_VERSION from nodejs.org (into the build folder only)"
    file="node-$NODE_VERSION-$platform"
    curl -fsSL --proto '=https' --tlsv1.2 --connect-timeout 30 --max-time 1800 --max-filesize 200000000 \
        -o "$WORK/$file.tar.gz" "https://nodejs.org/dist/$NODE_VERSION/$file.tar.gz" || die "could not download Node"
    [ "$(file_sha256 "$WORK/$file.tar.gz")" = "$sum" ] || die "the checksum of Node does not match"
    tar -xzf "$WORK/$file.tar.gz" -C "$WORK"
    export PATH="$WORK/$file/bin:$PATH"
    say "Node $(node -v), checksum verified"
}

first_match() { # first_match PATTERN: the first existing path. The pattern comes from this script only.
    local match
    # shellcheck disable=SC2086 # the pattern must be expanded, and has no spaces
    for match in $1; do if [ -e "$match" ]; then printf '%s' "$match"; return 0; fi; done
    return 1
}

copy_package() { # copy_package FILE FOLDER: never overwrites
    local name="${1##*/}" target number=2
    mkdir -p -- "$2"
    target="$2/$name"
    while [ -e "$target" ] || [ -L "$target" ]; do
        target="$2/${name%.*}-$number.${name##*.}"
        number=$((number + 1))
    done
    cp -- "$1" "$target"
    say "copied to $target"
}

main() {
    local repo="$OFFICIAL_REPO" ref="$STABLE_REF" mode="" prefix="" output="" yes=0 no_sandbox=0 check_only=0 uninstall=0
    local why missing cache free_kb parent answer arch installs builder_args package app extra=""

    while [ $# -gt 0 ]; do
        case "$1" in
            --repo|--ref|--mode|--prefix|--output)
                [ $# -ge 2 ] && [ -n "$2" ] || die "$1 needs a value"
                case "$1" in
                    --repo) repo="$2" ;;
                    --ref) ref="$2" ;;
                    --mode) mode="$2" ;;
                    --prefix) prefix="$2" ;;
                    --output) output="$2" ;;
                esac
                shift 2
                ;;
            --keep) KEEP=1; shift ;;
            --yes|-y) yes=1; shift ;;
            --allow-no-sandbox) no_sandbox=1; shift ;;
            --check) check_only=1; shift ;;
            --uninstall) uninstall=1; shift ;;
            -h|--help) usage; exit 0 ;;
            *) printf 'Unknown option: %q\nSee: bash install-from-source.sh --help\n' "$1" >&2; exit 1 ;;
        esac
    done

    [ "$(id -u)" -ne 0 ] || die "do not run this as root: it runs the build scripts of hundreds of npm packages. It asks for sudo only to install the .deb."
    case "${HOME:-}" in /?*) [ -d "$HOME" ] || die "your home folder does not exist" ;; *) die "HOME is not set to your home folder" ;; esac
    case "$(uname -s)" in Linux|Darwin) ;; *) die "this script is for Linux and macOS. For Windows there is a normal installer on the releases page" ;; esac
    [ -n "$prefix" ] || prefix="$(default_prefix)"
    prefix="$(strip_slashes "$prefix")"
    why="$(check_prefix "$prefix")" || die "$why (--prefix)"

    if [ "$uninstall" = 1 ]; then
        is_installed_copy "$prefix" || die "$prefix was not installed by this script (or its marker file is gone): not touching it"
        if [ "$yes" != 1 ]; then
            read -r -p "Remove Dopamine from $prefix? [y/N] " answer || answer=""
            [[ "$answer" =~ ^[Yy]$ ]] || die "stopped, nothing was changed"
        fi
        uninstall_copy "$prefix"
        exit 0
    fi

    step 1
    # ---- checks ----
    case "$(uname -s)-$(uname -m)" in
        Linux-x86_64|Darwin-x86_64) arch=x64 ;;
        Darwin-arm64) arch=arm64 ;;
        *) die "this kind of computer is not supported yet (found $(uname -s) on $(uname -m); on Linux only x86_64)" ;;
    esac
    why="$(check_ref "$ref")" || die "$why (--ref)"
    why="$(check_repo "$repo")" || die "$why (--repo)"
    case "$repo" in https://*) ;; *) repo="$(cd -- "$repo" && pwd)" || die "cannot open the source folder" ;; esac
    if [ -z "$mode" ]; then if has_apt; then mode=deb; else mode=user; fi; fi
    case "$mode" in
        deb) has_apt || die "--mode deb needs apt and sudo; use --mode user" ;;
        files)
            [ -n "$output" ] || die "--mode files needs --output DIR"
            case "$output" in /*) ;; *) output="$PWD/$output" ;; esac
            output="$(strip_slashes "$output")"
            why="$(check_output "$output")" || die "$why (--output)"
            ;;
        user)
            if { [ -e "$prefix" ] || [ -L "$prefix" ]; } && ! is_installed_copy "$prefix"; then
                die "$prefix exists and was not made by this script: not touching it (use --prefix)"
            fi
            parent="$(dirname -- "$prefix")"
            while [ ! -e "$parent" ]; do parent="$(dirname -- "$parent")"; done
            [ -d "$parent" ] && [ -w "$parent" ] || die "you may not write to $parent (--prefix)"
            ;;
        *) die "--mode must be deb, user or files" ;;
    esac
    cache="$(cache_home)"
    parent="$cache"
    while [ ! -e "$parent" ]; do parent="$(dirname -- "$parent")"; done
    free_kb="$(df -Pk "$parent" | awk 'NR==2 {print $4}')"
    case "$free_kb" in ''|*[!0-9]*) free_kb=0 ;; esac
    [ "$free_kb" -ge 4000000 ] || die "less than 4 GB free in $cache"
    missing="$(missing_tools "$mode")"
    if [ -n "$missing" ]; then
        printf 'MISSING %s\n' "$missing"
        printf 'ERROR: these tools are missing: %s\n' "$missing" >&2
        why="$(tools_command)"
        [ -z "$why" ] || printf 'You can install them with: %s\n' "$why" >&2
        exit 3
    fi

    case "$mode" in
        deb) installs="a .deb with sudo apt" ;;
        user) installs="$prefix, your user only" ;;
        files) installs="nothing; copies the package to $output" ;;
    esac
    printf 'Dopamine, built from source\n  source:   %s (%s)\n  mode:     %s\n  work in:  %s/dopamine-build.XXXXXX (%s)\n  installs: %s\n' \
        "$repo" "$ref" "$mode" "$cache" "$(if [ "$KEEP" = 1 ]; then echo "kept"; else echo "removed at the end"; fi)" "$installs"
    ! is_mac || say "macOS is experimental: nobody has tested this script on a Mac yet"
    if [ "$mode" = user ] && [ "$no_sandbox" != 1 ] && sandbox_needs_package; then
        warn "this system may refuse to start Dopamine from here, because its sandbox needs the .deb. See --help"
    fi
    if [ "$check_only" = 1 ]; then
        say "everything is fine, nothing was changed"
        exit 0
    fi
    if [ "$yes" != 1 ]; then
        read -r -p "Go on? [y/N] " answer || answer=""
        [[ "$answer" =~ ^[Yy]$ ]] || die "stopped, nothing was changed"
    fi

    # ---- the one temporary folder ----
    trap cleanup EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM HUP
    WORK="$(make_own_folder dopamine-build)" || die "could not make a folder in $cache"
    printf 'WORKDIR %s\n' "$WORK"
    mkdir -p -- "$WORK/home" "$WORK/tmp"

    step 2
    prepare_node

    step 3
    GIT_TERMINAL_PROMPT=0 git -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=60 -c advice.detachedHead=false \
        clone --quiet --depth 1 --branch "$ref" -- "$repo" "$WORK/src" || die "could not get the source ($ref from $repo)"
    [ -f "$WORK/src/package.json" ] && [ -f "$WORK/src/electron-builder.config.js" ] || die "that source is not Dopamine"
    say "building commit $(git -C "$WORK/src" rev-parse --short HEAD), version $(in_build node -p 'const p = require("./package.json"); p.version + (p.versionSuffix ? "-" + p.versionSuffix : "")')"

    step 4
    # --ignore-scripts: hundreds of packages, and none of them gets to run code just because it was downloaded.
    in_build npm ci --ignore-scripts --include=dev --no-audit --no-fund --loglevel=error
    prepare_database "$arch"

    step 5
    in_build npm pkg set apoloxChannel=release # a normal build for use, without developer options and the dev warning
    if [ -f "$WORK/src/scripts/dev/check-release-channel.js" ]; then in_build node scripts/dev/check-release-channel.js; fi
    in_build npm run --silent build:prod

    step 6
    if is_mac; then builder_args=(--mac dir); else builder_args=(--linux dir); fi
    if [ "$mode" != user ]; then
        if is_mac; then builder_args=(--mac dmg); else builder_args=(--linux deb); fi
    fi
    in_build npx --no-install electron-builder build "${builder_args[@]}" "--$arch" --config electron-builder.config.js -c.npmRebuild=false

    step 7
    cd -- "$WORK/src/release"
    case "$mode" in
        deb)
            package="$(first_match './*.deb')" || die "the build has no .deb"
            say "installing ${package#./} (asks for your password)"
            # --reinstall: the same version again, built from newer source. --allow-downgrades: back from the newest to the stable one.
            sudo apt install -y --reinstall --allow-downgrades "$PWD/${package#./}"
            say "installed. Start 'Dopamine' from your menu. Remove it with: sudo apt remove dopamine"
            ;;
        files)
            if is_mac; then package="$(first_match './*.dmg')"; else package="$(first_match './*.deb')"; fi || die "the build has no package"
            copy_package "$PWD/${package#./}" "$output"
            ;;
        user)
            if is_mac; then
                app="$(first_match './mac*/Dopamine.app')" && [ -x "$app/Contents/MacOS/Dopamine" ] || die "the build has no Dopamine.app"
            else
                app="./linux-unpacked"
                [ -x "$app/dopamine" ] || die "the build has no linux-unpacked/dopamine"
            fi
            say "installing into $prefix"
            install_copy "$PWD/${app#./}" "$prefix"
            if is_mac; then
                say "installed. Open 'Dopamine' in the Applications folder of your home folder"
            else
                [ "$no_sandbox" != 1 ] || extra=" --no-sandbox"
                write_desktop_file "$prefix" "$extra"
                say "installed. Start 'Dopamine' from your menu, or run: $prefix/dopamine"
            fi
            say "remove it with: bash install-from-source.sh --uninstall --prefix $(printf '%q' "$prefix")"
            ;;
    esac
    say "done"
}

# Only when run, not when dopamine-installer.sh or the tests read the functions. At the very end, so half a download does nothing.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then main ${1+"$@"}; fi
