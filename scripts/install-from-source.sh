#!/usr/bin/env bash
# Builds Dopamine (ApoloxDragon's fork) from its open source code on your own computer, installs it, and removes everything it
# needed for the build. Nothing is trusted but the code you read here and the source you choose.
# Want menus and explanations instead of options? Run dopamine-installer.sh, it uses this script.
#
#   bash install-from-source.sh [options]
#
#   --ref NAME           branch or tag to build (default: apolox-master, the stable version; apolox-dev is the newest)
#   --repo ADDRESS       https address or local git folder with the source (default: the official repository of this fork)
#   --mode MODE          deb, rpm, pacman, appimage, user or files, see below (default: the best one for this system)
#   --prefix DIR         user mode: where to install (default: ~/.local/opt/dopamine, on a Mac ~/Applications/Dopamine.app)
#   --output DIR         files mode: where to put the finished package. appimage mode: the folder for the file (default: ~/Applications)
#   --package KIND       files mode: deb, rpm, pacman or appimage (default: the kind this system uses)
#   --assume-distro F    treat this system as debian, fedora, suse, arch or other, whatever it says it is
#   --allow-no-sandbox   user mode on Linux: start Dopamine without Chromium's sandbox. Less safe, see below
#   --install-tools      install missing build tools with sudo, and remove exactly those again at the end
#   --remove-tools       remove the build tools that an earlier run installed and left, nothing else
#   --keep               do not remove the build folder at the end
#   --yes                do not ask before starting
#   --check              only check the options and this computer, change nothing (exit 3: tools are missing)
#   --detect             only show what this script finds out about your system, and which modes it offers
#   --uninstall          remove what user mode installed in --prefix; with --mode deb, rpm or pacman the package; with
#                        --mode appimage the file in --output. Settings, collection and music stay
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
#   deb       (Debian, Ubuntu, Mint, ...) builds a .deb and installs it with `sudo apt install`
#   rpm       (Fedora, RHEL, Rocky, Alma, openSUSE, ...) builds an .rpm and installs it with `sudo dnf install` or `sudo zypper install`
#   pacman    (Arch, Manjaro, EndeavourOS, ...) builds a pacman package and installs it with `sudo pacman -U`
#   appimage  builds one single file that runs by itself. No sudo, no menu entry; you can move it
#   user      installs for your user only, no sudo.
#             Note for Linux: Chromium's sandbox needs help from the system that only a package sets up. On Ubuntu 24.04 and newer
#             the app may refuse to start from here; --allow-no-sandbox then adds --no-sandbox to the menu entry, which makes
#             Dopamine less safe: a harmful file or web answer could do more damage. Prefer the package. (An AppImage switches the
#             sandbox off by itself on such systems.)
#   files     builds a package (see --package, on a Mac a .dmg) and copies it into --output DIR. Installs nothing.
#   How to remove each one again is printed at the end, and is under --uninstall above.
#
# Needs: bash, git, curl, tar, find, awk, about 4 GB free in ~/.cache, and an internet connection (about 500 MB of downloads). Package
# modes also need sudo and a few tools of your system (deb: ar, xz; rpm: rpmbuild; pacman: bsdtar, xz; all three: libcrypt.so.1). It
# says which ones are missing. Takes 3 to 15 minutes. Never run it as root. No compiler is needed: the install scripts of the npm
# packages are not run, which is also safer. Only old versions of Dopamine (before 3.4) need python3, make and g++ as well.
#
# Systems: Linux with glibc 2.34 or newer (2021), on x86_64. EXPERIMENTAL, written with care, but nobody has tried them yet: Linux on
# ARM (aarch64), and macOS (Apple chips and Intel).
set -euo pipefail
unset CDPATH

# shellcheck disable=SC2034 # read by dopamine-installer.sh, so that it never drives a version it does not know
INSTALLER_PROTOCOL=2
OFFICIAL_REPO="https://github.com/ApoloxDragon/dopamine.git"
STABLE_REF="apolox-master"
NODE_VERSION="v22.24.0" # the major version the app is built and tested with (see .github/workflows)
# From https://nodejs.org/dist/<version>/SHASUMS256.txt, for node-<version>-<platform>.tar.gz. Change them with the version.
NODE_SHA256_LINUX_X64="041b90ba23e6cdf953295aa9eb437e4eba1e161eb492d52b63c1860ae428a463"
NODE_SHA256_LINUX_ARM64="c43161714546e5d65752727747aa2cec49248b03429bc26d406a8c1b097cee85"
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

# ---- which system is this ----
# os-release is text from outside: it is only read, never run (no `. /etc/os-release`), and only cleaned words are kept.
ROOT_DIR="" # only the tests change this: a folder with pretended system files
ASSUME_FAMILY="" # --assume-distro
OS_ID="" OS_LIKE="" OS_VERSION="" OS_VARIANT="" OS_NAME=""

clean_word() { # prints an identifier (small letters, digits, . _ -) or nothing
    local LC_ALL=C
    local word allowed='^[a-z0-9][a-z0-9._-]*$'
    [ "${#1}" -le 64 ] || return 0
    word="$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')"
    if [[ "$word" =~ $allowed ]]; then printf '%s' "$word"; fi
}

clean_name() { # prints a name that is safe to show, or nothing
    [ "${#1}" -le 200 ] || return 0
    if has_control_characters "$1"; then return 0; fi
    printf '%s' "$1" | LC_ALL=C tr -cd 'A-Za-z0-9 ._()+/:,!-' | cut -c 1-60
}

read_os_release() { # sets OS_ID, OS_LIKE, OS_VERSION, OS_VARIANT and OS_NAME
    local file="" one line key value word words count=0 plain_name=""
    OS_ID="" OS_LIKE="" OS_VERSION="" OS_VARIANT="" OS_NAME=""
    for one in "$ROOT_DIR/etc/os-release" "$ROOT_DIR/usr/lib/os-release"; do
        if [ -f "$one" ] && [ -r "$one" ]; then file="$one"; break; fi
    done
    [ -n "$file" ] || return 0
    while IFS= read -r line && [ "$count" -lt 200 ]; do
        count=$((count + 1))
        key="${line%%=*}" value="${line#*=}"
        case "$key" in ID|ID_LIKE|VERSION_ID|VARIANT_ID|NAME|PRETTY_NAME) ;; *) continue ;; esac
        case "$value" in \"*\") value="${value#\"}" value="${value%\"}" ;; \'*\') value="${value#\'}" value="${value%\'}" ;; esac
        case "$key" in
            ID) OS_ID="$(clean_word "$value")" ;;
            VERSION_ID) OS_VERSION="$(clean_word "$value")" ;;
            VARIANT_ID) OS_VARIANT="$(clean_word "$value")" ;;
            NAME) plain_name="$(clean_name "$value")" ;;
            PRETTY_NAME) OS_NAME="$(clean_name "$value")" ;;
            ID_LIKE)
                OS_LIKE=""
                [ "${#value}" -le 300 ] || continue
                IFS=' ' read -r -a words <<< "$value"
                for one in ${words[@]+"${words[@]}"}; do
                    word="$(clean_word "$one")"
                    [ -z "$word" ] || OS_LIKE="${OS_LIKE:+$OS_LIKE }$word"
                done
                ;;
        esac
    done <<< "$(head -c 65536 "$file" 2>/dev/null | LC_ALL=C tr -d '\000\r')"
    [ -n "$OS_NAME" ] || OS_NAME="$plain_name"
    [ -n "$OS_NAME" ] || OS_NAME="$OS_ID"
}

