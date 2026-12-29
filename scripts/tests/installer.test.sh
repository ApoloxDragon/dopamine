#!/usr/bin/env bash
# Tests of install-from-source.sh and dopamine-installer.sh with hostile input. Builds nothing, downloads nothing, installs nothing:
# everything happens in one temporary folder. The menus are driven through a pseudo terminal (needs python3).
# Usage: bash scripts/tests/installer.test.sh     (as a normal user; as root the tests that run the scripts are skipped)
#        BASH_UNDER_TEST=/path/to/bash-3.2 bash scripts/tests/installer.test.sh
# shellcheck disable=SC2016,SC2088,SC2015,SC2012 # code in single quotes on purpose: it runs in the shell under test
set -uo pipefail
here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
scripts="$(dirname -- "$here")"
shell="${BASH_UNDER_TEST:-bash}"
passed=0 failed=0 skipped=0

ok() { passed=$((passed + 1)); printf 'PASS  %s\n' "$1"; }
bad() { failed=$((failed + 1)); printf 'FAIL  %s\n' "$1"; }
skip() { skipped=$((skipped + 1)); printf 'SKIP  %s\n' "$1"; }
yes_if() { local name="$1"; shift; if "$@" >/dev/null; then ok "$name"; else bad "$name"; fi; }
no_if() { local name="$1"; shift; if "$@" >/dev/null; then bad "$name"; else ok "$name"; fi; }

tmp="$(cd -P -- "$(mktemp -d)" && pwd -P)" || exit 1
[ -n "$tmp" ] && [ -d "$tmp" ] || exit 1
trap 'rm -rf -- "${tmp:?}"' EXIT
export HOME="$tmp/home" LC_ALL=C.UTF-8 TERM=xterm-256color
unset XDG_CACHE_HOME XDG_CONFIG_HOME XDG_DATA_HOME NO_COLOR
mkdir -p "$HOME"
listing() { (cd "$tmp" && find . -print | LC_ALL=C sort); }

# Runs a piece of code with the functions of the engine, in the shell under test.
with_engine() { "$shell" -c '. "$1"; shift; '"$1" engine "$scripts/install-from-source.sh" "${@:2}" 2>/dev/null; }

for file in "$scripts/install-from-source.sh" "$scripts/dopamine-installer.sh" "$here/installer.test.sh" "$here/fake-system/manager"; do
    yes_if "syntax of ${file##*/}" "$shell" -n "$file"
done

# ---- checks of typed text ----
accepts() { with_engine 'why="$('"$1"' "$1")"' "$2"; }
refuses() { # a refusal must also say why
    local why status=0
    why="$(with_engine "$1"' "$1"' "$2")" || status=$?
    [ "$status" = 1 ] && [ -n "$why" ]
}
newline=$'\n'
for value in apolox-master apolox-dev v3.4.1-apolox feature/x 3.0; do yes_if "ref accepted: $value" accepts check_ref "$value"; done
for value in '' '--upload-pack=x' '-b' '$(id)' '`id`' 'a b' "a${newline}b" "a$newline" 'a;id' 'a|b' '../x' 'a..b' '/a' 'a/' 'a//b' '.git' 'a/.b' \
    'x.lock' 'a:b' 'a~1' 'ä' '*' "$(printf 'a%.0s' {1..300})"; do
    yes_if "ref refused: $(printf '%.40q' "$value")" refuses check_ref "$value"
done

mkdir -p "$tmp/repo/.git" "$tmp/no-repo" "$tmp/repo with space/.git"
for value in https://github.com/ApoloxDragon/dopamine.git https://git.example.org/a/b "$tmp/repo" "$tmp/repo with space"; do
    yes_if "source accepted: ${value#"$tmp"}" accepts check_repo "$value"
