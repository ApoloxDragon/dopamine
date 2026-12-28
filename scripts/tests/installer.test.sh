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
yes_if() { local name="$1"; shift; if "$@"; then ok "$name"; else bad "$name"; fi; }
no_if() { local name="$1"; shift; if "$@"; then bad "$name"; else ok "$name"; fi; }

tmp="$(cd -P -- "$(mktemp -d)" && pwd -P)" || exit 1
[ -n "$tmp" ] && [ -d "$tmp" ] || exit 1
trap 'rm -rf -- "${tmp:?}"' EXIT
export HOME="$tmp/home" LC_ALL=C.UTF-8 TERM=xterm-256color
unset XDG_CACHE_HOME XDG_CONFIG_HOME XDG_DATA_HOME NO_COLOR
mkdir -p "$HOME"
listing() { (cd "$tmp" && find . -print | LC_ALL=C sort); }

# Runs a piece of code with the functions of the engine, in the shell under test.
with_engine() { "$shell" -c '. "$1"; shift; '"$1" engine "$scripts/install-from-source.sh" "${@:2}" 2>/dev/null; }

for file in "$scripts/install-from-source.sh" "$scripts/dopamine-installer.sh" "$here/installer.test.sh"; do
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
    for options in "--ref --upload-pack=x" "--ref" "--prefix /" "--prefix relative" "--prefix $HOME" "--mode nonsense" "--mode files" "--repo http://x.org/a" "--nonsense"; do
        # shellcheck disable=SC2086 # the words are separate options
        no_if "engine refuses: ${options//"$tmp"/}" "$shell" "$scripts/install-from-source.sh" $options --yes --check >/dev/null 2>&1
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
        real="$scripts/dopamine-installer.sh"
        before="$(listing)"
        menu "arrows, number keys, back and quit" 0 "$real" see:Welcome key:down key:down key:down see:"4. What does" key:enter see:"nodejs.org" \
            key:enter see:Welcome type:4 see:"nodejs.org" key:esc see:Welcome type:q see:"Nothing was installed or removed"
        menu "the last entry quits" 0 "$real" see:Welcome key:up key:enter see:"Nothing was installed or removed"
        menu "easy, answered with no" 0 "$real" see:Welcome type:1 see:"Yes, install Dopamine" see:"never touched" key:down key:enter see:Welcome type:5
        menu "Ctrl-C at a question" 130 "$real" see:Welcome type:1 see:"Yes, install Dopamine" key:interrupt see:"Nothing was installed or removed"
        menu "nothing to uninstall" 0 "$real" see:Welcome type:3 see:"Nothing to uninstall" key:enter see:Welcome type:q
        menu "advanced, hostile answers" 0 "$real" see:Welcome type:2 see:"which version" type:3 see:"Press Enter to take" \
            type:'$(id)' key:enter see:"may only contain" type:"-b" key:enter see:"not start with a dash" key:enter see:"where does the source" \
            type:2 see:"Press Enter" type:"http://x.org/a" key:enter see:"must be an https address" key:enter see:"how to install" type:q
        yes_if "nothing was changed by any of that" test "$before" = "$(listing)"

        # The same menus with an engine that only pretends. It uses the real functions for its folder.
        mkdir "$tmp/fake"
        cp "$scripts/dopamine-installer.sh" "$tmp/fake/"
        cat > "$tmp/fake/install-from-source.sh" <<ENGINE
INSTALLER_PROTOCOL=1
. "$scripts/install-from-source.sh"
ENGINE
        cat >> "$tmp/fake/install-from-source.sh" <<'ENGINE'