family_of_id() { # the family of one ID or ID_LIKE word, or nothing
    case "$1" in
        debian|ubuntu|linuxmint|pop|zorin|elementary|kali|raspbian|mx|neon|devuan) echo debian ;;
        fedora|rhel|rocky|almalinux|centos|nobara|bazzite|ol|ultramarine) echo fedora ;;
        suse|opensuse|opensuse-*|sles|sled|sl-micro|sle-micro) echo suse ;;
        arch|manjaro|endeavouros|cachyos|garuda|steamos|artix) echo arch ;;
        alpine|postmarketos) echo musl ;;
        nixos|guix) echo nixos ;;
        void|gentoo|solus|slackware) echo other ;;
    esac
}

# A package manager counts only with the database program it works with: many systems have a lone `rpm` or `dpkg` as an extra tool.
has_manager() {
    case "$1" in
        apt) command -v apt >/dev/null 2>&1 && command -v dpkg >/dev/null 2>&1 ;;
        dnf) command -v rpm >/dev/null 2>&1 && [ -n "$(dnf_name)" ] ;;
        zypper) command -v zypper >/dev/null 2>&1 && command -v rpm >/dev/null 2>&1 ;;
        pacman) command -v pacman >/dev/null 2>&1 ;;
        *) return 1 ;;
    esac
}
dnf_name() { if command -v dnf >/dev/null 2>&1; then echo dnf; elif command -v yum >/dev/null 2>&1; then echo yum; fi; }
manager_of_family() { case "$1" in debian) echo apt ;; fedora) echo dnf ;; suse) echo zypper ;; arch) echo pacman ;; esac; }
family_of_manager() { case "$1" in apt) echo debian ;; dnf) echo fedora ;; zypper) echo suse ;; pacman) echo arch ;; esac; }
package_of_family() { case "$1" in debian) echo deb ;; fedora|suse) echo rpm ;; arch) echo pacman ;; esac; }

is_admin() { # people in these groups may normally use sudo. openSUSE asks everybody for the administrator's password instead
    [ "$SYS_FAMILY" != suse ] || return 0
    case " $(id -nG 2>/dev/null) " in *' sudo '*|*' admin '*|*' wheel '*) return 0 ;; *) return 1 ;; esac
}

# Systems that replace themselves as a whole: what a package manager adds is refused, or gone after the next update.
is_fixed_system() {
    [ ! -e "$ROOT_DIR/run/ostree-booted" ] || return 0
    case "$OS_ID" in steamos|opensuse-microos|opensuse-leap-micro|opensuse-aeon|opensuse-kalpa|sl-micro|sle-micro) return 0 ;; esac
    ! command -v transactional-update >/dev/null 2>&1 || return 0
    [ -r "$ROOT_DIR/proc/mounts" ] || return 1
    # The last line of a place counts.
    [ "$(awk '$2 == "/" || $2 == "/usr" { ro[$2] = ("," $4 ",") ~ /,ro,/ } END { print (ro["/"] || ro["/usr"]) ? "yes" : "no" }' "$ROOT_DIR/proc/mounts" 2>/dev/null)" = yes ]
}

# True when the system's C library is too old for the database library in the app (built for glibc 2.34).
is_old_glibc() {
    local version allowed='^glibc ([0-9]{1,3})\.([0-9]{1,3})'
    version="$(getconf GNU_LIBC_VERSION 2>/dev/null || true)"
    [[ "$version" =~ $allowed ]] || return 1
    [ "${BASH_REMATCH[1]}" -lt 2 ] || { [ "${BASH_REMATCH[1]}" -eq 2 ] && [ "${BASH_REMATCH[2]}" -lt 34 ]; }
}
is_musl() {
    local one
    case "$(getconf GNU_LIBC_VERSION 2>/dev/null || true)" in 'glibc '*) return 1 ;; esac
    for one in "$ROOT_DIR"/lib/ld-musl-*; do if [ -e "$one" ]; then return 0; fi; done
    return 1
}

SYS_FAMILY="" SYS_MANAGER="" SYS_ARCH="" SYS_KNOWN="" SYS_PROBLEM="" SYS_FIXED=0 SYS_NOTES="" WAYS="" BEST=""
# Sets the variables above. By ID, then ID_LIKE, then the package managers that are really there.
#   SYS_KNOWN    yes, similar (only recognised by its package manager), no
#   SYS_PROBLEM  why Dopamine cannot run here: cpu, musl, glibc or nixos
#   WAYS, BEST   the modes that work here, and the one to recommend
detect_system() {
    local word one package=""
    SYS_FAMILY="" SYS_MANAGER="" SYS_ARCH="" SYS_KNOWN=yes SYS_PROBLEM="" SYS_FIXED=0 SYS_NOTES="" WAYS="user files" BEST=user
    case "$(uname -m)" in x86_64|amd64) SYS_ARCH=x64 ;; aarch64|arm64) SYS_ARCH=arm64 ;; *) SYS_PROBLEM=cpu ;; esac
    if is_mac; then SYS_FAMILY=mac OS_NAME=macOS; return 0; fi
    # A Raspberry Pi can have a 64-bit kernel under a 32-bit system.
    if [ "$(getconf LONG_BIT 2>/dev/null || echo 64)" = 32 ]; then SYS_ARCH="" SYS_PROBLEM=cpu; fi
    read_os_release
    for word in $OS_ID $OS_LIKE; do # cleaned words: no spaces, no patterns
        SYS_FAMILY="$(family_of_id "$word")"
        [ -z "$SYS_FAMILY" ] || break
    done
    if [ -z "$SYS_FAMILY" ]; then
        SYS_KNOWN=no SYS_FAMILY=other
        for one in apt dnf zypper pacman; do
            has_manager "$one" || continue
            if [ "$SYS_KNOWN" = similar ]; then SYS_KNOWN=no SYS_FAMILY=other; break; fi # two of them: no guessing
            SYS_KNOWN=similar SYS_FAMILY="$(family_of_manager "$one")"
        done
    fi
    if [ "$SYS_FAMILY" = musl ] || is_musl; then SYS_FAMILY=other SYS_PROBLEM="${SYS_PROBLEM:-musl}"; fi
    [ -n "$SYS_PROBLEM" ] || ! is_old_glibc || SYS_PROBLEM=glibc
    if [ "$SYS_FAMILY" = nixos ] || [ -e "$ROOT_DIR/etc/NIXOS" ]; then SYS_FAMILY=other SYS_PROBLEM="${SYS_PROBLEM:-nixos}"; fi
    if [ -n "$ASSUME_FAMILY" ]; then
        SYS_FAMILY="$ASSUME_FAMILY" SYS_KNOWN=yes
        [ "$SYS_PROBLEM" != nixos ] || SYS_PROBLEM=""
    fi
    one="$(manager_of_family "$SYS_FAMILY")"
    if [ -n "$one" ] && has_manager "$one"; then SYS_MANAGER="$one"; fi
    if is_fixed_system; then SYS_FIXED=1; fi
    if grep -qi microsoft "$ROOT_DIR/proc/version" 2>/dev/null; then SYS_NOTES="wsl"; fi
    if [ -e "$ROOT_DIR/run/.containerenv" ] || [ -e "$ROOT_DIR/.dockerenv" ]; then SYS_NOTES="${SYS_NOTES:+$SYS_NOTES }container"; fi

    WAYS="user appimage files"
    if [ -n "$SYS_MANAGER" ] && [ "$SYS_FIXED" = 0 ] && command -v sudo >/dev/null 2>&1; then
        package="$(package_of_family "$SYS_FAMILY")"
        WAYS="$package $WAYS"
        if is_admin && { [ "$SYS_KNOWN" = yes ] || sandbox_needs_package; }; then BEST="$package"; fi
    fi
    if [ -n "$SYS_PROBLEM" ]; then WAYS="" BEST=""; fi
}
is_way() { case " $WAYS " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }

system_problem() { # why it cannot work here, in plain words
    case "$SYS_PROBLEM" in
        cpu) echo "Dopamine needs a 64-bit system on a normal PC (x86_64) or on ARM (aarch64). This one is $(clean_name "$(uname -m)") or 32-bit." ;;
        musl) echo "This system is built on musl (like Alpine Linux), and the engine inside Dopamine (Electron) only exists for systems with glibc. It cannot run here, however it is installed." ;;
        glibc) echo "This system is too old for Dopamine: it needs glibc 2.34 or newer, so for example Ubuntu 22.04, Linux Mint 21, Debian 12, Fedora 35, RHEL 9 or something newer." ;;
        nixos) echo "NixOS and Guix cannot start programs that were built the usual way, so this installer cannot help there. If you have set up nix-ld, you can still try --assume-distro other." ;;
    esac
}

system_line() { # "Fedora Linux 41 (x86_64), package manager dnf"
    printf '%s (%s)' "${OS_NAME:-an unknown system}" "$(clean_name "$(uname -m)")"
    [ -z "$SYS_MANAGER" ] || printf ', package manager %s' "$(if [ "$SYS_MANAGER" = dnf ]; then dnf_name; else echo "$SYS_MANAGER"; fi)"
}

system_report() { # everything that is known about this system, cleaned; for --detect and for bug reports
    local one managers=""
    for one in apt dnf zypper pacman; do ! has_manager "$one" || managers="${managers:+$managers }$one"; done
    printf 'NAME %s\nID %s\nID_LIKE %s\nVERSION %s\nVARIANT %s\nCPU %s\nMANAGERS %s\n' \
        "$OS_NAME" "$OS_ID" "$OS_LIKE" "$OS_VERSION" "$OS_VARIANT" "$(clean_name "$(uname -m)")" "$managers"
    printf 'FAMILY %s\nKNOWN %s\nFIXED %s\nNOTES %s\nPROBLEM %s\nWAYS %s\nBEST %s\n' \
        "$SYS_FAMILY" "$SYS_KNOWN" "$SYS_FIXED" "$SYS_NOTES" "$SYS_PROBLEM" "$WAYS" "$BEST"
}

# ---- the tools a build needs, and the packages they come in ----
# Found by trying each package type in clean Debian, Fedora, openSUSE and Arch containers. electron-builder brings its own packing
# program (fpm, which downloads with a checksum), but that one needs, from your system:
#   deb: ar, xz    rpm: rpmbuild    pacman: bsdtar, xz    and for all three libcrypt.so.1, which new systems left out.
# An AppImage and the copy for one user need nothing more than getting the source does.
has_old_crypt() { PATH="$PATH:/usr/sbin:/sbin" ldconfig -p 2>/dev/null | grep -E 'libcrypt\.so\.1 \(libc6,(x86-64|AArch64)' >/dev/null; }

missing_tools() { # missing_tools KIND: the names of the missing tools for a user, appimage, deb, rpm or pacman build
    local tool out="" wanted="git curl tar find awk"
    if is_mac; then
        # Without them git is only a stand-in that opens a window.
        if ! xcode-select -p >/dev/null 2>&1; then printf 'xcode-command-line-tools'; return 0; fi
        wanted="git curl tar"
    fi
    case "${1:-}" in deb) wanted="$wanted ar xz" ;; rpm) wanted="$wanted rpmbuild" ;; pacman) wanted="$wanted bsdtar xz" ;; esac
    for tool in $wanted; do command -v "$tool" >/dev/null 2>&1 || out="$out $tool"; done
    case "${1:-}" in deb|rpm|pacman) has_old_crypt || out="$out libcrypt" ;; esac
    printf '%s' "${out# }"
}

# The ONLY packages that this script ever installs as tools, and therefore the only ones it ever removes again.
package_of_tool() { # package_of_tool MANAGER TOOL
    case "$1-$2" in
        apt-git|pacman-git) echo git ;; dnf-git|zypper-git) echo git-core ;;
        apt-curl|dnf-curl|zypper-curl|pacman-curl) echo curl ;;
        apt-tar|dnf-tar|zypper-tar|pacman-tar) echo tar ;;
        apt-find|dnf-find|zypper-find|pacman-find) echo findutils ;;
        apt-awk|dnf-awk|zypper-awk|pacman-awk) echo gawk ;;
        apt-xz) echo xz-utils ;; dnf-xz|zypper-xz|pacman-xz) echo xz ;;
        apt-ar|dnf-ar|zypper-ar|pacman-ar) echo binutils ;;
        apt-rpmbuild) echo rpm ;; dnf-rpmbuild|zypper-rpmbuild) echo rpm-build ;; pacman-rpmbuild) echo rpm-tools ;;
        apt-bsdtar) echo libarchive-tools ;; dnf-bsdtar|zypper-bsdtar) echo bsdtar ;; pacman-bsdtar) echo libarchive ;;
        apt-libcrypt|zypper-libcrypt) echo libcrypt1 ;; dnf-libcrypt|pacman-libcrypt) echo libxcrypt-compat ;;
    esac
}
is_tool_package() { # is_tool_package MANAGER PACKAGE
    local tool
    [ -n "${2:-}" ] || return 1
    for tool in git curl tar find awk xz ar rpmbuild bsdtar libcrypt; do
        if [ "$(package_of_tool "$1" "$tool")" = "$2" ]; then return 0; fi
    done
    return 1
}
packages_of_tools() { # packages_of_tools TOOL...: their packages on this system, each once. Nothing when we don't know
    local tool package out=""
    [ "$SYS_FIXED" = 0 ] || return 0
    for tool in "$@"; do
        package="$(package_of_tool "$SYS_MANAGER" "$tool")"
        [ -n "$package" ] || return 0
        case " $out " in *" $package "*) ;; *) out="${out:+$out }$package" ;; esac
    done
    printf '%s' "$out"
}

TOOLS_CMD=()
tools_command() { # sets TOOLS_CMD: the command that installs these packages (without the extras that are only recommended)
    case "$SYS_MANAGER" in
        apt) TOOLS_CMD=(sudo apt install -y --no-install-recommends "$@") ;;
        dnf) TOOLS_CMD=(sudo "$(dnf_name)" install -y --setopt=install_weak_deps=False "$@") ;;
        zypper) TOOLS_CMD=(sudo zypper --non-interactive install --no-recommends "$@") ;;
        pacman) TOOLS_CMD=(sudo pacman -S --needed --noconfirm "$@") ;; # never -Sy: half an update can break an Arch system
        *) return 1 ;;
    esac
}