done
for value in '' 'http://github.com/a/b' 'git://x/y' 'ssh://x/y' 'git@github.com:a/b' 'ext::sh -c id' 'file:///etc' '--upload-pack=x' '-' 'https://user:pass@x.org/a' \
    'https://x.org/$(id)' 'https://x.org/a b' "https://x.org/a${newline}b" 'https://-x.org/a' 'https://' "$tmp/no-repo" "$tmp/missing" "$tmp/repo$newline"; do
    yes_if "source refused: $(printf '%.50q' "${value#"$tmp"}")" refuses check_repo "$value"
done

app=dopamine; [ "$(uname -s)" != Darwin ] || app=Dopamine.app
ln -s "$HOME" "$tmp/link-to-home"
ln -s "$tmp" "$tmp/link-to-parent"
for value in "$HOME/.local/opt/$app" "$tmp/other/$app" "$HOME/my apps/$app" "$HOME/Müsik/$app"; do
    yes_if "folder accepted: ${value#"$tmp"}" accepts check_prefix "$value"
done
for value in '' / // /. "$HOME" "$HOME/" "$tmp" "$tmp/link-to-home" "$tmp/link-to-parent" "$tmp/link-to-parent/home" relative/$app "./$app" "~/$app" \
    "$HOME/../$app" "$HOME/x/../../$app" "$HOME/./$app" "$HOME//$app" "$HOME/a${newline}b/$app" "$HOME/\$(id)/$app" "$HOME/\`id\`/$app" \
    "$HOME/a\"b/$app" "$HOME/a'b/$app" "$HOME/a\\b/$app" "$HOME/%U/$app" "--$app"; do
    yes_if "folder refused: $(printf '%.50q' "${value#"$tmp"}")" refuses check_prefix "$value"
done

# ---- the careful delete of the temporary folders ----
own="$(with_engine 'make_own_folder dopamine-build')"
yes_if "own folder is made in ~/.cache" test -f "$own/.dopamine-installer-folder"
echo keep > "$tmp/precious"
remove_own() { with_engine 'remove_own_folder "$1" "$2"' "$1" "${2-dopamine-build}"; }
cache="$HOME/.cache"
marked() { mkdir -p "$1" && printf '%s\n' "$1" > "$1/.dopamine-installer-folder"; }
refused_delete() { # NAME PATH KIND: must fail and leave the path
    if remove_own "$2" "${3-dopamine-build}"; then bad "delete refused: $1"; elif [ ! -e "$2" ]; then bad "delete refused: $1 (it is gone)"; else ok "delete refused: $1"; fi
}
no_if "delete refused: empty" remove_own ""
no_if "delete refused: empty kind" remove_own "$own" ""
no_if "delete refused: unset" with_engine 'remove_own_folder'
refused_delete "another kind of folder" "$own" dopamine-package
refused_delete "home" "$HOME"
refused_delete "the cache folder" "$cache"
marked "$tmp/dopamine-build.abcdef"; refused_delete "wrong parent" "$tmp/dopamine-build.abcdef"
marked "$cache/other.abcdef"; refused_delete "wrong name" "$cache/other.abcdef"
marked "$cache/dopamine-build.abc"; refused_delete "wrong length" "$cache/dopamine-build.abc"
marked "$cache/dopamine-build.abc-ef"; refused_delete "wrong characters" "$cache/dopamine-build.abc-ef"
mkdir "$cache/dopamine-build.nomark"; refused_delete "no marker" "$cache/dopamine-build.nomark"
mkdir "$cache/dopamine-build.foreig"; echo "$own" > "$cache/dopamine-build.foreig/.dopamine-installer-folder"
refused_delete "marker of another folder" "$cache/dopamine-build.foreig"
mkdir "$cache/dopamine-build.lnkmrk"; ln -s "$own/.dopamine-installer-folder" "$cache/dopamine-build.lnkmrk/.dopamine-installer-folder"
refused_delete "marker is a link" "$cache/dopamine-build.lnkmrk"
ln -s "$own" "$cache/dopamine-build.lnkdir"; refused_delete "a link to an own folder" "$cache/dopamine-build.lnkdir"
mkdir "$cache/x"; refused_delete "path with .." "$cache/x/../${own##*/}"
refused_delete "slash at the end" "$own/"
yes_if "still there after all that" test -f "$own/.dopamine-installer-folder"
ln -s "$tmp/precious" "$own/link"
yes_if "own folder is deleted" remove_own "$own"
yes_if "own folder is gone, what a link in it named is not" test ! -e "$own" -a -f "$tmp/precious"

# ---- which system is this ----
if [ "$(uname -s)" = Darwin ]; then
    skip "recognising Linux systems: not on a Mac"
else
    # All programs of this computer but the package managers; each pretended system gets its own ones on top.
    managers="apt apt-get aptitude dpkg dpkg-query dnf dnf5 yum rpm rpmbuild zypper pacman bsdtar ar ldconfig sudo id transactional-update getconf uname"
    mkdir "$tmp/plain"
    for file in /usr/bin/* /bin/* /usr/sbin/* /sbin/*; do [ -e "$tmp/plain/${file##*/}" ] || ln -s "$file" "$tmp/plain/${file##*/}"; done
    for name in $managers; do rm -f -- "$tmp/plain/$name"; done
    # The folders of programs that are elsewhere, as Node in a tool cache
    for name in python3 git curl; do [ -e "$tmp/plain/$name" ] || ! command -v "$name" >/dev/null || ln -s "$(command -v "$name")" "$tmp/plain/$name"; done
    pretended() { # pretended NAME PROGRAM...: a folder with pretended programs
        local folder="$tmp/bin-$1" name
        shift
        mkdir "$folder"
        printf '#!/bin/sh\ncase "$*" in -nG) echo "me %s" ;; -u) echo "%s" ;; *) exec /usr/bin/id "$@" ;; esac\n' "${GROUP_NAME-wheel}" "$(id -u)" > "$folder/id"
        printf '#!/bin/sh\ncase "$1" in LONG_BIT) echo "%s" ;; *) echo "%s" ;; esac\n' "${BITS:-64}" "${LIBC-glibc 2.40}" > "$folder/getconf"
        printf '#!/bin/sh\ncase "$1" in -m) echo "%s" ;; *) echo Linux ;; esac\n' "${CPU:-x86_64}" > "$folder/uname"
        chmod 755 "$folder"/*
        for name in "$@"; do ln -s "$here/fake-system/manager" "$folder/$name"; done
    }
    pretended debian sudo apt apt-get dpkg dpkg-query ldconfig ar
    pretended fedora sudo dnf rpm ldconfig
    pretended suse sudo zypper rpm ldconfig
    pretended arch sudo pacman ldconfig bsdtar ar
    pretended none ldconfig
    pretended two sudo apt dpkg pacman
    pretended nosudo dnf rpm ldconfig
    GROUP_NAME=users pretended guest sudo apt apt-get dpkg dpkg-query ldconfig
    LIBC="" pretended musl
    LIBC="glibc 2.31" pretended old sudo apt dpkg
    LIBC="glibc 2.34" pretended oldest-good sudo dnf rpm
    CPU=aarch64 pretended arm sudo apt dpkg
    CPU=aarch64 BITS=32 pretended arm32 sudo apt dpkg
    CPU=i686 BITS=32 pretended i686 sudo apt dpkg
    CPU=$'x86\033[31m_64$(id)' pretended strange-cpu sudo apt dpkg

    fresh_root() { rm -rf -- "${tmp:?}/root"; mkdir -p "$tmp/root/etc" "$tmp/root/run" "$tmp/root/proc" "$tmp/root/lib"; printf '/dev/a / ext4 rw,relatime 0 0\n' > "$tmp/root/proc/mounts"; }
    detected() { # detected PROGRAMS KEY...: the values that detect_system finds in $tmp/root, one line
        local programs="$1"
        shift
        PATH="$tmp/bin-$programs:$tmp/plain" with_engine 'ROOT_DIR="$1"; shift; detect_system; for key in "$@"; do printf "%s|" "${!key}"; done' "$tmp/root" "$@"
    }
    expect() { # expect NAME PROGRAMS "KEY..." VALUE
        local got
        # shellcheck disable=SC2086 # a list of names
        got="$(detected "$2" $3)"
        if [ "$got" = "$4" ]; then ok "system: $1"; else bad "system: $1: $got instead of $4"; fi
    }

    # The lines of os-release that count, as the systems really write them. * = copied from the system's own container image, 2026-12-29.
    # name | programs | extra file | expected family, best way, all ways | ID | ID_LIKE | VERSION_ID | VARIANT_ID | PRETTY_NAME
    while IFS='|' read -r name programs extra family best ways id like version variant pretty; do
        [ -n "$name" ] || continue
        fresh_root
        case "$extra" in ostree) : > "$tmp/root/run/ostree-booted" ;; nixos) : > "$tmp/root/etc/NIXOS" ;; esac
        {
            printf 'PRETTY_NAME="%s"\nVERSION_ID="%s"\n# a comment\nID=%s\n' "$pretty" "$version" "$id"
            [ -z "$like" ] || printf 'ID_LIKE="%s"\n' "$like"
            [ -z "$variant" ] || printf 'VARIANT_ID=%s\n' "$variant"
            printf 'HOME_URL="https://example.org/"\nANSI_COLOR="1;34"\n'
        } > "$tmp/root/etc/os-release"
        expect "$name" "$programs" "SYS_FAMILY BEST WAYS OS_NAME" "$family|$best|$ways|$pretty|"
    done <<'SYSTEMS'
Ubuntu*|debian||debian|deb|deb user appimage files|ubuntu|debian|24.04||Ubuntu 24.04.5 LTS
Debian*|debian||debian|deb|deb user appimage files|debian||12||Debian GNU/Linux 12 (bookworm)
Linux Mint|debian||debian|deb|deb user appimage files|linuxmint|ubuntu debian|22||Linux Mint 22
Linux Mint Debian Edition|debian||debian|deb|deb user appimage files|linuxmint|debian|6||LMDE 6 (faye)
Pop!_OS|debian||debian|deb|deb user appimage files|pop|ubuntu debian|22.04||Pop!_OS 22.04 LTS
Zorin|debian||debian|deb|deb user appimage files|zorin|ubuntu debian|17||Zorin OS 17.2
elementary*|debian||debian|deb|deb user appimage files|elementary|ubuntu debian|7||elementary OS 7 Horus
Kali*|debian||debian|deb|deb user appimage files|kali|debian|2026.4||Kali GNU/Linux Rolling
Raspberry Pi OS, 64-bit|debian||debian|deb|deb user appimage files|debian||12||Debian GNU/Linux 12 (bookworm)
MX|debian||debian|deb|deb user appimage files|mx|debian|23||MX 23.4 Libretto
an unknown child of Ubuntu|debian||debian|deb|deb user appimage files|somebuntu|ubuntu debian|1||Somebuntu 1
Fedora|fedora||fedora|rpm|rpm user appimage files|fedora||41|workstation|Fedora Linux 41 (Workstation Edition)
RHEL*|fedora||fedora|rpm|rpm user appimage files|rhel|fedora|9.9||Red Hat Enterprise Linux 9.9 (Plow)
Rocky*|fedora||fedora|rpm|rpm user appimage files|rocky|rhel centos fedora|9.9||Rocky Linux 9.9 (Blue Onyx)
Alma*|fedora||fedora|rpm|rpm user appimage files|almalinux|rhel centos fedora|10.3||AlmaLinux 10.3 (Mauve Lion)
CentOS Stream*|fedora||fedora|rpm|rpm user appimage files|centos|rhel fedora|9||CentOS Stream 9
Nobara|fedora||fedora|rpm|rpm user appimage files|nobara|rhel centos fedora|41||Nobara Linux 41
Silverblue|fedora|ostree|fedora|user|user appimage files|fedora||41|silverblue|Fedora Linux 41.20241225.0 (Silverblue)
Kinoite|fedora|ostree|fedora|user|user appimage files|fedora||41|kinoite|Fedora Linux 41.20241225.0 (Kinoite)
Bazzite|fedora|ostree|fedora|user|user appimage files|bazzite|fedora|41|bazzite-gnome|Bazzite 41 (FROM Fedora Silverblue)
openSUSE Leap*|suse||suse|rpm|rpm user appimage files|opensuse-leap|suse opensuse|15.6||openSUSE Leap 15.6
openSUSE Tumbleweed*|suse||suse|rpm|rpm user appimage files|opensuse-tumbleweed|opensuse suse|20261227||openSUSE Tumbleweed
openSUSE MicroOS|suse||suse|user|user appimage files|opensuse-microos|suse opensuse opensuse-tumbleweed|20261227||openSUSE MicroOS
openSUSE Leap Micro*|suse||suse|user|user appimage files|opensuse-leap-micro|suse opensuse opensuse-leap suse-microos|6.0||openSUSE Leap Micro 6.0
Arch*|arch||arch|pacman|pacman user appimage files|arch||20261227.0.654923||Arch Linux
Manjaro*|arch||arch|pacman|pacman user appimage files|manjaro|arch|||Manjaro Linux
EndeavourOS|arch||arch|pacman|pacman user appimage files|endeavouros|arch|2024.09.22||EndeavourOS
CachyOS*|arch||arch|pacman|pacman user appimage files|cachyos|arch|20261220.0.641360||CachyOS
Garuda|arch||arch|pacman|pacman user appimage files|garuda|arch|||Garuda Linux
SteamOS|arch||arch|user|user appimage files|steamos|arch|3.6.20|steamdeck|SteamOS
Void*|none||other|user|user appimage files|void||||Void Linux
Gentoo|none||other|user|user appimage files|gentoo||2.17||Gentoo Linux
Alpine*|musl||other|||alpine||3.25.1||Alpine Linux v3.25
NixOS|none|nixos|other|||nixos||24.11||NixOS 24.11 (Vicuna)
an unknown one|none||other|user|user appimage files|temple||5||Temple 5
an unknown one with one manager|arch||arch|user|pacman user appimage files|kaos||2024||KaOS
an unknown one with two managers|two||other|user|user appimage files|mixed||1||Mixed 1
Fedora by name, with apt|debian||fedora|user|user appimage files|fedora||41||Fedora Linux 41
Fedora without sudo|nosudo||fedora|user|user appimage files|fedora||41||Fedora Linux 41
Ubuntu, not an administrator|guest||debian|user|deb user appimage files|ubuntu|debian|24.04||Ubuntu 24.04.5 LTS
SYSTEMS

    # What no name tells
    fresh_root
    expect "no os-release at all" none "SYS_FAMILY BEST SYS_KNOWN OS_NAME" "other|user|no||"
    mkdir -p "$tmp/root/usr/lib"; printf 'ID=arch\nPRETTY_NAME=Arch\n' > "$tmp/root/usr/lib/os-release"
    expect "os-release in /usr/lib" arch "SYS_FAMILY OS_NAME" "arch|Arch|"
    printf "ID='fedora'\r\nPRETTY_NAME='Fedora Linux 41'\r\n" > "$tmp/root/etc/os-release"
    expect "single quotes and Windows line ends" fedora "SYS_FAMILY OS_NAME BEST" "fedora|Fedora Linux 41|rpm|"
    printf 'ID=fedora\nPRETTY_NAME=Fedora\nVERSION_ID=10' > "$tmp/root/etc/os-release"
    expect "no line end at the end" fedora "SYS_FAMILY OS_VERSION" "fedora|10|"
    printf '/dev/a / btrfs ro,relatime 0 0\n' > "$tmp/root/proc/mounts"
    expect "a system that is mounted read-only" fedora "SYS_FIXED BEST" "1|user|"
    printf '/dev/a / ext4 rw,errors=remount-ro 0 0\n/dev/b /cdrom iso9660 ro 0 0\n' > "$tmp/root/proc/mounts"
    expect "another disk that is read-only" fedora "SYS_FIXED BEST" "0|rpm|"
    printf 'Linux version 5.15.90.1-microsoft-standard-WSL2\n' > "$tmp/root/proc/version"; : > "$tmp/root/run/.containerenv"
    expect "WSL and containers" fedora "SYS_NOTES BEST" "wsl container|rpm|"
    printf 'ID=ubuntu\nPRETTY_NAME="Ubuntu 20.04.6 LTS"\n' > "$tmp/root/etc/os-release"
    expect "too old a glibc" old "SYS_PROBLEM BEST WAYS" "glibc|||"
    expect "the oldest glibc that works" oldest-good "SYS_PROBLEM" "|"
    expect "ARM" arm "SYS_ARCH BEST" "arm64|deb|"
    expect "a 32-bit system on an ARM computer" arm32 "SYS_ARCH SYS_PROBLEM WAYS" "|cpu||"
    expect "an old PC" i686 "SYS_ARCH SYS_PROBLEM WAYS" "|cpu||"
    for problem in cpu musl glibc nixos; do yes_if "the reason is explained: $problem" test -n "$(with_engine 'SYS_PROBLEM="$1"; system_problem' "$problem")"; done
    for family in debian:deb fedora:rpm suse:rpm arch:pacman; do
        got="$(PATH="$tmp/bin-${family%:*}:$tmp/plain" with_engine 'ROOT_DIR="$1"; ASSUME_FAMILY="$2"; detect_system; echo "$BEST"' "$tmp/root" "${family%:*}")"
        yes_if "the system can be overruled: ${family%:*}" test "$got" = "${family#*:}"
    done

    # Hostile text in os-release: nothing runs, nothing strange is shown, nothing hangs.
    clean_screen() { [ -n "$1" ] && [ -z "$(printf '%s' "$1" | LC_ALL=C tr -d 'A-Za-z0-9 ._()+/:,!|\n-')" ]; }
    shown() { PATH="$tmp/bin-${2:-fedora}:$tmp/plain" with_engine 'ROOT_DIR="$1"; detect_system; system_line; echo; system_report' "$tmp/root"; }
    rm -f -- "$tmp/ran"
    for value in "\$(touch $tmp/ran)" "\`touch $tmp/ran\`" "x\"; touch $tmp/ran; \"" $'a\033]0;title\007\033[2Jb' $'a\rb' '%s%n%d' '*' '-n' '../../etc' 'ä€🎵' '\033[31m' "$(printf 'A%.0s' {1..5000})" ''; do
        for key in ID ID_LIKE VERSION_ID VARIANT_ID PRETTY_NAME NAME; do printf '%s="%s"\n' "$key" "$value"; done > "$tmp/root/etc/os-release"
        output="$(shown)"
        yes_if "harmless: os-release with $(printf '%.30q' "$value")" clean_screen "$output"
        yes_if "and short" test "${#output}" -lt 1200
    done
    no_if "nothing of that was run" test -e "$tmp/ran"
    { printf 'ID=fedora\nPRETTY_NAME="'; head -c 3000000 /dev/zero | tr '\0' 'x'; printf '"\n'; } > "$tmp/root/etc/os-release"
    expect "a line of 3 MB" fedora "SYS_FAMILY OS_NAME" "fedora|fedora|"
    { yes 'ID=arch' | head -n 100000; } > "$tmp/root/etc/os-release"
    expect "100000 lines" arch "SYS_FAMILY" "arch|"
    { printf 'ID=arch\n'; head -c 200000 /dev/urandom; } > "$tmp/root/etc/os-release"
    yes_if "random bytes" clean_screen "$(shown "" arch)"
    fresh_root; mkfifo "$tmp/root/etc/os-release"
    expect "os-release is a pipe" fedora "SYS_KNOWN" "similar|"
    rm -f -- "$tmp/root/etc/os-release"; mkdir "$tmp/root/etc/os-release"
    expect "os-release is a folder" fedora "SYS_KNOWN" "similar|"
    fresh_root
    yes_if "a strange answer about the processor" clean_screen "$(shown "" strange-cpu)"

    # ---- the build tools: asking for them, remembering them, removing them ----
    # as SYSTEM CODE [ARGUMENT...]: runs code with the functions of the engine on a pretended system
    as() {
        local system="$1" code="$2"
        shift 2
        PATH="$HOME/programs:$tmp/bin-$system:$tmp/plain" "$shell" -c '. "$1"; ROOT_DIR="$2"; shift 2; detect_system; '"$code" engine "$scripts/install-from-source.sh" "$tmp/root" "$@" 2>/dev/null
    }
    fresh_packages() { rm -rf -- "${HOME:?}/packages" "$HOME/repository" "$HOME/programs" "$HOME/.cache/dopamine-installer-tools"; mkdir -p "$HOME/packages" "$HOME/repository"; rm -f -- "$HOME"/sudo-* "$HOME"/manager-* "$HOME/apt-updated"; for name in "$@"; do : > "$HOME/packages/$name"; done; }
    package_list() { (cd "$HOME/packages" && ls | tr '\n' ' '); }
    record="$HOME/.cache/dopamine-installer-tools"
    system() { fresh_root; printf 'ID=%s\nPRETTY_NAME="%s"\nVERSION_ID=%s\n' "$1" "$2" "${3:-1}" > "$tmp/root/etc/os-release"; }

    for system in debian:apt fedora:dnf suse:zypper arch:pacman; do
        yes_if "every tool has a package: ${system%:*}" as "${system%:*}" 'for tool in git curl tar find awk xz ar rpmbuild bsdtar libcrypt; do is_tool_package "$1" "$(package_of_tool "$1" "$tool")" || exit 1; done' "${system#*:}"
    done
    for name in '' bash linux-image-amd64 '-y' '--setopt=x' 'git curl' '/tmp/x.rpm' '$(id)' 'git;id' '../git'; do
        system fedora Fedora; fresh_packages bash
        no_if "no other package can be installed as a tool: $(printf '%q' "$name")" as fedora 'install_tools "$1"' "$name"
        no_if "and sudo was not called" test -e "$HOME/sudo-calls"
    done

    system fedora "Fedora Linux 41"; fresh_packages bash git-core
    yes_if "the missing tools are named" test "$(as fedora 'missing_tools rpm')" = "rpmbuild libcrypt"
    yes_if "none for a copy and an AppImage" test -z "$(as fedora 'missing_tools user; missing_tools appimage')"
    echo "patch dwz bash" > "$HOME/repository/needs.rpm-build"
    yes_if "tools are installed" as fedora 'install_tools git-core rpm-build libxcrypt-compat'
    yes_if "the record names only the new ones" test "$(as fedora recorded_tools | tr '\n' ' ')" = "rpm-build libxcrypt-compat "
    yes_if "and everything that was there before" test "$(sed -n 's/^before //p' "$record" | tr '\n' ' ')" = "bash git-core "
    yes_if "then nothing is missing" test -z "$(as fedora 'missing_tools rpm')"
    yes_if "they are removed again" as fedora remove_recorded_tools
    yes_if "with what came along, and nothing else" test "$(package_list)" = "bash git-core "
    no_if "and the record is gone" test -e "$record"

    fresh_packages bash patch; echo "patch dwz" > "$HOME/repository/needs.rpm-build"; : > "$HOME/packages/.auto.patch"
    yes_if "tools with a helper" as fedora 'install_tools rpm-build'
    yes_if "a helper that was there before, without being needed" as fedora remove_recorded_tools
    yes_if "stays" test "$(package_list)" = "bash dwz patch "

    fresh_packages bash; as fedora 'install_tools rpm-build' > /dev/null
    : > "$HOME/packages/mock"; echo "rpm-build" > "$HOME/repository/needs.mock"
    as fedora remove_recorded_tools > /dev/null
    yes_if "a tool that something new needs is not removed" test "$(package_list)" = "bash mock rpm-build "
    fresh_packages bash; as fedora 'install_tools rpm-build' > /dev/null; touch "$HOME/sudo-fails"
    no_if "a wrong password when removing" as fedora remove_recorded_tools
    yes_if "everything stays, and the tools are still remembered" test "$(package_list)$(rm -f "$HOME/sudo-fails"; as fedora recorded_tools)" = "bash rpm-build rpm-build"

    fresh_packages bash; echo "macros dwz" > "$HOME/repository/needs.rpm-build"; echo "rpm-build" > "$HOME/repository/needs.macros"
    as fedora 'install_tools rpm-build' > /dev/null
    yes_if "a helper that needs the tool itself (openSUSE)" test "$(sed -n 's/^helper //p' "$record" | tr '\n' ' ')" = "dwz macros "
    yes_if "does not keep it from being removed" as fedora remove_recorded_tools
    yes_if "with nothing left" test "$(package_list)" = "bash "

    fresh_packages bash; as fedora 'install_tools gawk rpm-build libxcrypt-compat' > /dev/null
    : > "$HOME/packages/other"; echo "gawk" > "$HOME/repository/needs.other"; rm -f -- "$HOME/repository/needs.mock"
    yes_if "one tool is needed by something new: the others are removed" as fedora remove_recorded_tools
    yes_if "and that one stays, and is not ours any more" test "$(package_list)$(ls "$record" 2>/dev/null)" = "bash gawk other "

    fresh_packages bash; touch "$HOME/sudo-fails"
    no_if "a wrong password" as fedora 'install_tools rpm-build'
    no_if "leaves no record" test -e "$record"
    rm -f -- "$HOME/sudo-fails"; touch "$HOME/manager-fails"
    no_if "a failed installation" as fedora 'install_tools rpm-build'
    no_if "leaves no record either" test -e "$record"
    fresh_packages bash; as fedora 'write_tools_record rpm-build libxcrypt-compat'; : > "$HOME/packages/rpm-build"
    yes_if "after a power cut in the middle, what arrived is known" test "$(as fedora recorded_tools)" = rpm-build
    as fedora 'install_tools libxcrypt-compat' > /dev/null
    yes_if "a second time adds to it" test "$(as fedora recorded_tools | tr '\n' ' ')" = "rpm-build libxcrypt-compat "
    yes_if "all of it is removed" as fedora remove_recorded_tools
    yes_if "nothing is left of it" test "$(package_list)" = "bash "

    # A record that somebody changed: only names from the fixed list, and only on the same kind of system.
    fresh_packages bash rpm-build sudo
    printf 'dopamine installer tools, format 1\nmanager dnf\ntool bash\ntool sudo\ntool -y\ntool $(id)\ntool ../x\nbefore x\n' > "$record"
    yes_if "a record with other packages names none" test -z "$(as fedora recorded_tools)"
    as fedora remove_recorded_tools > /dev/null
    yes_if "and removes none" test "$(package_list)" = "bash rpm-build sudo "
    printf 'dopamine installer tools, format 1\nmanager apt\ntool rpm\n' > "$record"
    yes_if "a record of another package manager is not used" test -z "$(as fedora recorded_tools)"
    printf 'something else\nmanager dnf\ntool rpm-build\n' > "$record"
    yes_if "nor a file that is no record" test -z "$(as fedora recorded_tools)"
    rm -f -- "$record"; ln -s "$tmp/precious" "$record"
    no_if "nor a link, which is not written to" as fedora 'install_tools libxcrypt-compat'
    yes_if "what it names is unchanged" test "$(cat "$tmp/precious")" = keep
    rm -f -- "$record"

    system debian Debian; fresh_packages bash; echo "libbinutils bash" > "$HOME/repository/needs.binutils"
    yes_if "apt: tools" as debian 'install_tools binutils libcrypt1 && [ "$(recorded_tools | wc -l)" -eq 2 ] && remove_recorded_tools'
    yes_if "apt: as before" test "$(package_list)" = "bash "
    fresh_packages bash; touch "$HOME/manager-fails"; as debian 'install_tools binutils' > /dev/null
    yes_if "apt: a second try with a fresh list" test -e "$HOME/apt-updated"
    system arch Arch; fresh_packages bash
    yes_if "pacman: tools" as arch 'install_tools libxcrypt-compat && [ "$(recorded_tools)" = libxcrypt-compat ] && remove_recorded_tools'
    yes_if "pacman: as before, and never a partial update" test "$(package_list)$(grep -c -- '-Sy' "$HOME/sudo-calls")" = "bash 0"
    system opensuse-leap openSUSE; fresh_packages bash; echo "gcc patch" > "$HOME/repository/needs.rpm-build"
    yes_if "zypper: tools" as suse 'install_tools rpm-build libcrypt1 && [ "$(recorded_tools | wc -l)" -eq 2 ] && remove_recorded_tools'
    yes_if "zypper: as before" test "$(package_list)" = "bash "
    system steamos SteamOS
    yes_if "no tools on a system that replaces itself" test -z "$(as arch 'packages_of_tools libcrypt')"

    # ---- the packages ----
    system fedora Fedora; fresh_packages
    no_if "no package is installed" as fedora 'installed_package_version rpm'
    yes_if "dnf: a new package" test "$(as fedora 'package_install_command rpm "/a b/D.rpm"; printf "%s|" "${PACKAGE_CMD[@]}"')" = "sudo|dnf|install|-y|/a b/D.rpm|"
    : > "$HOME/packages/Dopamine"
    yes_if "the version is found" test "$(as fedora 'installed_package_version rpm')" = 1.0-1
    yes_if "dnf: the same version again" test "$(as fedora 'package_install_command rpm /D.rpm; echo "${PACKAGE_CMD[2]}"')" = reinstall
    system opensuse-leap openSUSE
    yes_if "zypper: only this file may be unsigned" test "$(as suse 'package_install_command rpm /D.rpm; echo "${PACKAGE_CMD[*]}"')" = "sudo zypper --non-interactive install --force --oldpackage --allow-unsigned-rpm /D.rpm"
    system arch Arch
    yes_if "pacman" test "$(as arch 'package_install_command pacman /D.pacman; echo "${PACKAGE_CMD[*]}"')" = "sudo pacman -U --noconfirm /D.pacman"
    for case in debian:deb:"sudo apt remove -y dopamine" fedora:rpm:"sudo dnf remove -y --setopt=clean_requirements_on_remove=False Dopamine" suse:rpm:"sudo zypper --non-interactive remove Dopamine" arch:pacman:"sudo pacman -R --noconfirm Dopamine"; do
        kind="${case#*:}" kind="${kind%%:*}"
        rm -f -- "$tmp/root/etc/os-release" # recognised by its package manager
        yes_if "removing the package: ${case%%:*}" test "$(as "${case%%:*}" 'package_remove_command "$1"; echo "${PACKAGE_CMD[*]}"' "$kind")" = "${case#*:*:}"
    done
    # The settings for the packing program are a valid file for every kind
    mkdir -p "$tmp/config/src/node_modules/app-builder-lib/out/toolsets"; echo "module.exports = { rpm: { a: 1 }, pacman: { depends: ['gtk3', 'mesa'] } };" > "$tmp/config/src/electron-builder.config.js"
    echo '"1.0.3": {' > "$tmp/config/src/node_modules/app-builder-lib/out/toolsets/linux.js"
    config_of() { with_engine 'WORK="$1" OS_ID="$3" OS_VERSION="$4"; write_builder_config "$2"' "$tmp/config" "$@" && node -p 'const c = require(process.argv[1]); [JSON.stringify(c.toolsets), (c.rpm.depends || []).join(), c.pacman.depends.join(), c.rpm.a].join(" ")' "$tmp/config/src/electron-builder.installer.config.js"; }
    if command -v node >/dev/null 2>&1; then
        yes_if "settings for a .deb: unchanged" test "$(config_of deb debian 12)" = "  gtk3,mesa 1"
        yes_if "settings for an AppImage" test "$(config_of appimage debian 12)" = '{"appimage":"1.0.3"}  gtk3,mesa 1'
        yes_if "settings for pacman: each need once" test "$(config_of pacman arch 1)" = "  gtk3,mesa,alsa-lib 1"
        case "$(config_of rpm fedora 41)" in *libgbm*libXScrnSaver*) ok "settings for Fedora" ;; *) bad "settings for Fedora" ;; esac
        case "$(config_of rpm rocky 10.1)" in *libXScrnSaver*) bad "settings for RHEL 10" ;; *libgbm*) ok "settings for RHEL 10" ;; *) bad "settings for RHEL 10" ;; esac
    else
        skip "settings for the packing program: node is missing"
    fi
    echo old > "$tmp/config/src/node_modules/app-builder-lib/out/toolsets/linux.js"
    no_if "an old version that cannot make a good AppImage says so" config_of appimage debian 12

    for value in "rocky 9.9 no" "rocky 10.0 yes" "almalinux 10 yes" "rhel 11.2 yes" "fedora 41 no" "nobara 41 no" "centos 9 no"; do
        read -r name version answer <<< "$value"
        yes_if "the shorter list of needs: $name $version $answer" test "$(with_engine 'OS_ID="$1" OS_VERSION="$2"; if is_rhel_10; then echo yes; else echo no; fi' "$name" "$version")" = "$answer"
    done

    # ---- the AppImage ----
    folder="$HOME/my apps"; built="$tmp/built.AppImage"; echo one > "$built"
    appimage_install() { with_engine 'install_appimage "$1" "$2"' "$built" "$1"; }
    appimage_remove() { with_engine 'uninstall_appimage "$1"' "$1"; }
    appimages() { with_engine recorded_appimages; }
    yes_if "the AppImage is put in place" appimage_install "$folder"
    yes_if "and can be started, and is found" test -x "$folder/Dopamine.AppImage" -a "$(appimages)" = "$folder/Dopamine.AppImage"
    echo two > "$built"
    yes_if "a newer one replaces it" appimage_install "$folder"
    yes_if "with nothing else left" test "$(ls -A "$folder" | tr '\n' ' ')$(cat "$folder/Dopamine.AppImage")" = "Dopamine.AppImage two"
    mkdir "$HOME/theirs2"; echo theirs > "$HOME/theirs2/Dopamine.AppImage"
    no_if "somebody else's is not replaced" appimage_install "$HOME/theirs2"
    yes_if "and stays" test "$(cat "$HOME/theirs2/Dopamine.AppImage")" = theirs
    rm -f -- "$HOME/theirs2/"*  "$HOME/theirs2/".dopamine-new.*; ln -s "$tmp/precious" "$HOME/theirs2/Dopamine.AppImage"
    no_if "nor a link" appimage_install "$HOME/theirs2"
    rm -f -- "$HOME/theirs2/".dopamine-new.*
    no_if "one that we did not make is not removed" appimage_remove "$HOME/theirs2/Dopamine.AppImage"
    appimage_install "$HOME/second" > /dev/null; echo changed >> "$folder/Dopamine.AppImage"
    no_if "nor one that was changed since" appimage_remove "$folder/Dopamine.AppImage"
    printf 'appimage %s %s\nappimage x /etc/passwd\nappimage  \nother\n' "$(sha256sum "$tmp/precious" | cut -d ' ' -f 1)" "$tmp/precious" >> "$HOME/.local/share/dopamine-installer/appimages"
    no_if "nor another file that was written into the list" appimage_remove "$tmp/precious"
    yes_if "ours is removed" appimage_remove "$HOME/second/Dopamine.AppImage"
    yes_if "and nothing else" test -f "$folder/Dopamine.AppImage" -a -f "$tmp/precious" -a ! -e "$HOME/second/Dopamine.AppImage"
    rm -rf -- "${HOME:?}/.local/share/dopamine-installer" "$folder" "$HOME/second" "$HOME/theirs2"; fresh_packages
fi

# ---- installing, replacing and uninstalling a copy ----
prefix="$HOME/my apps/$app"
case "$app" in *.app) asar="$tmp/app/Contents/Resources" ;; *) asar="$tmp/app/resources" ;; esac
mkdir -p "$asar" "$tmp/work/src/build/icons" "$tmp/app/locales"
echo program > "$tmp/app/dopamine"; echo icon > "$tmp/work/src/build/icons/512x512.png"; echo asar > "$asar/app.asar"; echo de > "$tmp/app/locales/de.pak"
ln -s dopamine "$tmp/app/link"
install_fake() { with_engine 'WORK="$1"; install_copy "$2" "$3"; is_mac || write_desktop_file "$3" ""' "$tmp/work" "$tmp/app" "$1"; }
uninstall_engine() { "$shell" "$scripts/install-from-source.sh" --uninstall --prefix "$1" --yes >/dev/null 2>&1; }
yes_if "a copy is installed" install_fake "$prefix"
yes_if "with its files and marker" with_engine 'is_installed_copy "$1" && [ -f "$1/locales/de.pak" ] && [ -L "$1/link" ]' "$prefix"
echo mine > "$prefix/my-song.flac"
echo de2 > "$tmp/app/locales/de.pak"; rm -f -- "$tmp/app/link"
yes_if "a newer copy replaces it" install_fake "$prefix" >/dev/null
yes_if "with the new files only" with_engine '[ "$(cat "$1/locales/de.pak")" = de2 ] && [ ! -L "$1/link" ]' "$prefix"
yes_if "and a file of somebody else is kept" with_engine '[ "$(cat "$1".old.*/my-song.flac)" = mine ] && [ ! -e "$(echo "$1".old.*)/dopamine" ]' "$prefix"
mkdir -p "$HOME/theirs/$app"; echo x > "$HOME/theirs/$app/file"
no_if "a folder without marker is not replaced" install_fake "$HOME/theirs/$app"
yes_if "and stays as it was, without leftovers" test "$(ls -A "$HOME/theirs" | wc -l | tr -d ' ')/$(cat "$HOME/theirs/$app/file")" = "2/x"

if [ "$(id -u)" = 0 ]; then
    skip "uninstall, options and menus: the scripts refuse root. Run this as a normal user"
else
    no_if "uninstall refuses a folder without marker" uninstall_engine "$HOME/theirs/$app"
    yes_if "that folder is still there" test -f "$HOME/theirs/$app/file"
    ln -s "$prefix" "$HOME/link-$app"
    no_if "uninstall refuses a link" uninstall_engine "$HOME/link-$app"
    no_if "uninstall refuses the home folder" uninstall_engine "$HOME"
    no_if "uninstall refuses an empty folder name" uninstall_engine ""
    # A list with hostile names, and a folder replaced by a link: nothing outside may go.
    mkdir "$tmp/outside"; echo x > "$tmp/outside/de.pak"
    marker="$(with_engine 'install_marker_of "$1"' "$prefix")"
    printf 'file ../../../precious\nfile %s\nfile /\nfile \nfile .\nfile a//b\nother my-song.flac\n' "$tmp/precious" >> "$marker"
    echo mine > "$prefix/my-song.flac"
    rm -f -- "$prefix/locales/de.pak"; rmdir "$prefix/locales"; ln -s "$tmp/outside" "$prefix/locales"
    yes_if "uninstall removes the copy" uninstall_engine "$prefix"
    no_if "the program is gone" test -e "$prefix/dopamine"
    yes_if "the other file in the folder stays" test -f "$prefix/my-song.flac"
    yes_if "nothing outside the folder is gone" test -f "$tmp/precious" -a -f "$tmp/outside/de.pak"
    no_if "its menu entry is gone" test -e "$HOME/.local/share/applications/dopamine.desktop"

    # ---- options ----
    before="$(listing)"
    for options in "--ref --upload-pack=x" "--ref" "--prefix /" "--prefix relative" "--prefix $HOME" "--mode nonsense" "--mode files" "--mode files --output /tmp --package exe" "--mode appimage --output /dev/null" "--assume-distro windows" "--assume-distro" "--repo http://x.org/a" "--nonsense"; do
        # shellcheck disable=SC2086 # the words are separate options
        no_if "engine refuses: ${options//"$tmp"/}" "$shell" "$scripts/install-from-source.sh" $options --yes --check 2>&1
    done
    yes_if "engine check works" "$shell" "$scripts/install-from-source.sh" --mode user --check >/dev/null 2>&1
    yes_if "nothing was changed by that" test "$before" = "$(listing)"
    refusal="$("$shell" "$scripts/dopamine-installer.sh" < /dev/null 2>&1)" && bad "the menus refuse to run without a terminal" || {
        case "$refusal" in *install-from-source.sh*) ok "the menus refuse to run without a terminal" ;; *) bad "the menus refuse to run without a terminal" ;; esac; }

    # ---- the menus ----
    if ! command -v python3 >/dev/null 2>&1; then
        skip "the menus: python3 is missing"
    else
        rm -rf -- "${tmp:?}/home"; mkdir -p "$HOME/.cache" "$HOME/.config/Dopamine" "$HOME/Music"
        echo song > "$HOME/Music/a.flac"; echo db > "$HOME/.config/Dopamine/Dopamine.db"
        menu() { # menu NAME EXIT SCRIPT STEP...
            local name="$1" expected="$2" script="$3"
            shift 3
            if python3 "$here/installer-pty.py" "$expected" "$@" -- "$shell" "$script"; then ok "menus: $name"; else bad "menus: $name"; fi
        }
        # The menus with an engine that only pretends to build. It uses the real functions, on a pretended system.
        mkdir "$tmp/fake"
        cp "$scripts/dopamine-installer.sh" "$tmp/fake/"
        cat > "$tmp/fake/install-from-source.sh" <<ENGINE