pretend() {
    local output="" word last=""
    for word in "$@"; do [ "$last" != --output ] || output="$word"; [ "$word" != --check ] || exit 0; last="$word"; done
    trap cleanup EXIT; trap 'exit 130' INT; trap 'exit 143' TERM
    WORK="$(make_own_folder dopamine-build)"
    echo "WORKDIR $WORK"; step 1; step 3
    case "$(cat "$HOME/pretend")" in
        slow) sleep 50 ;;
        fail) printf 'fatal: \033]0;title\007\033[2Jcould not resolve host\nSTEP 9/9 $(id)\n'; exit 1 ;;
        good) echo package > "$output/Dopamine-1.deb" ;;
    esac
    step 7
}
[ "${BASH_SOURCE[0]}" != "$0" ] || pretend "$@"
ENGINE
        fake="$tmp/fake/dopamine-installer.sh"
        leftovers() { [ -n "$(find "$HOME/.cache" -name 'dopamine-build*' -o -name 'dopamine-package*')" ]; }
        advanced=(see:Welcome type:2 see:"which version" type:1 see:"where does the source" type:1 see:"how to install")
        echo slow > "$HOME/pretend"
        menu "Ctrl-C while building" 0 "$fake" see:Welcome type:1 see:"Yes, install" key:enter see:"Getting the source code" key:interrupt \
            see:"You stopped the installation" not:"Sorry" see:"build files were removed" not:"is installed" key:enter see:Welcome type:q see:"did not finish"
        no_if "nothing is left after Ctrl-C" leftovers
        menu "the window is closed while building" 0 "$fake" see:Welcome type:1 see:"Yes, install" key:enter see:"Getting the source code" close:
        no_if "nothing is left after that" leftovers
        echo fail > "$HOME/pretend"
        menu "a failed build" 0 "$fake" see:Welcome type:1 see:"Yes, install" key:enter see:"did not work" see:"internet connection" see:"dopamine/issues" \
            see:"build files were removed" not:"is installed" key:enter see:Welcome type:q see:"The log is in"
        no_if "nothing is left after a failure" leftovers

        if [ "$(uname -s)" = Darwin ]; then
            skip "the .deb: not on a Mac"
        else
            # Pretended sudo, apt and dpkg: the menus may only say "installed" when dpkg does.
            mkdir "$tmp/bin"
            printf '#!/bin/sh\necho "$*" >> "$HOME/sudo-calls"\ncase "$*" in *"apt install"*) [ -f "$HOME/sudo-works" ] && touch "$HOME/package"; exit 0;; *"apt remove"*) rm -f "$HOME/package";; esac\n' > "$tmp/bin/sudo"
            printf '#!/bin/sh\n[ -f "$HOME/package" ] && printf "install ok installed|1.0" || exit 1\n' > "$tmp/bin/dpkg-query"
            printf '#!/bin/sh\nexit 0\n' > "$tmp/bin/apt"; cp "$tmp/bin/apt" "$tmp/bin/dpkg"
            # The trash of the desktop, pretended as well
            printf '#!/bin/sh\n[ "$1 $2" = "trash --" ] && mkdir -p "$HOME/trash" && mv "$3" "$HOME/trash/"\n' > "$tmp/bin/gio"
            chmod 755 "$tmp/bin/"*
            PATH="$tmp/bin:$PATH"
            echo good > "$HOME/pretend"
            menu "the .deb, sudo did not install it, package kept" 0 "$fake" "${advanced[@]}" type:1 see:"the build folder" type:1 see:"Check before" see:"--mode files" type:1 \
                see:"Almost there" not:"Dopamine is installed" key:esc see:"Almost there" type:2 see:"The package is kept" key:enter see:Welcome type:q see:"not installed yet"
            yes_if "the kept package is in the home folder" test -f "$HOME/Dopamine-1.deb"
            no_if "and no temporary folder is left" leftovers
            touch "$HOME/sudo-works"
            menu "the .deb is installed" 0 "$fake" "${advanced[@]}" type:1 see:"the build folder" type:1 see:"Check before" type:1 see:"Dopamine is installed" type:1 see:"Dopamine is installed"
            no_if "no temporary folder is left" leftovers
            menu "uninstall answered with no" 0 "$fake" see:Welcome type:3 see:"Remove this?" key:enter see:Welcome type:q
            yes_if "the package is still installed" test -f "$HOME/package"
            menu "uninstall the .deb, keep the settings" 0 "$fake" see:Welcome type:3 see:"Remove this?" type:1 see:"Dopamine is removed" key:enter see:"Also remove your settings" \
                key:enter see:Welcome type:q see:"are still in"
            yes_if "the settings are still there" test -f "$HOME/.config/Dopamine/Dopamine.db"
            touch "$HOME/package"
            menu "uninstall the .deb and the settings" 0 "$fake" see:Welcome type:3 see:"Remove this?" type:1 see:"Dopamine is removed" key:enter see:"Also remove your settings" \
                type:2 see:"Moved to the trash" key:enter see:Welcome type:q
            yes_if "the settings are in the trash, the music is not touched" test -f "$HOME/trash/Dopamine/Dopamine.db" -a -f "$HOME/Music/a.flac"
            yes_if "sudo only ran apt install and apt remove" test -z "$(grep -vE '^apt (install -y --reinstall --allow-downgrades [^ ]*/dopamine-package\.[A-Za-z0-9]{6}/Dopamine-1\.deb|remove -y dopamine)$' "$HOME/sudo-calls")"
        fi
    fi
fi

printf '\n%s passed, %s failed, %s skipped\n' "$passed" "$failed" "$skipped"
[ "$failed" = 0 ]