installed_packages() { # the names of all installed packages, sorted
    # shellcheck disable=SC2016 # dpkg fills these in, not the shell
    case "$SYS_MANAGER" in
        apt) dpkg-query -W -f='${db:Status-Status} ${Package}\n' 2>/dev/null | sed -n 's/^installed //p' ;;
        dnf|zypper) rpm -qa --qf '%{NAME}\n' 2>/dev/null ;;
        pacman) pacman -Qq 2>/dev/null ;;
    esac | LC_ALL=C sort -u
}
is_package_installed() { installed_packages | grep -Fx -- "$1" >/dev/null; }

# The record of what this installer added: one small file, written BEFORE installing, so that it is right even after a crash.
#   dopamine installer tools, format 1 / manager dnf / tool rpm-build / helper patch (came along with a tool) / before bash (was there already)
TOOLS_HEADER="dopamine installer tools, format 1"
tools_record() { printf '%s' "$(cache_home)/dopamine-installer-tools"; }
is_tools_record() {
    local file
    file="$(tools_record)"
    [ -f "$file" ] && [ ! -L "$file" ] && [ -O "$file" ] || return 1
    [ "$(head -n 1 "$file")" = "$TOOLS_HEADER" ] && [ -n "$SYS_MANAGER" ] && [ "$(sed -n 2p "$file")" = "manager $SYS_MANAGER" ]
}
recorded_tools() { # the packages we added and that are still there, one per line
    local package installed
    is_tools_record || return 0
    installed=$'\n'"$(installed_packages)"$'\n'
    while IFS= read -r package; do
        is_tool_package "$SYS_MANAGER" "$package" || continue
        case "$installed" in *$'\n'"$package"$'\n'*) printf '%s\n' "$package" ;; esac
    done <<< "$(sed -n 's/^tool //p' "$(tools_record)")"
}
recorded_helpers() { ! is_tools_record || sed -n 's/^helper //p' "$(tools_record)"; }
forget_tools() { rm -f -- "$(tools_record)"; }

write_tools_record() { # write_tools_record PACKAGE...: these are about to be installed
    local file new old helpers package
    file="$(tools_record)"
    if [ -e "$file" ] || [ -L "$file" ]; then [ -f "$file" ] && [ ! -L "$file" ] && [ -O "$file" ] || return 1; fi
    old="$(recorded_tools)" # still there from an earlier time, and still ours
    helpers="$(recorded_helpers)"
    mkdir -p -- "$(cache_home)" || return 1
    new="$(mktemp "$file.XXXXXX")" || return 1
    {
        printf '%s\nmanager %s\n' "$TOOLS_HEADER" "$SYS_MANAGER"
        for package in $old "$@"; do printf 'tool %s\n' "$package"; done
        [ -z "$helpers" ] || printf '%s\n' "$helpers" | sed 's/^/helper /'
        installed_packages | while IFS= read -r package; do
            case $'\n'"$old"$'\n'"$helpers"$'\n' in *$'\n'"$package"$'\n'*) ;; *) printf 'before %s\n' "$package" ;; esac
        done
    } > "$new" || { rm -f -- "${new:?}"; return 1; }
    mv -f -- "$new" "$file" || { rm -f -- "${new:?}"; return 1; }
}

record_helpers() { # after installing: what is new and neither known nor one of the tools
    local file package known
    file="$(tools_record)"
    is_tools_record || return 0
    known=$'\n'"$(sed -n 's/^[a-z]* //p' "$file")"$'\n'
    installed_packages | while IFS= read -r package; do
        case "$known" in *$'\n'"$package"$'\n'*) ;; *) printf 'helper %s\n' "$package" ;; esac
    done >> "$file"
}

install_tools() { # install_tools PACKAGE...: with the system's own package manager, in the foreground because of the password
    local package new=() status=0
    [ $# -gt 0 ] || return 0
    for package in "$@"; do
        is_tool_package "$SYS_MANAGER" "$package" || return 1
        is_package_installed "$package" || new=(${new[@]+"${new[@]}"} "$package")
    done
    if [ "${#new[@]}" -gt 0 ]; then write_tools_record "${new[@]}" || { warn "could not write $(tools_record), so no tools were installed"; return 1; }; fi
    tools_command "$@" || return 1
    say "this runs now: ${TOOLS_CMD[*]}"
    "${TOOLS_CMD[@]}" || status=$?
    if [ "$status" != 0 ] && [ "$SYS_MANAGER" = apt ] && [ "$status" = 100 ]; then
        say "that did not work. Getting the newest list of packages and trying once more"
        status=0
        sudo apt update && "${TOOLS_CMD[@]}" || status=$?
    fi
    if [ -n "$(recorded_tools)" ]; then record_helpers; else forget_tools; fi
    return "$status"
}

# removal_plan CLEAN PACKAGE...: what the package manager would remove, one name per line, without doing it. With CLEAN=1 also what
# is only there because of these packages. dnf and zypper only tell the administrator.
removal_plan() {
    local clean="$1" extra=()
    shift
    case "$SYS_MANAGER" in
        apt)
            [ "$clean" = 0 ] || extra=(--auto-remove)
            LC_ALL=C apt-get -s remove ${extra[@]+"${extra[@]}"} "$@" 2>/dev/null | sed -n 's/^Remv \([^ :]*\).*/\1/p'
            ;;
        dnf)
            [ "$clean" = 1 ] || extra=(--setopt=clean_requirements_on_remove=False)
            { LC_ALL=C sudo "$(dnf_name)" remove --assumeno ${extra[@]+"${extra[@]}"} "$@" 2>/dev/null || true; } | awk '/^ [^ ]/ && $2 != "Arch" && $2 != "Architecture" && $1 !~ /:$/ { print $1 }'
            ;;
        zypper)
            [ "$clean" = 0 ] || extra=(--clean-deps)
            LC_ALL=C sudo zypper --non-interactive remove --dry-run ${extra[@]+"${extra[@]}"} "$@" 2>/dev/null |
                awk '/^[^ ].*:$/ { on = 1; next } /^$/ { on = 0 } on && /^  [^ ]/ { for (i = 1; i <= NF; i++) print $i }'
            ;;
        pacman) pacman "$(if [ "$clean" = 1 ]; then echo -Rs; else echo -R; fi)" --print --print-format %n "$@" 2>/dev/null ;;
    esac
}

# is_our_plan PLAN PACKAGE...: everything named is in the plan, and the plan takes nothing but our tools and what came with them
is_our_plan() {
    local plan="$1" package
    shift
    for package in "$@"; do case $'\n'"$plan"$'\n' in *$'\n'"$package"$'\n'*) ;; *) return 1 ;; esac; done
    [ -z "$(printf '%s\n' "$plan" | grep -vFx -- "$(recorded_tools; recorded_helpers)" || true)" ]
}