INSTALLER_PROTOCOL=2
. "$scripts/install-from-source.sh"
ROOT_DIR="$tmp/root"
ENGINE
        cat >> "$tmp/fake/install-from-source.sh" <<'ENGINE'
pretend() {
    local output="" word last="" kind="" mode=""
    for word in "$@"; do
        case "$last" in --output) output="$word" ;; --package) kind="$word" ;; --mode) mode="$word" ;; esac
        last="$word"
    done
    case " $* " in *' --check '*|*' --uninstall '*|*' --detect '*) main "$@"; exit 0 ;; esac
    printf '%s\n' "$*" >> "$HOME/engine-calls"
    trap cleanup EXIT; trap 'exit 130' INT; trap 'exit 143' TERM
    WORK="$(make_own_folder dopamine-build)"
    echo "WORKDIR $WORK"; step 1; step 3
    case "$(cat "$HOME/pretend")" in
        slow) sleep 50 ;;
        fail) printf 'fatal: \033]0;title\007\033[2Jcould not resolve host\nSTEP 9/9 $(id)\n'; exit 1 ;;
        good)
            echo package > "$WORK/package"
            case "$mode" in files) cp "$WORK/package" "$output/Dopamine-1.$kind" ;; appimage) install_appimage "$WORK/package" "$output"; printf 'MISSING_LIBRARIES libasound.so.2 \nMISSING_FUSE\n' ;; esac
            ;;
    esac
    step 7
}
[ "${BASH_SOURCE[0]}" != "$0" ] || pretend "$@"
ENGINE
        real="$scripts/dopamine-installer.sh"
        fake="$tmp/fake/dopamine-installer.sh"
        host_path="$PATH"
        leftovers() { [ -n "$(find "$HOME/.cache" -name 'dopamine-build*' -o -name 'dopamine-package*')" ]; }
        sudo_only() { [ -z "$(grep -vE "$1" "$HOME/sudo-calls")" ]; }
        use() { # use PROGRAMS ID NAME VERSION PACKAGE...: the menus on a pretended system
            local programs="$1"
            system "$2" "$3" "$4"
            shift 4
            fresh_packages "$@"
            rm -f -- "$HOME/engine-calls"
            PATH="$HOME/programs:$tmp/bin-$programs:$tmp/plain"
        }

        if [ "$(uname -s)" = Darwin ]; then
            skip "the menus on pretended systems: not on a Mac"
        else
        # The real files, which may change nothing before the last question.
        before="$(listing)"
        PATH="$tmp/bin-none:$tmp/plain"
        menu "arrows, number keys, back and quit" 0 "$real" see:Welcome key:down key:down key:down see:"4. What does" key:enter see:"nodejs.org" \
            key:enter see:Welcome type:4 see:"nodejs.org" key:esc see:Welcome type:q see:"Nothing was installed or removed"
        menu "the last entry quits" 0 "$real" see:Welcome key:up key:enter see:"Nothing was installed or removed"
        menu "Ctrl-C at a question" 130 "$real" see:Welcome type:1 see:"Yes, go ahead" key:interrupt see:"Nothing was installed or removed"
        menu "nothing to uninstall" 0 "$real" see:Welcome type:3 see:"Nothing to uninstall" key:enter see:Welcome type:q
        menu "advanced, hostile answers" 0 "$real" see:Welcome type:2 see:"which version" type:3 see:"Press Enter to take" \
            type:'$(id)' key:enter see:"may only contain" type:"-b" key:enter see:"not start with a dash" key:enter see:"where does the source" \
            type:2 see:"Press Enter" type:"http://x.org/a" key:enter see:"must be an https address" key:enter see:"how to install" type:q
        yes_if "nothing was changed by any of that" test "$before" = "$(listing)"

        # Building, on a system that needs no tools
        use none temple "Temple 5" 5
        echo slow > "$HOME/pretend"
        menu "Ctrl-C while building" 0 "$fake" see:Welcome type:1 see:"Yes, go ahead" key:enter see:"Getting the source code" key:interrupt \
            see:"You stopped the installation" not:"Sorry" see:"build files were removed" not:"is installed" key:enter see:Welcome type:q see:"did not finish"
        no_if "nothing is left after Ctrl-C" leftovers
        menu "the window is closed while building" 0 "$fake" see:Welcome type:1 see:"Yes, go ahead" key:enter see:"Getting the source code" close:
        no_if "nothing is left after that" leftovers
        echo fail > "$HOME/pretend"
        menu "a failed build" 0 "$fake" see:Welcome type:1 see:"Yes, go ahead" key:enter see:"did not work" see:"internet connection" see:"dopamine/issues" \
            see:"build files were removed" not:"is installed" key:enter see:Welcome type:q see:"The log is in"
        no_if "nothing is left after a failure" leftovers
        echo good > "$HOME/pretend"

        # A system that nobody knows
        menu "an unknown system" 0 "$fake" see:Welcome type:1 see:"I found: Temple 5 (x86_64)." see:"don't know this system" see:"Best for you: a copy only for you" \
            type:4 see:"Nothing is sent" see:"issues/new" see:"ID temple" see:"MANAGERS" key:enter see:"Yes, go ahead" type:2 see:"These all work here" see:"Only for me" see:"AppImage, one" \
            not:"For everyone on this computer" type:2 see:"Your choice: one single file" key:enter see:"Dopamine is ready" see:"Applications/Dopamine.AppImage" see:"lacks something" see:"libasound.so.2" see:"package fuse3" type:1 see:"Dopamine is ready"
        yes_if "the AppImage is there" test -x "$HOME/Applications/Dopamine.AppImage"
        menu "uninstall the AppImage" 0 "$fake" see:Welcome type:3 see:"Remove this?" see:"Dopamine.AppImage" type:1 see:"Dopamine is removed" key:enter see:"Also remove your settings" key:enter see:Welcome type:q
        no_if "the AppImage is gone" test -e "$HOME/Applications/Dopamine.AppImage"
        no_if "all that without sudo" test -e "$HOME/sudo-calls"
        use none temple $'\033]0;title\007\033[2J$(id)' 5
        menu "a hostile system name" 0 "$fake" see:Welcome type:1 see:"I found: temple (x86_64)" type:3 see:Welcome type:q
        use musl alpine "Alpine Linux v3.25" 3.25
        menu "Alpine: a kind no" 0 "$fake" see:Welcome type:1 see:"cannot run here" see:"I found: Alpine Linux v3.25" see:"musl" key:enter see:Welcome type:2 see:"cannot run here" type:2 see:"PROBLEM musl" key:enter see:Welcome type:q

        # Fedora: a tool is missing
        use fedora fedora "Fedora Linux 41 (Workstation Edition)" 41 bash libxcrypt-compat
        echo "patch dwz" > "$HOME/repository/needs.rpm-build"
        easy=(see:Welcome type:1 see:"I found: Fedora Linux 41 (Workstation Edition) (x86_64), package manager dnf." see:"Best for you: a normal Fedora package (rpm). It needs tools (rpm-build: a download of")
        menu "Fedora: answered with no" 0 "$fake" "${easy[@]}" type:3 see:Welcome type:q see:"Nothing was installed or removed"
        no_if "sudo was not called" test -e "$HOME/sudo-calls"
        touch "$HOME/sudo-fails"
        menu "Fedora: the tools cannot be installed, another way" 0 "$fake" "${easy[@]}" type:1 see:"tools were not installed" see:"sudo dnf install" see:"need no tools" key:enter see:"Yes, go ahead" \
            type:2 see:"These all work here" type:2 see:"Your choice: a copy only for you" not:"rpm-build" type:3 see:Welcome type:q
        rm -f -- "$HOME/sudo-fails"; touch "$HOME/manager-hangs"
        menu "Fedora: Ctrl-C while installing tools" 0 "$fake" "${easy[@]}" type:1 see:"this runs now: sudo dnf install" key:interrupt see:"tools were not installed" key:enter see:"Yes, go ahead" type:3 see:Welcome type:q
        rm -f -- "$HOME/manager-hangs"
        no_if "no record of tools that were not installed" test -e "$record"
        rm -f -- "$HOME/sudo-calls"
        menu "Fedora: installed, tools removed" 0 "$fake" "${easy[@]}" key:enter see:"Remove the build tools again?" see:"rpm-build" not:"libxcrypt-compat" key:enter see:"Dopamine is installed" type:1 see:"Dopamine is installed"
        yes_if "only what was there and Dopamine is left" test "$(package_list)" = "Dopamine bash libxcrypt-compat "
        no_if "no temporary folder is left" leftovers
        yes_if "sudo only ran dnf, for these" sudo_only '^dnf (install -y --setopt=install_weak_deps=False rpm-build|remove (--assumeno |-y )(--setopt=clean_requirements_on_remove=False )?rpm-build|install -y [^ ]*/dopamine-package\.[A-Za-z0-9]{6}/Dopamine-1\.rpm)$'
        menu "Fedora: again, over the old one, tools kept for later" 0 "$fake" "${easy[@]}" see:"you have now is replaced" key:enter see:"Remove the build tools again?" type:3 see:"Dopamine is installed" type:1 see:"Dopamine is installed"
        menu "Fedora: the question comes back, tools kept for good" 0 "$fake" see:"Remove the build tools again?" type:2 see:Welcome type:q
        menu "Fedora: and is not asked any more" 0 "$fake" see:Welcome not:"build tools" type:q
        yes_if "the tool stays" test -f "$HOME/packages/rpm-build"
        menu "Fedora: uninstall" 0 "$fake" see:Welcome type:3 see:"Remove this?" see:"Dopamine 1.0-1 (rpm package" type:1 see:"Dopamine is removed" key:enter see:"Also remove your settings" key:enter see:Welcome type:q
        no_if "the package is gone" test -e "$HOME/packages/Dopamine"
        echo fail > "$HOME/pretend"; rm -f -- "$HOME/packages/rpm-build" "$HOME/programs/rpmbuild"
        menu "Fedora: a failed build also offers to remove the tools" 0 "$fake" "${easy[@]}" type:1 see:"did not work" key:enter see:"Remove the build tools again?" type:1 see:Welcome type:q
        no_if "the tool is gone" test -e "$HOME/packages/rpm-build"
        echo good > "$HOME/pretend"
        use fedora fedora "Fedora Linux 41 (Silverblue)" 41; : > "$tmp/root/run/ostree-booted"
        menu "Silverblue: a copy for the user" 0 "$fake" see:Welcome type:1 see:"Best for you: a copy only for you" see:"replaces itself" type:2 see:"These all work here" not:"For everyone" key:esc see:"Yes, go ahead" type:3 see:Welcome type:q

        # Arch, with the advanced menu
        use arch arch "Arch Linux" 20261227 bash
        advanced=(see:Welcome type:2 see:"which version" type:1 see:"where does the source" type:1 see:"how to install")
        menu "Arch: advanced, every way is explained" 0 "$fake" "${advanced[@]}" see:"I found: Arch Linux (x86_64), package manager pacman." see:"1. For everyone on this computer (pacman package)" see:"remove it cleanly" \
            see:"2. Only for me" see:"3. AppImage" see:"4. Only build a package" see:"5. I know better" type:1 see:"build folder" type:1 see:"Small tools are missing" see:"libxcrypt-compat" \
            see:"sudo pacman -S --needed --noconfirm libxcrypt-compat" type:1 see:"Check before" see:"--mode files" see:"--package pacman" see:"sudo pacman -U" see:"not signed" type:1 \
            see:"Remove the build tools again?" type:1 see:"Dopamine is installed" type:1 see:"Dopamine is installed"
        yes_if "Arch: only Dopamine was added" test "$(package_list)" = "Dopamine bash "
        yes_if "Arch: sudo only ran pacman, for these" sudo_only '^pacman (-S --needed --noconfirm libxcrypt-compat|-Rs --noconfirm libxcrypt-compat|-U --noconfirm [^ ]*/Dopamine-1\.pacman)$'
        menu "Arch: uninstall" 0 "$fake" see:Welcome type:3 see:"(pacman package" type:1 see:"Dopamine is removed" key:enter see:"Also remove your settings" key:enter see:Welcome type:q
        touch "$HOME/manager-fails"; : > "$HOME/packages/libxcrypt-compat"
        menu "Arch: the package does not install, kept" 0 "$fake" see:Welcome type:1 see:"Best for you: a normal Arch package (pacman). It asks for your password once" type:1 see:"Almost there" see:"pacman -Syu" type:2 see:"The package is kept" see:"sudo pacman -U" key:enter see:Welcome type:q
        yes_if "Arch: it is in the home folder" test -f "$HOME/Dopamine-1.pacman"
        rm -f -- "$HOME/manager-fails" "$HOME/Dopamine-1.pacman"
        menu "treat my system as something else" 0 "$fake" "${advanced[@]}" type:5 see:"Only for people who know" type:3 see:"Treated as: fedora" not:"For everyone" type:4 see:"Something else" type:6 see:"Treated as: other" see:"Only for me" type:q
        menu "only a package, of another kind" 0 "$fake" "${advanced[@]}" type:4 see:"Which kind of package" see:"1. pacman" see:"2. AppImage" type:2 see:"which folder" see:"dopamine-package" key:enter see:"build folder" type:1 see:"Check before" see:"--package appimage" type:2 see:Welcome type:q

        # Debian and relatives
        use debian ubuntu "Ubuntu 24.04.5 LTS" 24.04 bash libcrypt1
        touch "$HOME/sudo-fails"
        menu "the .deb, a wrong password, package kept" 0 "$fake" "${advanced[@]}" type:1 see:"build folder" type:1 see:"Check before" type:1 \
            see:"Almost there" not:"Dopamine is installed" key:esc see:"Almost there" type:2 see:"The package is kept" key:enter see:Welcome type:q see:"not installed yet"
        yes_if "the kept package is in the home folder" test -f "$HOME/Dopamine-1.deb"
        no_if "and no temporary folder is left" leftovers
        rm -f -- "$HOME/sudo-fails" "$HOME/sudo-calls"
        menu "the .deb is installed" 0 "$fake" see:Welcome type:1 see:"a normal Ubuntu package (deb)" type:1 see:"Dopamine is installed" type:1 see:"Dopamine is installed"
        no_if "no temporary folder is left" leftovers
        menu "uninstall answered with no" 0 "$fake" see:Welcome type:3 see:"Remove this?" key:enter see:Welcome type:q
        yes_if "the package is still installed" test -f "$HOME/packages/dopamine"
        menu "uninstall the .deb, keep the settings" 0 "$fake" see:Welcome type:3 see:"Remove this?" type:1 see:"Dopamine is removed" key:enter see:"Also remove your settings" \
            key:enter see:Welcome type:q see:"are still in"
        yes_if "the settings are still there" test -f "$HOME/.config/Dopamine/Dopamine.db"
        # The trash of the desktop, pretended as well
        printf '#!/bin/sh\n[ "$1 $2" = "trash --" ] && mkdir -p "$HOME/trash" && mv "$3" "$HOME/trash/"\n' > "$tmp/bin-debian/gio"; chmod 755 "$tmp/bin-debian/gio"
        : > "$HOME/packages/dopamine"
        menu "uninstall the .deb and the settings" 0 "$fake" see:Welcome type:3 see:"Remove this?" type:1 see:"Dopamine is removed" key:enter see:"Also remove your settings" \
            type:2 see:"Moved to the trash" key:enter see:Welcome type:q
        yes_if "the settings are in the trash, the music is not touched" test -f "$HOME/trash/Dopamine/Dopamine.db" -a -f "$HOME/Music/a.flac"
        yes_if "sudo only ran apt install and apt remove" sudo_only '^apt (install -y --reinstall --allow-downgrades [^ ]*/dopamine-package\.[A-Za-z0-9]{6}/Dopamine-1\.deb|remove -y dopamine)$'
        PATH="$host_path"
        fi
    fi
fi

printf '\n%s passed, %s failed, %s skipped\n' "$passed" "$failed" "$skipped"
[ "$failed" = 0 ]