# Removes the tools that this installer added, and nothing that was there before or that something else needs by now.
remove_recorded_tools() {
    local tools=() free=() busy="" package plan clean=1 command=()
    while IFS= read -r package; do [ -z "$package" ] || tools=(${tools[@]+"${tools[@]}"} "$package"); done <<< "$(recorded_tools)"
    if [ "${#tools[@]}" = 0 ]; then ! is_tools_record || forget_tools; return 0; fi

    # First only them and what needs them: that must all be ours. If not, something else has started to use one of them, and then it is
    # looked at one by one. What is in use stays, and is not ours to remove any more.
    plan="$(removal_plan 0 "${tools[@]}")" || plan=""
    if ! is_our_plan "$plan" "${tools[@]}"; then
        for package in "${tools[@]}"; do
            plan="$(removal_plan 0 "$package")" || plan=""
            case "$plan-$SYS_MANAGER" in -dnf|-zypper) warn "could not check what would be removed, so the tools stay"; return 1 ;; esac
            if is_our_plan "$plan" "$package"; then
                free=(${free[@]+"${free[@]}"} "$package")
            else
                busy="$busy $package"
            fi
        done
        [ -z "$busy" ] || say "these stay, because other programs use them now:$busy"
        if [ "${#free[@]}" = 0 ]; then forget_tools; return 0; fi
        tools=("${free[@]}")
        plan="$(removal_plan 0 "${tools[@]}")" || plan=""
        is_our_plan "$plan" "${tools[@]}" || { warn "could not check what would be removed, so the tools stay"; return 1; }
    fi
    # Then with the helpers that came with them: none of those may have been there before.
    plan="$(removal_plan 1 "${tools[@]}" | LC_ALL=C sort -u)" || plan=""
    for package in "${tools[@]}"; do case $'\n'"$plan"$'\n' in *$'\n'"$package"$'\n'*) ;; *) clean=0 ;; esac; done
    if [ "$clean" = 1 ] && [ -n "$(sed -n 's/^before //p' "$(tools_record)" | grep -Fx -- "$plan" || true)" ]; then clean=0; fi

    case "$SYS_MANAGER-$clean" in
        apt-1) command=(sudo apt remove -y --auto-remove "${tools[@]}") ;;
        apt-0) command=(sudo apt remove -y "${tools[@]}") ;;
        dnf-1) command=(sudo "$(dnf_name)" remove -y "${tools[@]}") ;;
        dnf-0) command=(sudo "$(dnf_name)" remove -y --setopt=clean_requirements_on_remove=False "${tools[@]}") ;;
        zypper-1) command=(sudo zypper --non-interactive remove --clean-deps "${tools[@]}") ;;
        zypper-0) command=(sudo zypper --non-interactive remove "${tools[@]}") ;;
        pacman-1) command=(sudo pacman -Rs --noconfirm "${tools[@]}") ;;
        pacman-0) command=(sudo pacman -R --noconfirm "${tools[@]}") ;;
        *) return 1 ;;
    esac
    say "this runs now: ${command[*]}"
    "${command[@]}" || true
    for package in "${tools[@]}"; do ! is_package_installed "$package" || return 1; done
    forget_tools
    say "removed the build tools: ${tools[*]}"
}

# ---- the finished package ----
# In the .deb the package is called dopamine, in the .rpm and the pacman package Dopamine.
installed_package_version() { # installed_package_version deb|rpm|pacman: prints the version, or fails when it is not installed
    local found
    ! is_mac || return 1
    case "$1" in
        deb)
            command -v dpkg-query >/dev/null 2>&1 || return 1
            # shellcheck disable=SC2016 # dpkg fills these in, not the shell
            found="$(dpkg-query -W -f='${Status}|${Version}' dopamine 2>/dev/null)" || return 1
            case "$found" in 'install ok installed|'*) found="${found#*|}" ;; *) return 1 ;; esac
            ;;
        rpm)
            command -v rpm >/dev/null 2>&1 || return 1
            found="$(rpm -q --qf '%{VERSION}-%{RELEASE}\n' Dopamine 2>/dev/null | head -n 1)" || return 1
            # Really this player, and not something else with the same name
            rpm -ql Dopamine 2>/dev/null | grep -Fx /opt/Dopamine/dopamine >/dev/null || return 1
            ;;
        pacman)
            command -v pacman >/dev/null 2>&1 || return 1
            found="$(pacman -Q Dopamine 2>/dev/null)" || return 1
            found="${found#* }"
            pacman -Qlq Dopamine 2>/dev/null | grep -Fx /opt/Dopamine/dopamine >/dev/null || return 1
            ;;
        *) return 1 ;;
    esac
    printf '%s' "$found" | LC_ALL=C tr -cd 'A-Za-z0-9.+~:_-'
}

PACKAGE_CMD=()
# The package is not signed: only a maker who sends files to others signs them, and this one was made here. apt, dnf and pacman take
# such a local file as it is. zypper must be told with --allow-unsigned-rpm, which is about this one file; --no-gpg-checks would also
# switch off the checks of everything it downloads with it.
package_install_command() { # package_install_command KIND FILE: sets PACKAGE_CMD
    local verb=install
    case "$1" in
        # --reinstall: the same version again, built from newer source. --allow-downgrades: back from the newest to the stable one.
        deb) PACKAGE_CMD=(sudo apt install -y --reinstall --allow-downgrades "$2") ;;
        rpm)
            if [ "$SYS_MANAGER" = zypper ]; then
                PACKAGE_CMD=(sudo zypper --non-interactive install --force --oldpackage --allow-unsigned-rpm "$2")
            else
                # For the same version `dnf install` does nothing at all.
                if [ "$(installed_package_version rpm)" = "$(rpm -qp --qf '%{VERSION}-%{RELEASE}' "$2" 2>/dev/null)" ]; then verb=reinstall; fi
                PACKAGE_CMD=(sudo "$(dnf_name)" "$verb" -y "$2")
            fi
            ;;
        pacman) PACKAGE_CMD=(sudo pacman -U --noconfirm "$2") ;;
        *) return 1 ;;
    esac
}
package_remove_command() { # package_remove_command KIND: sets PACKAGE_CMD. Only Dopamine, not what it needed: other programs may use that
    case "$1" in
        deb) PACKAGE_CMD=(sudo apt remove -y dopamine) ;;
        rpm)
            if command -v zypper >/dev/null 2>&1; then PACKAGE_CMD=(sudo zypper --non-interactive remove Dopamine)
            elif [ -n "$(dnf_name)" ]; then PACKAGE_CMD=(sudo "$(dnf_name)" remove -y --setopt=clean_requirements_on_remove=False Dopamine)
            else PACKAGE_CMD=(sudo rpm -e Dopamine); fi
            ;;
        pacman) PACKAGE_CMD=(sudo pacman -R --noconfirm Dopamine) ;;
        *) return 1 ;;
    esac
}
run_package_command() { # runs PACKAGE_CMD in the foreground
    local status=0
    "${PACKAGE_CMD[@]}" || status=$?
    # zypper: installed, but it wants a restart, or a script of some package complained
    case "${PACKAGE_CMD[1]}-$status" in zypper-102|zypper-103|zypper-107) status=0 ;; esac
    return "$status"
}
remove_hint() { case "$1" in deb) echo "sudo apt remove dopamine" ;; *) package_remove_command "$1"; echo "${PACKAGE_CMD[*]}" ;; esac; }

# ---- the AppImage: one file, and a list of the ones we made, with their checksums ----
APPIMAGE_NAME="Dopamine.AppImage"
APPIMAGE_HEADER="dopamine appimages, format 1"
default_appimage_folder() { printf '%s' "$HOME/Applications"; }
appimage_record() { printf '%s' "$(data_home)/dopamine-installer/appimages"; }
is_appimage_record() {
    local file
    file="$(appimage_record)"
    [ -f "$file" ] && [ ! -L "$file" ] && [ -O "$file" ] && [ "$(head -n 1 "$file")" = "$APPIMAGE_HEADER" ]
}
recorded_appimages() { # the files we made that are still the same, one path per line
    local kind sum path
    is_appimage_record || return 0
    while read -r kind sum path; do
        [ "$kind" = appimage ] && [ "${path##*/}" = "$APPIMAGE_NAME" ] || continue
        case "$path" in /*) ;; *) continue ;; esac
        [ -f "$path" ] && [ ! -L "$path" ] && [ -O "$path" ] || continue
        if [ "$(file_sha256 "$path")" = "$sum" ]; then printf '%s\n' "$path"; fi
    done < "$(appimage_record)"
}
is_our_appimage() { recorded_appimages | grep -Fx -- "$1" >/dev/null; }
write_appimage_record() { # write_appimage_record PATH [SUM]: replaces the line of this path, or drops it without SUM
    local file new kind sum path
    file="$(appimage_record)"
    if [ -e "$file" ] || [ -L "$file" ]; then is_appimage_record || return 1; fi
    mkdir -p -- "$(dirname -- "$file")" || return 1
    new="$(mktemp "$file.XXXXXX")" || return 1
    {
        printf '%s\n' "$APPIMAGE_HEADER"
        if [ -f "$file" ]; then
            while read -r kind sum path; do if [ "$kind" = appimage ] && [ "$path" != "$1" ]; then printf 'appimage %s %s\n' "$sum" "$path"; fi; done < "$file"
        fi
        [ -z "${2:-}" ] || printf 'appimage %s %s\n' "$2" "$1"
    } > "$new" || { rm -f -- "${new:?}"; return 1; }
    mv -f -- "$new" "$file" || { rm -f -- "${new:?}"; return 1; }
    if [ "$(wc -l < "$file")" -le 1 ]; then rm -f -- "$file"; rmdir -- "$(dirname -- "$file")" 2>/dev/null || true; fi
}
APPIMAGE_STAGE=""
install_appimage() { # install_appimage BUILT_FILE FOLDER
    local target="$2/$APPIMAGE_NAME"
    mkdir -p -- "$2"
    APPIMAGE_STAGE="$(mktemp "$2/.dopamine-new.XXXXXX")"
    cp -- "$1" "$APPIMAGE_STAGE"
    chmod 755 "$APPIMAGE_STAGE"
    if { [ -e "$target" ] || [ -L "$target" ]; } && ! is_our_appimage "$target"; then die "$target exists and was not made by this script: not touching it (use --output)"; fi
    write_appimage_record "$target" "$(file_sha256 "$APPIMAGE_STAGE")" || die "could not write $(appimage_record)"
    mv -f -- "$APPIMAGE_STAGE" "$target"
    APPIMAGE_STAGE=""
    say "put the AppImage in $target"
}
uninstall_appimage() { # uninstall_appimage PATH
    is_our_appimage "$1" || die "$1 was not made by this script, or was changed since: not touching it"
    rm -f -- "${1:?}"
    write_appimage_record "$1" || warn "could not update $(appimage_record)"
    say "removed $1"
    say "your settings, collection and music were not touched"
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
TOOLS_ADDED=0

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
    if [ -n "$APPIMAGE_STAGE" ] && [ -f "$APPIMAGE_STAGE" ]; then rm -f -- "$APPIMAGE_STAGE"; fi
    if [ -n "$WORK" ]; then
        if [ "$KEEP" = 1 ]; then
            say "kept the build folder: $WORK"
        else
            say "removing the build folder (source, Node, npm packages, Electron)"
            # A second try after a moment: a program that was just stopped may still have written a file.
            remove_own_folder "$WORK" dopamine-build || { sleep 2; remove_own_folder "$WORK" dopamine-build; } || warn "could not remove $WORK"
        fi
    fi
    if [ "$status" != 0 ] && [ "$TOOLS_ADDED" = 1 ]; then
        say "the build tools that were installed for this are still there, for another try. Remove them with: bash install-from-source.sh --remove-tools"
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
        Linux-aarch64) platform=linux-arm64; sum="$NODE_SHA256_LINUX_ARM64" ;;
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

# What this installer needs differently from the release builds, in a file next to the real settings.
write_builder_config() { # write_builder_config KIND
    local change=""
    case "$1" in
        appimage)
            # The newer AppImage starter: it needs no libfuse2, which new systems left out. electron-builder has its checksum.
            grep -q '"1\.0\.3"' "$WORK/src/node_modules/app-builder-lib/out/toolsets/linux.js" 2>/dev/null ||
                die "this version of Dopamine cannot be made into an AppImage here. Choose another way (--mode)"
            change="config.toolsets = { ...config.toolsets, appimage: '1.0.3' };"
            ;;
        rpm)
            # electron-builder's own list, plus the two libraries it forgets (sound and graphics), which are named so that every rpm
            # system finds them. RHEL 10 and its relatives have no libXScrnSaver any more; Dopamine starts without.
            # The package also owns its folders, so that nothing is left of them after removing it.
            change="config.rpm = { ...config.rpm, fpm: ['--rpm-auto-add-directories'], depends: ['gtk3', 'libnotify', 'nss', '(libXtst or libXtst6)',
    'xdg-utils', 'at-spi2-core', '(libuuid or libuuid1)', 'libasound.so.2()(64bit)', 'libgbm.so.1()(64bit)'] };"
            is_rhel_10 || change="$change config.rpm.depends.push('libXScrnSaver');"
            ;;
        pacman)
            change="config.pacman = { ...config.pacman, depends: [...new Set([...((config.pacman || {}).depends || []), 'alsa-lib', 'mesa'])] };"
            ;;
    esac
    printf "const config = require('./electron-builder.config.js');\n%s\nmodule.exports = config;\n" "$change" > "$WORK/src/electron-builder.installer.config.js"
}
is_rhel_10() {
    case "$OS_ID" in rhel|rocky|almalinux|centos|ol) ;; *) return 1 ;; esac
    case "${OS_VERSION%%.*}" in ''|*[!0-9]*|?|????*) return 1 ;; *) return 0 ;; esac # two digits: 10 or newer
}

# Libraries that this system lacks. A package brings them along; the AppImage and the copy for one user cannot.
missing_libraries() { # missing_libraries APP_FOLDER
    LC_ALL=C ldd "$1/dopamine" 2>/dev/null | sed -n 's/^[[:space:]]*\([A-Za-z0-9._+-]*\) => not found.*/\1/p' | tr '\n' ' '
}

package_pattern() { case "$1" in deb|rpm|pacman) printf './*.%s' "$1" ;; appimage) printf './*.AppImage' ;; dmg) printf './*.dmg' ;; esac; }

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

uninstall_mode() { # uninstall_mode MODE PREFIX OUTPUT YES
    local mode="${1:-user}" prefix="$2" output="$3" yes="$4" what found="" answer
    case "$mode" in
        user)
            what="$prefix"
            is_installed_copy "$prefix" || die "$prefix was not installed by this script (or its marker file is gone): not touching it"
            ;;
        deb|rpm|pacman)
            found="$(installed_package_version "$mode")" || die "there is no Dopamine installed as a $mode package"
            what="the $mode package, version $found (asks for your password)"
            ;;
        appimage)
            what="$output/$APPIMAGE_NAME"
            is_our_appimage "$what" || die "$what was not made by this script, or was changed since: not touching it"
            ;;
        *) die "--uninstall works with --mode user, deb, rpm, pacman or appimage" ;;
    esac
    if [ "$yes" != 1 ]; then
        read -r -p "Remove Dopamine: $what? [y/N] " answer || answer=""
        [[ "$answer" =~ ^[Yy]$ ]] || die "stopped, nothing was changed"
    fi
    case "$mode" in
        user) uninstall_copy "$prefix" ;;
        appimage) uninstall_appimage "$what" ;;
        *)
            package_remove_command "$mode"
            say "this runs now: ${PACKAGE_CMD[*]}"
            run_package_command || die "the package was not removed"
            say "removed. Your settings, collection and music were not touched"
            ;;
    esac
}

main() {
    local repo="$OFFICIAL_REPO" ref="$STABLE_REF" mode="" prefix="" output="" package_kind="" yes=0 no_sandbox=0 action=install get_tools=0
    local why missing packages="" cache free_kb parent answer arch installs builder_args package app unpacked=linux-unpacked extra="" kind config=electron-builder.config.js

    while [ $# -gt 0 ]; do
        case "$1" in
            --repo|--ref|--mode|--prefix|--output|--package|--assume-distro)
                [ $# -ge 2 ] && [ -n "$2" ] || die "$1 needs a value"
                case "$1" in
                    --repo) repo="$2" ;;
                    --ref) ref="$2" ;;
                    --mode) mode="$2" ;;
                    --prefix) prefix="$2" ;;
                    --output) output="$2" ;;
                    --package) package_kind="$2" ;;
                    --assume-distro) ASSUME_FAMILY="$2" ;;
                esac
                shift 2
                ;;
            --keep) KEEP=1; shift ;;
            --yes|-y) yes=1; shift ;;
            --allow-no-sandbox) no_sandbox=1; shift ;;
            --install-tools) get_tools=1; shift ;;
            --check) action=check; shift ;;
            --detect) action=detect; shift ;;
            --remove-tools) action=remove-tools; shift ;;
            --uninstall) action=uninstall; shift ;;
            -h|--help) usage; exit 0 ;;
            *) printf 'Unknown option: %q\nSee: bash install-from-source.sh --help\n' "$1" >&2; exit 1 ;;
        esac
    done

    [ "$(id -u)" -ne 0 ] || die "do not run this as root: it runs the build scripts of hundreds of npm packages. It uses sudo only to install packages."
    case "${HOME:-}" in /?*) [ -d "$HOME" ] || die "your home folder does not exist" ;; *) die "HOME is not set to your home folder" ;; esac
    case "$(uname -s)" in Linux|Darwin) ;; *) die "this script is for Linux and macOS. For Windows there is a normal installer on the releases page" ;; esac
    case "$ASSUME_FAMILY" in ''|debian|fedora|suse|arch|other) ;; *) die "--assume-distro must be debian, fedora, suse, arch or other" ;; esac
    case "$mode" in ''|deb|rpm|pacman|appimage|user|files) ;; *) die "--mode must be deb, rpm, pacman, appimage, user or files" ;; esac
    [ -n "$prefix" ] || prefix="$(default_prefix)"
    prefix="$(strip_slashes "$prefix")"
    why="$(check_prefix "$prefix")" || die "$why (--prefix)"
    [ -n "$output" ] || [ "$mode" != appimage ] || output="$(default_appimage_folder)"
    if [ -n "$output" ]; then
        case "$output" in /*) ;; *) output="$PWD/$output" ;; esac
        output="$(strip_slashes "$output")"
        why="$(check_output "$output")" || die "$why (--output)"
    fi

    detect_system
    case "$action" in
        detect) system_report; exit 0 ;;
        uninstall) uninstall_mode "$mode" "$prefix" "$output" "$yes"; exit 0 ;;
        remove-tools)
            packages="$(recorded_tools | tr '\n' ' ')"
            if [ -z "$packages" ]; then say "there are no build tools from this installer"; exit 0; fi
            if [ "$yes" != 1 ]; then
                read -r -p "Remove these build tools: $packages? [Y/n] " answer || answer=n
                [[ "$answer" =~ ^[Yy]?$ ]] || die "stopped, nothing was changed"
            fi
            remove_recorded_tools || die "the build tools were not removed"
            exit 0
            ;;
    esac

    step 1
    # ---- checks ----
    [ -z "$SYS_PROBLEM" ] || die "$(system_problem)"
    say "found: $(system_line)"
    arch="$SYS_ARCH"
    [ "$arch" != arm64 ] || is_mac || unpacked=linux-arm64-unpacked
    why="$(check_ref "$ref")" || die "$why (--ref)"
    why="$(check_repo "$repo")" || die "$why (--repo)"
    case "$repo" in https://*) ;; *) repo="$(cd -- "$repo" && pwd)" || die "cannot open the source folder" ;; esac
    [ -n "$mode" ] || mode="$BEST"
    kind="$mode"
    case "$mode" in
        deb|rpm|pacman)
            if ! is_way "$mode"; then
                [ "$SYS_FIXED" = 0 ] || die "--mode $mode does not last on this system, which replaces itself as a whole when it updates; use --mode user or appimage"
                die "--mode $mode does not fit this system (it needs sudo and the package manager of that kind of system); use one of: $WAYS"
            fi
            ;;
        appimage)
            is_way appimage || die "--mode appimage is only for Linux"
            if { [ -e "$output/$APPIMAGE_NAME" ] || [ -L "$output/$APPIMAGE_NAME" ]; } && ! is_our_appimage "$output/$APPIMAGE_NAME"; then
                die "$output/$APPIMAGE_NAME exists and was not made by this script: not touching it (use --output)"
            fi
            ;;
        files)
            [ -n "$output" ] || die "--mode files needs --output DIR"
            if is_mac; then kind=dmg; else kind="${package_kind:-$(package_of_family "$SYS_FAMILY")}"; fi
            kind="${kind:-appimage}"
            is_mac || case "$kind" in deb|rpm|pacman|appimage) ;; *) die "--package must be deb, rpm, pacman or appimage" ;; esac
            ;;
        user)
            if { [ -e "$prefix" ] || [ -L "$prefix" ]; } && ! is_installed_copy "$prefix"; then
                die "$prefix exists and was not made by this script: not touching it (use --prefix)"
            fi
            parent="$(dirname -- "$prefix")"
            while [ ! -e "$parent" ]; do parent="$(dirname -- "$parent")"; done
            [ -d "$parent" ] && [ -w "$parent" ] || die "you may not write to $parent (--prefix)"
            ;;
    esac
    cache="$(cache_home)"
    parent="$cache"
    while [ ! -e "$parent" ]; do parent="$(dirname -- "$parent")"; done
    free_kb="$(df -Pk "$parent" | awk 'NR==2 {print $4}')" || free_kb="" # without awk there is no number, but then the tools below are missing
    if command -v awk >/dev/null 2>&1; then
        case "$free_kb" in ''|*[!0-9]*) free_kb=0 ;; esac
        [ "$free_kb" -ge 4000000 ] || die "less than 4 GB free in $cache"
    fi
    missing="$(missing_tools "$kind")"
    if [ -n "$missing" ]; then
        # shellcheck disable=SC2086 # names from our own list, one word each
        is_mac || packages="$(packages_of_tools $missing)"
        if [ -n "$packages" ] && [ "$action" = install ]; then
            # shellcheck disable=SC2086 # names from our own list
            tools_command $packages
            if [ "$get_tools" != 1 ] && [ "$yes" != 1 ] && [ -t 0 ]; then
                say "to build this, these tools are missing: $missing"
                read -r -p "Install them now with: ${TOOLS_CMD[*]} ? They can be removed again afterwards. [y/N] " answer || answer=""
                [[ ! "$answer" =~ ^[Yy]$ ]] || get_tools=1
            fi
            if [ "$get_tools" = 1 ]; then
                # shellcheck disable=SC2086 # names from our own list
                install_tools $packages || die "the tools were not installed$([ "$SYS_MANAGER" != pacman ] || echo ". If files were not found: update your system first (sudo pacman -Syu)")"
                [ -z "$(recorded_tools)" ] || TOOLS_ADDED=1
                missing="$(missing_tools "$kind")"
            fi
        fi
    fi
    if [ -n "$missing" ]; then
        printf 'MISSING %s\n' "$missing"
        [ -z "$packages" ] || printf 'MISSING_PACKAGES %s\n' "$packages"
        printf 'ERROR: these tools are missing: %s\n' "$missing" >&2
        if is_mac; then echo 'You can install them with: xcode-select --install' >&2
        elif [ -n "$packages" ]; then
            # shellcheck disable=SC2086 # names from our own list
            tools_command $packages
            printf 'You can install them with: %s   (or add --install-tools)\n' "${TOOLS_CMD[*]}" >&2
        fi
        if [ "$kind" != user ] && ! is_mac && [ -z "$(missing_tools user)" ]; then echo 'Or use --mode user or --mode appimage: those need no more tools.' >&2; fi
        exit 3
    fi

    case "$mode" in
        deb|rpm|pacman) installs="a $mode package, with sudo" ;;
        appimage) installs="$output/$APPIMAGE_NAME, one file" ;;
        user) installs="$prefix, your user only" ;;
        files) installs="nothing; copies the package ($kind) to $output" ;;
    esac
    printf 'Dopamine, built from source\n  source:   %s (%s)\n  mode:     %s\n  work in:  %s/dopamine-build.XXXXXX (%s)\n  installs: %s\n' \
        "$repo" "$ref" "$mode" "$cache" "$(if [ "$KEEP" = 1 ]; then echo "kept"; else echo "removed at the end"; fi)" "$installs"
    ! is_mac || say "macOS is experimental: nobody has tested this script on a Mac yet"
    [ "$arch" = x64 ] || is_mac || say "Linux on ARM is experimental: nobody has tested this script there yet"
    if [ "$mode" = user ] && [ "$no_sandbox" != 1 ] && sandbox_needs_package; then
        warn "this system may refuse to start Dopamine from here, because its sandbox needs a package. See --help"
    fi
    if [ "$action" = check ]; then
        say "everything is fine, nothing was changed"
        exit 0
    fi
    if [ "$yes" != 1 ]; then
        read -r -p "Go on? [y/N] " answer || answer=""
        [[ "$answer" =~ ^[Yy]$ ]] || die "stopped, nothing was changed$([ "$TOOLS_ADDED" = 0 ] || echo ". The tools are still there: remove them with --remove-tools")"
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
    if ! is_mac && [ "$kind" != user ]; then
        write_builder_config "$kind" # now already: a version that cannot do this should say so before the long part
        config=electron-builder.installer.config.js
    fi

    step 5
    in_build npm pkg set apoloxChannel=release # a normal build for use, without developer options and the dev warning
    if [ -f "$WORK/src/scripts/dev/check-release-channel.js" ]; then in_build node scripts/dev/check-release-channel.js; fi
    in_build npm run --silent build:prod

    step 6
    case "$kind" in user) builder_args=(dir) ;; appimage) builder_args=(AppImage) ;; *) builder_args=("$kind") ;; esac
    if is_mac; then builder_args=(--mac "${builder_args[@]}"); else builder_args=(--linux "${builder_args[@]}"); fi
    in_build npx --no-install electron-builder build "${builder_args[@]}" "--$arch" --config "$config" -c.npmRebuild=false

    step 7
    cd -- "$WORK/src/release"
    if ! is_mac; then
        case "$mode" in user|appimage) why="$(missing_libraries "./$unpacked")"; [ -z "$why" ] || printf 'MISSING_LIBRARIES %s\n' "$why" ;; esac
    fi
    if [ "$mode" != user ]; then package="$(first_match "$(package_pattern "$kind")")" || die "the build has no package"; package="$PWD/${package#./}"; fi
    case "$mode" in
        deb|rpm|pacman)
            package_install_command "$mode" "$package"
            say "installing it (asks for your password). It is not signed, because you built it yourself just now. This runs: ${PACKAGE_CMD[*]}"
            run_package_command || die "the package was not installed"
            installed_package_version "$mode" >/dev/null || die "the package was not installed"
            say "installed. Start 'Dopamine' from your menu. Remove it with: $(remove_hint "$mode")"
            ;;
        appimage)
            install_appimage "$package" "$output"
            if ! command -v fusermount3 >/dev/null 2>&1 && ! command -v fusermount >/dev/null 2>&1; then
                printf 'MISSING_FUSE\n'
                warn "this system has no fusermount, which an AppImage needs. Install the package fuse3, or start it with --appimage-extract-and-run"
            fi
            say "start it by opening that file. Remove it with: bash install-from-source.sh --uninstall --mode appimage --output $(printf '%q' "$output")"
            ;;
        files) copy_package "$package" "$output" ;;
        user)
            if is_mac; then
                app="$(first_match './mac*/Dopamine.app')" && [ -x "$app/Contents/MacOS/Dopamine" ] || die "the build has no Dopamine.app"
            else
                app="./$unpacked"
                [ -x "$app/dopamine" ] || die "the build has no $unpacked/dopamine"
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
    if [ "$TOOLS_ADDED" = 1 ]; then
        answer=y
        if [ "$yes" != 1 ]; then read -r -p "Remove the build tools that were installed for this ($(recorded_tools | tr '\n' ' '))? [Y/n] " answer || answer=n; fi
        if [[ "$answer" =~ ^[Yy]?$ ]]; then remove_recorded_tools || warn "the build tools were not removed. Try again with --remove-tools"; else forget_tools; fi
        TOOLS_ADDED=0
    fi
    say "done"
}

# Only when run, not when dopamine-installer.sh or the tests read the functions. At the very end, so half a download does nothing.
# The exit is read together with the start: nothing that happens to this file in the meantime can be run.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then main ${1+"$@"}; exit; fi
