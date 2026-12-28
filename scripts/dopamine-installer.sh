#!/usr/bin/env bash
# The friendly way to install Dopamine (ApoloxDragon's fork) on Linux and macOS: menus, explanations and a progress screen.
#
#   bash dopamine-installer.sh
#
# This file only asks questions and shows what happens. The work is done by install-from-source.sh, which must be in the same
# folder; it can also be used alone, without questions (bash install-from-source.sh --help).
#
# What this file does itself:
#   - runs `sudo apt install` with the finished package, and `sudo apt remove dopamine`, only after you said yes;
#   - offers to install missing build tools with `sudo apt install`, only after you said yes;
#   - writes a log to ~/.cache/dopamine-installer-logs, and makes one temporary folder for the package, which it removes;
#   - moves Dopamine's settings to the trash, only when you ask for it. It never touches music files.
#
# Written for bash 3.2, the old version that every Mac has: no associative arrays, no mapfile, no ${name,,}, no fractions in read -t.
set -euo pipefail

ISSUES="https://github.com/ApoloxDragon/dopamine/issues"
RELEASES="https://github.com/ApoloxDragon/dopamine/releases"

if [ ! -t 0 ] || [ ! -t 1 ]; then
    echo "This installer has menus and needs a real terminal window: open one and run  bash dopamine-installer.sh" >&2
    echo "For scripts there is a version without menus:  bash install-from-source.sh --help" >&2
    exit 2
fi
case "${1:-}" in
    '') ;;
    -h|--help) sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "This installer has no options, it asks. For options use:  bash install-from-source.sh --help" >&2; exit 1 ;;
esac
if [ "$(id -u)" -eq 0 ]; then
    echo "Please run this as yourself, without sudo. It asks for your password only when it needs it." >&2
    exit 1
fi

HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ENGINE="$HERE/install-from-source.sh"
if [ ! -f "$ENGINE" ] || ! grep -q '^INSTALLER_PROTOCOL=1$' "$ENGINE"; then
    echo "The file install-from-source.sh must be in the same folder as this one, from the same version:" >&2
    echo "  $HERE" >&2
    echo "Download both files, see docs/INSTALL.md." >&2
    exit 1
fi
# The checks and the careful delete functions live there, once. Reading the file runs nothing.
# shellcheck source=scripts/install-from-source.sh
. "$ENGINE"
# shellcheck disable=SC2031 # the other file changes it in a subshell on purpose
case "${HOME:-}" in /?*) [ -d "$HOME" ] || die "your home folder does not exist" ;; *) die "HOME is not set to your home folder" ;; esac

# ---- the screen ----
E=$'\033'
CSI=$'\033['
PLAIN=0
UNICODE=0
[ -n "${TERM:-}" ] && [ "${TERM:-}" != dumb ] || PLAIN=1
case "${LC_ALL:-${LC_CTYPE:-${LANG:-}}}" in *[Uu][Tt][Ff]-8*|*[Uu][Tt][Ff]8*) UNICODE=1 ;; esac
[ "$PLAIN" = 0 ] && [ "$TERM" != linux ] || UNICODE=0 # the text console has no pictures for these characters

BOLD="" DIM="" ACCENT="" GOOD="" NOTE="" RESET=""
if [ "$PLAIN" = 0 ]; then
    RESET="${CSI}0m" BOLD="${CSI}1m"
    colors="$(tput colors 2>/dev/null || echo 0)"
    if [ -z "${NO_COLOR:-}" ] && [ "${colors:-0}" -ge 8 ]; then
        DIM="${CSI}2m" ACCENT="${CSI}36m" GOOD="${CSI}32m" NOTE="${CSI}33m"
    fi
fi
if [ "$UNICODE" = 1 ]; then
    S_TL="╭" S_TR="╮" S_BL="╰" S_BR="╯" S_H="─" S_V="│" S_POINT="❯" S_OK="✔" S_WAIT="·" S_LOGO="♪" S_KEYS="↑ ↓"
    SPINNER=("⠋" "⠙" "⠹" "⠸" "⠼" "⠴" "⠦" "⠧" "⠇" "⠏")
else
    S_TL="+" S_TR="+" S_BL="+" S_BR="+" S_H="-" S_V="|" S_POINT=">" S_OK="[x]" S_WAIT="[ ]" S_LOGO="*" S_KEYS="Arrow keys"
    SPINNER=("[|]" "[/]" "[-]" "[\\]")
fi

ROWS=24 COLS=80 WIDTH=76
FRAME="" FRAME_LINES=0
SCREEN_ON=0
STTY_SAVED="$(stty -g)"

ui_size() { # returns 0 when the size changed
    local size rows cols
    size="$(stty size 2>/dev/null || echo '24 80')"
    rows="${size%% *}" cols="${size##* }"
    case "$rows$cols" in ''|*[!0-9]*) rows=24 cols=80 ;; esac
    [ "$rows" -gt 0 ] || rows=24
    [ "$cols" -gt 0 ] || cols=80
    if [ "$rows" = "$ROWS" ] && [ "$cols" = "$COLS" ]; then return 1; fi
    ROWS="$rows" COLS="$cols" WIDTH=$((cols - 4))
    [ "$WIDTH" -le 76 ] || WIDTH=76
    [ "$WIDTH" -ge 20 ] || WIDTH=20
}

ui_on() {
    [ "$SCREEN_ON" = 0 ] || return 0
    SCREEN_ON=1
    [ "$PLAIN" = 1 ] || printf '%s' "${CSI}?1049h${CSI}?25l${CSI}2J"
    stty -echo susp undef 2>/dev/null || true
}

ui_off() {
    [ "$SCREEN_ON" = 1 ] || return 0
    SCREEN_ON=0
    stty "$STTY_SAVED" 2>/dev/null || true
    [ "$PLAIN" = 1 ] || printf '%s' "$RESET${CSI}?25h${CSI}?1049l"
}

ui_put() { # one line, not wrapped
    FRAME="$FRAME${1:-}"$'\n'
    FRAME_LINES=$((FRAME_LINES + 1))
}

ui_wrap() { # ui_wrap STYLE INDENT FIRST TEXT: wraps text between the words; FIRST starts the first line instead of the indent
    local style="$1" indent="$2" first="$3" room line="" word words
    room=$((WIDTH - ${#indent}))
    IFS=' ' read -r -a words <<< "$4"
    for word in ${words[@]+"${words[@]}"}; do
        if [ -n "$line" ] && [ $((${#line} + 1 + ${#word})) -gt "$room" ]; then
            ui_put "$first$style$line$RESET"
            first="$indent"
            line="$word"
        else
            line="${line:+$line }$word"
        fi
    done
    ui_put "$first$style$line$RESET"
}
ui_text() { ui_wrap "" "  " "  " "$1"; }
ui_dim() { ui_wrap "$DIM" "  " "  " "$1"; }
ui_note() { ui_wrap "$NOTE" "  " "  " "$1"; }
ui_item() { ui_wrap "" "    " "  $ACCENT$S_WAIT$RESET " "$1"; }
[ "$UNICODE" = 1 ] || ui_item() { ui_wrap "" "    " "  - " "$1"; }

ui_begin() { # ui_begin TITLE
    local bar="" i=2 title="$S_LOGO Dopamine installer"
    ui_size || true
    FRAME="" FRAME_LINES=0
    while [ "$i" -lt "$WIDTH" ]; do bar="$bar$S_H"; i=$((i + 1)); done
    ui_put " $ACCENT$S_TL$bar$S_TR$RESET"
    if [ "$PLAIN" = 1 ]; then
        ui_put " $S_V $title"
    else
        ui_put " $ACCENT$S_V$RESET $BOLD$title$RESET$DIM   ApoloxDragon's fork$RESET${CSI}K${CSI}$((WIDTH + 1))G$ACCENT$S_V$RESET"
    fi
    ui_put " $ACCENT$S_BL$bar$S_BR$RESET"
    ui_put ""
    ui_put "  $BOLD$1$RESET"
    ui_put ""
}

ui_show() {
    local text="$FRAME"
    if [ "$PLAIN" = 1 ]; then printf '\n%s' "$text"; return 0; fi
    text="${text//$'\n'/${CSI}K$'\n'}"
    if [ "$FRAME_LINES" -ge "$ROWS" ]; then
        printf '%s' "${CSI}2J${CSI}H${text%$'\n'}" # too small a window: the end, with the choices, stays visible
    else
        printf '%s' "${CSI}H$text${CSI}J"
    fi
}

ui_drain() { # forgets keys that were pressed while nobody was listening
    local old
    old="$(stty -g)"
    stty -icanon -echo min 0 time 0 2>/dev/null || return 0
    dd bs=4096 count=1 >/dev/null 2>&1 || true
    stty "$old" 2>/dev/null || true
}

KEY=""
ui_key() { # waits for a key: KEY is up, down, enter, esc, quit, resize, a digit or other
    local char="" next="" failures=0 last=$SECONDS
    while ! IFS= read -r -s -n 1 -t 1 char; do
        if ui_size; then KEY=resize; return 0; fi
        # A closed terminal fails at once, without the wait of a second.
        if [ "$SECONDS" = "$last" ]; then failures=$((failures + 1)); else failures=0 last=$SECONDS; fi
        [ "$failures" -lt 200 ] || exit 1
    done
    case "$char" in
        '') KEY=enter ;;
        "$E")
            KEY=esc
            IFS= read -r -s -n 1 -t 1 next || return 0
            case "$next" in '['|O) ;; *) KEY=other; return 0 ;; esac
            KEY=other
            while IFS= read -r -s -n 1 -t 1 next; do
                case "$next" in A) KEY=up; return 0 ;; B) KEY=down; return 0 ;; [A-Za-z~]) return 0 ;; esac
            done
            ;;
        [0-9]) KEY="$char" ;;
        q|Q) KEY=quit ;;
        k) KEY=up ;;
        j) KEY=down ;;
        *) KEY=other ;;
    esac
}

CHOICE=-1
# ui_menu BODY_FUNCTION START OPTION...: an option is "Label" or "Label|explanation". Sets CHOICE (0 is the first; -1 is back).
ui_menu() {
    local body="$1" current="$2" i label hint kept kept_lines redraw=1
    shift 2
    "$body"
    kept="$FRAME" kept_lines="$FRAME_LINES"
    while :; do
        if [ "$redraw" = 1 ]; then
            FRAME="$kept" FRAME_LINES="$kept_lines"
            i=0
            for label in "$@"; do
                hint=""
                case "$label" in *\|*) hint="${label#*|}" label="${label%%|*}" ;; esac
                if [ "$i" = "$current" ]; then
                    ui_put "  $ACCENT$BOLD$S_POINT $((i + 1)). $label$RESET"
                else
                    ui_put "    $((i + 1)). $label"
                fi
                [ -z "$hint" ] || ui_wrap "$DIM" "       " "       " "$hint"
                i=$((i + 1))
            done
            ui_put ""
            if [ $# = 1 ]; then
                ui_put "  ${DIM}Enter goes on    q quit$RESET"
            else
                ui_put "  $DIM$S_KEYS move    Enter choose    1-$# pick    Esc back    q quit$RESET"
            fi
            ui_show
        fi
        redraw=1
        ui_key
        case "$KEY" in
            up) current=$(((current + $# - 1) % $#)) ;;
            down) current=$(((current + 1) % $#)) ;;
            enter) CHOICE="$current"; return 0 ;;
            esc) CHOICE=-1; return 0 ;;
            quit) exit 0 ;;
            resize) "$body"; kept="$FRAME" kept_lines="$FRAME_LINES" ;;
            [1-9]) if [ "$KEY" -le $# ]; then CHOICE=$((KEY - 1)); return 0; fi; redraw=0 ;;
            *) redraw=0 ;;
        esac
    done
}

ANSWER=""
# ui_ask BODY_FUNCTION DEFAULT CHECK: a line of text; asks again until CHECK accepts it. Sets ANSWER.
ui_ask() {
    local body="$1" default="$2" check="$3" why="" typed
    while :; do
        "$body"
        ui_dim "Press Enter to take:"
        ui_put "  $BOLD$default$RESET"
        ui_put ""
        [ -z "$why" ] || { ui_note "$why"; ui_put ""; }
        ui_show
        stty "$STTY_SAVED" 2>/dev/null || true
        [ "$PLAIN" = 1 ] || printf '%s' "${CSI}?25h"
        typed=""
        IFS= read -r -e -p "  > " typed || { [ -t 0 ] || exit 1; }
        [ "$PLAIN" = 1 ] || printf '%s' "${CSI}?25l"
        stty -echo susp undef 2>/dev/null || true
        [ -n "$typed" ] || typed="$default"
        # shellcheck disable=SC2088 # the text the user typed starts with these two characters
        case "$typed" in '~/'*) typed="$HOME/${typed#'~/'}" ;; esac
        if why="$("$check" "$typed")"; then ANSWER="$typed"; return 0; fi
        [ -n "$why" ] || why="That does not work, please try something else."
    done
}

# Text from other programs, made safe to show: no control characters, one screen wide.
clean_line() { printf '%s' "$1" | LC_ALL=C sed $'s/\033\\[[0-9;]*[A-Za-z]//g' | LC_ALL=C tr -cd ' -~' | cut -c "1-$((WIDTH - 2))"; }

# ---- leaving, in every way ----
STATE=menu # menu: Ctrl-C leaves. busy: Ctrl-C is noted and handled by whoever runs
INTERRUPTED=0
CHANGED=0
ENGINE_PID=""
PACKAGE_DIR=""
FAREWELL=""

stop_engine() {
    local tries=0
    [ -n "$ENGINE_PID" ] || return 0
    # The engine and its programs are one group: ending them all lets the engine clean up right away.
    kill -TERM -- "-$ENGINE_PID" 2>/dev/null || true
    while kill -0 "$ENGINE_PID" 2>/dev/null && [ "$tries" -lt 600 ]; do sleep 0.2 || true; tries=$((tries + 1)); done
    kill -KILL -- "-$ENGINE_PID" 2>/dev/null || true
}

remove_package_folder() {
    [ -n "$PACKAGE_DIR" ] || return 0
    remove_own_folder "$PACKAGE_DIR" dopamine-package || true
    PACKAGE_DIR=""
}

on_exit() {
    local status=$?
    set +e # the terminal may be gone already: a message that cannot be shown must not stop the cleaning up
    trap '' INT TERM HUP
    ui_off
    if [ -n "$ENGINE_PID" ]; then echo "Stopping and cleaning up..."; stop_engine; fi
    remove_package_folder
    if [ -n "$FAREWELL" ]; then
        printf '\n%s\n' "$FAREWELL"
    elif [ "$CHANGED" = 0 ]; then
        printf 'Nothing was installed or removed. Bye!\n'
    fi
    exit "$status"
}
on_interrupt() {
    INTERRUPTED=1
    [ "$STATE" = busy ] || exit 130
}
trap on_exit EXIT
trap on_interrupt INT
trap 'exit 143' TERM HUP

# ---- what is on this computer ----
deb_version() { # prints the version of the installed package, or fails
    local found
    ! is_mac && command -v dpkg-query >/dev/null 2>&1 || return 1
    # shellcheck disable=SC2016 # dpkg fills these in, not the shell
    found="$(dpkg-query -W -f='${Status}|${Version}' dopamine 2>/dev/null)" || return 1
    case "$found" in 'install ok installed|'*) printf '%s' "${found#*|}" ;; *) return 1 ;; esac
}

is_admin() { # people in these groups may normally use sudo
    case " $(id -nG 2>/dev/null) " in *' sudo '*|*' admin '*|*' wheel '*) return 0 ;; *) return 1 ;; esac
}

settings_folder() {
    if is_mac; then printf '%s' "$HOME/Library/Application Support/Dopamine"; return 0; fi
    case "${XDG_CONFIG_HOME:-}" in /*) printf '%s' "$XDG_CONFIG_HOME/Dopamine" ;; *) printf '%s' "$HOME/.config/Dopamine" ;; esac
}

is_settings_folder() {
    local folder
    folder="$(settings_folder)"
    [ -d "$folder" ] && [ ! -L "$folder" ] && [ -O "$folder" ] || return 1
    [ -f "$folder/Dopamine.db" ] || [ -f "$folder/config.json" ]
}

is_running() { command -v pgrep >/dev/null 2>&1 && pgrep -u "$(id -u)" -x '[Dd]opamine' >/dev/null 2>&1; }

# ---- building ----
ENGINE_ARGS=()
BUILD_STATUS=0
LOG=""
MAX_STEP="$STEP_COUNT"
TITLE=""

S_CONTINUE=$'\\'
# Prints a command so that it can be copied, one option per line.
print_command() {
    local word out="$1"
    shift
    for word in "$@"; do
        case "$word" in
            --*) out="$out $S_CONTINUE"$'\n'"      $word" ;;
            *) out="$out $(printf '%q' "$word")" ;;
        esac
    done
    printf '%s' "$out"
}

put_command() {
    local line
    while IFS= read -r line; do ui_put "    $ACCENT$line$RESET"; done <<< "$(print_command "$@")"
}

new_log() {
    local folder
    folder="$(cache_home)/dopamine-installer-logs"
    LOG=""
    mkdir -p -- "$folder" || return 1
    LOG="$(mktemp "$folder/$(date +%Y%m%d-%H%M%S).log.XXXXXX")" || return 1
    printf 'Command: %s\n' "$(print_command "bash $(printf '%q' "$ENGINE")" "${ENGINE_ARGS[@]}")" > "$LOG"
}

last_step() {
    local line
    line="$(LC_ALL=C grep -a '^STEP [0-9]/[0-9] ' "$LOG" 2>/dev/null | tail -n 1 || true)"
    line="${line#STEP }"
    case "${line%%/*}" in [1-9]) printf '%s' "${line%%/*}" ;; *) printf 1 ;; esac
}

draw_progress() { # draw_progress CURRENT TICK SECONDS_PASSED MESSAGE
    local i=1 mark name
    ui_begin "$TITLE"
    while [ "$i" -le "$MAX_STEP" ]; do
        if [ "$i" -gt "$STEP_COUNT" ]; then name="Installing it (this asks for your password)"; else name="$(step_name "$i")"; fi
        if [ "$i" -lt "$1" ]; then ui_put "   $GOOD$S_OK$RESET $name"
        elif [ "$i" = "$1" ]; then
            mark="${SPINNER[$(($2 % ${#SPINNER[@]}))]}"
            ui_put "   $ACCENT$mark $BOLD$name$RESET"
        else ui_put "   $DIM$S_WAIT $name$RESET"; fi
        i=$((i + 1))
    done
    ui_put ""
    ui_put "  $(printf 'Time: %d:%02d' $(($3 / 60)) $(($3 % 60)))"
    ui_put ""
    ui_dim "$4"
    ui_show
}

run_engine() { # runs the engine with ENGINE_ARGS behind the progress screen. Sets BUILD_STATUS
    local started=$SECONDS tick=0 current=1 shown=0 tty pressed
    new_log || { BUILD_STATUS=1; return 0; }
    INTERRUPTED=0
    STATE=busy
    set -m # a process group of its own, see stop_engine
    "${BASH:-bash}" "$ENGINE" "${ENGINE_ARGS[@]}" >> "$LOG" 2>&1 < /dev/null &
    ENGINE_PID=$!
    set +m
    # Ctrl-C comes in as a key here. As a signal it would sometimes get lost: bash forgets it when a command just ended by itself.
    tty="$(stty -g)"
    stty -isig -icanon -echo min 0 time 2 2>/dev/null || true
    while kill -0 "$ENGINE_PID" 2>/dev/null; do
        if [ "$INTERRUPTED" = 1 ]; then
            draw_progress "$current" "$tick" $((SECONDS - started)) "Stopping, and removing the build files. One moment..."
            stop_engine
            break
        fi
        [ $((tick % 5)) != 0 ] || current="$(last_step)"
        if [ "$PLAIN" = 0 ] || [ "$current" != "$shown" ]; then
            draw_progress "$current" "$tick" $((SECONDS - started)) \
                "Some steps take several minutes without anything to see. You can use your computer in the meantime. Ctrl-C stops and cleans up."
            shown="$current"
        fi
        tick=$((tick + 1))
        pressed="$(dd bs=16 count=1 2>/dev/null | LC_ALL=C tr -cd '\003')" || true # waits for a key, at most 0.2 seconds
        [ -z "$pressed" ] || INTERRUPTED=1
    done
    stty "$tty" 2>/dev/null || true
    BUILD_STATUS=0
    wait "$ENGINE_PID" 2>/dev/null || BUILD_STATUS=$?
    ENGINE_PID=""
    STATE=menu
    ui_drain
}

body_failed() {
    local line lines="" work step
    step="$(step_name "$(last_step)")"
    work="$(sed -n 's/^WORKDIR //p' "$LOG" | head -n 1)"
    if [ "$INTERRUPTED" = 1 ]; then
        ui_begin "Stopped"
        ui_text "You stopped the installation. It did not finish."
    else
        ui_begin "Sorry, that did not work"
        ui_text "The installation stopped at this step: $step. It did not finish. Your music, settings and collection were not touched."
        ui_put ""
        if LC_ALL=C grep -aqiE 'could not resolve host|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|could not download|connection timed out' "$LOG"; then
            ui_note "It looks like a problem with the internet connection. Often it helps to just try again."
            ui_put ""
        fi
        ui_dim "The last messages:"
        lines="$(LC_ALL=C grep -avE '^[[:space:]]*$|^== removing' "$LOG" | tail -n 6)"
        while IFS= read -r line; do ui_put "    $DIM$(clean_line "$line")$RESET"; done <<< "$lines"
    fi
    ui_put ""
    if [ -n "$work" ] && [ -d "$work" ]; then ui_note "The build folder is still there: $work"
    elif [ -n "$work" ]; then ui_text "The build files were removed."; fi
    ui_dim "Everything that was printed is in this file:"
    ui_put "  $LOG"
    if [ "$INTERRUPTED" != 1 ]; then
        ui_dim "If it keeps happening, please report it with that file:"
        ui_put "  $ISSUES"
    fi
    ui_put ""
}

show_failed() {
    [ -n "$LOG" ] || { MESSAGE_TITLE="Sorry, that did not work"; MESSAGE="The log file in $(cache_home) could not be written. Is the disk full?"; show_message; return 0; }
    ui_menu body_failed 0 "Back to the start"
    CHANGED=1 # not true for sure, but then "nothing was installed" would not be either
    FAREWELL="The installation did not finish. The log is in $LOG"
}

MESSAGE_TITLE="" MESSAGE=""
body_message() { local line; ui_begin "$MESSAGE_TITLE"; while IFS= read -r line; do ui_text "$line"; done <<< "$MESSAGE"; ui_put ""; }
show_message() { ui_menu body_message 0 "OK"; }

# Runs the engine's own checks with ENGINE_ARGS and helps with missing tools. Fails when the installation cannot start.
MISSING=""
body_missing() {
    ui_begin "A few free tools are missing"
    ui_text "To build Dopamine, your computer needs these programs, and they are not installed yet:"
    ui_put "    $BOLD$MISSING$RESET"
    ui_put ""
    ui_text "They come from your own system's software store. This command installs them (they stay installed afterwards):"
    ui_put "    $ACCENT$(tools_command)$RESET"
    ui_put ""
}
ready_to_start() {
    local output status line
    while :; do
        status=0
        output="$("${BASH:-bash}" "$ENGINE" "${ENGINE_ARGS[@]}" --check 2>&1 < /dev/null)" || status=$?
        [ "$status" != 0 ] || return 0
        if [ "$status" = 3 ]; then
            MISSING="$(printf '%s\n' "$output" | sed -n 's/^MISSING //p' | head -n 1)"
            if has_apt; then
                ui_menu body_missing 0 "Install them now|Asks for your password. Nothing shows while you type it, that is normal." "No, go back"
                [ "$CHOICE" = 0 ] || return 1
                CHANGED=1
                in_foreground sudo apt install -y git curl tar xz-utils && continue
                MESSAGE_TITLE="The tools were not installed" MESSAGE="Without them Dopamine cannot be built. Was the password right? You can also run the command yourself and start again:"$'\n'"$(tools_command)"
                show_message
            else
                ui_menu body_missing 0 "OK|Run the command in a terminal, then start this installer again."
            fi
            return 1
        fi
        line="$(printf '%s\n' "$output" | sed -n 's/^ERROR: //p' | head -n 1)"
        MESSAGE_TITLE="This cannot start yet"
        MESSAGE="$(clean_message "${line:-The check of your computer failed.}")"
        show_message
        return 1
    done
}
clean_message() { printf '%s' "$1" | LC_ALL=C tr -d '\000-\037\177'; }

in_foreground() { # runs a command on the normal screen, for the password question
    local status=0
    ui_off
    printf '\n%s\n\n' "This runs now:  $*"
    STATE=busy INTERRUPTED=0
    "$@" || status=$?
    STATE=menu
    ui_on
    ui_drain
    return "$status"
}

SOURCE_REF="$STABLE_REF" SOURCE_REPO="$OFFICIAL_REPO" INSTALL_KIND="" PREFIX="" OUTPUT="" NO_SANDBOX=0

prepare_args() { # ENGINE_ARGS for the choices. A .deb is built first and installed by this script, so that the password question is visible
    ENGINE_ARGS=(--repo "$SOURCE_REPO" --ref "$SOURCE_REF")
    MAX_STEP="$STEP_COUNT"
    case "$INSTALL_KIND" in
        deb)
            [ -n "$PACKAGE_DIR" ] || PACKAGE_DIR="$(make_own_folder dopamine-package)" || die "could not make a folder in $(cache_home)"
            ENGINE_ARGS=("${ENGINE_ARGS[@]}" --mode files --output "$PACKAGE_DIR")
            MAX_STEP=$((STEP_COUNT + 1))
            ;;
        files) ENGINE_ARGS=("${ENGINE_ARGS[@]}" --mode files --output "$OUTPUT") ;;
        user)
            ENGINE_ARGS=("${ENGINE_ARGS[@]}" --mode user --prefix "$PREFIX")
            [ "$NO_SANDBOX" = 0 ] || ENGINE_ARGS=("${ENGINE_ARGS[@]}" --allow-no-sandbox)
            ;;
    esac
    [ "$KEEP" = 0 ] || ENGINE_ARGS=("${ENGINE_ARGS[@]}" --keep)
    ENGINE_ARGS=("${ENGINE_ARGS[@]}" --yes)
}

package_file() { local file; for file in "$PACKAGE_DIR"/*.deb; do if [ -f "$file" ]; then printf '%s' "$file"; return 0; fi; done; return 1; }

body_deb_failed() {
    ui_begin "Almost there"
    ui_text "Dopamine was built, but it is not installed: the last step did not work or was stopped. Maybe the password was not right, or another program was installing something."
    ui_put ""
}

install_deb() { # returns 0 only when the package is really installed
    local file kept
    file="$(package_file)" || return 1
    while :; do
        if in_foreground sudo apt install -y --reinstall --allow-downgrades "$file" && deb_version >/dev/null; then
            CHANGED=1
            return 0
        fi
        CHOICE=-1
        while [ "$CHOICE" = -1 ]; do # Esc does not throw away what took minutes to build
            ui_menu body_deb_failed 0 "Try again" "Keep the finished package|Puts it in your home folder, so that you can install it later." "Stop, and remove the package"
        done
        case "$CHOICE" in
            0) ;;
            1)
                kept="$(copy_package "$file" "$HOME")" || { MESSAGE_TITLE="That did not work" MESSAGE="The package could not be copied to your home folder."; show_message; continue; }
                kept="${kept#== copied to }"
                CHANGED=1
                FAREWELL="Dopamine is not installed yet. The package is here: $kept"$'\n'"Install it with:  sudo apt install $(printf '%q' "$kept")"
                MESSAGE_TITLE="The package is kept" MESSAGE="$FAREWELL"
                show_message
                return 1
                ;;
            *) FAREWELL="Dopamine was not installed."; return 1 ;;
        esac
    done
}

DONE_TEXT=""
body_done() {
    local line
    ui_begin "$GOOD$S_OK$RESET$BOLD $DONE_TITLE"
    while IFS= read -r line; do ui_text "$line"; done <<< "$DONE_TEXT"
    ui_put ""
}
DONE_TITLE=""

start_installation() { # everything after the last question
    local work
    TITLE="Building Dopamine"
    run_engine
    if [ "$BUILD_STATUS" != 0 ]; then
        show_failed
        remove_package_folder
        return 0
    fi
    case "$INSTALL_KIND" in
        deb)
            if ! install_deb; then remove_package_folder; return 0; fi
            remove_package_folder
            DONE_TITLE="Dopamine is installed"
            DONE_TEXT="Open the menu with all your apps and look for Dopamine. (If it is not there yet, log out and in again.)"
            ;;
        user)
            CHANGED=1
            DONE_TITLE="Dopamine is installed"
            if is_mac; then
                DONE_TEXT="Open the Applications folder in your home folder and double-click Dopamine."
            else
                DONE_TEXT="Open the menu with all your apps and look for Dopamine. (If it is not there yet, log out and in again.) Or start it with:"$'\n'"$PREFIX/dopamine"
                if grep -aq '^WARNING: .*dopamine.desktop exists' "$LOG"; then
                    DONE_TEXT="There is already a menu entry for Dopamine from another installation, and it was left as it is. Start this one with:"$'\n'"$PREFIX/dopamine"
                fi
            fi
            ;;
        files)
            CHANGED=1
            DONE_TITLE="The package is ready"
            DONE_TEXT="It is not installed, as you wanted. You find it here:"$'\n'"$(sed -n 's/^== copied to //p' "$LOG" | tail -n 1)"
            ;;
    esac
    if [ "$INSTALL_KIND" != files ]; then
        DONE_TEXT="$DONE_TEXT"$'\n'"To remove it one day: start this installer again and choose \"Uninstall Dopamine\"."
    fi
    if [ "$KEEP" = 1 ]; then
        work="$(sed -n 's/^WORKDIR //p' "$LOG" | head -n 1)"
        DONE_TEXT="$DONE_TEXT"$'\n'"The build folder was kept, as you wanted: $work"
    else
        DONE_TEXT="$DONE_TEXT"$'\n'"The build files were removed. The log is in $LOG"
    fi
    FAREWELL="$DONE_TITLE."$'\n'"$DONE_TEXT"
    ui_menu body_done 0 "Finish" "Back to the start"
    [ "$CHOICE" != 0 ] || exit 0
}

# ---- easy ----
body_easy() {
    ui_begin "Install Dopamine"
    ui_text "This is what happens when you say yes:"
    ui_item "Your computer builds Dopamine itself, from its open source code."
    ui_item "That takes about 5 to 15 minutes and downloads about 500 MB."
    if [ "$INSTALL_KIND" = deb ]; then
        ui_item "At the end it asks for your password once, to install the app."
    else
        ui_item "It is installed only for you. No password needed."
    fi
    ui_item "Afterwards all the build files are removed again."
    ui_item "Your music is never touched."
    if [ -n "$(installed_copies)" ] || deb_version >/dev/null; then
        ui_item "The Dopamine you have now is replaced. Your settings and collection stay."
    fi
    ui_put ""
    if is_mac; then ui_note "On a Mac this is still an experiment: nobody has tried it yet."; ui_put ""; fi
    if [ "$INSTALL_KIND" = user ] && sandbox_needs_package; then
        ui_note "Your system may refuse to start Dopamine when it is installed only for you. Ask somebody with an administrator account to run this installer, if you can."
        ui_put ""
    fi
}

flow_easy() {
    SOURCE_REF="$STABLE_REF" SOURCE_REPO="$OFFICIAL_REPO" PREFIX="$(default_prefix)" OUTPUT="" NO_SANDBOX=0 KEEP=0
    if has_apt && is_admin; then INSTALL_KIND=deb; else INSTALL_KIND=user; fi
    prepare_args
    if ready_to_start; then
        ui_menu body_easy 0 "Yes, install Dopamine" "No, go back"
        if [ "$CHOICE" = 0 ]; then start_installation; fi
    fi
    remove_package_folder
}

# ---- advanced ----
body_version() { ui_begin "Advanced 1/5: which version?"; ui_text "The name of a branch or tag in the source."; ui_put ""; }
body_source() { ui_begin "Advanced 2/5: where does the source come from?"; ui_text "The build runs code from there with your rights, so only use a source you trust."; ui_put ""; }
body_kind() { ui_begin "Advanced 3/5: how to install it?"; }
body_prefix() { ui_begin "Advanced 4/5: install folder"; ui_text "A folder that does not exist yet, or where this installer put Dopamine before."; ui_put ""; }
body_output() { ui_begin "Advanced 4/5: where to put the package?"; }
body_sandbox() {
    ui_begin "Advanced 4/5: Chromium's sandbox"
    ui_text "The sandbox limits the damage when a harmful file or web answer attacks the app. Without it, such an attack could do everything you can do on this computer."
    ui_put ""
    if sandbox_needs_package; then
        ui_note "Your system only allows the sandbox to apps installed as a package, so with it Dopamine may refuse to start from your own folder. The .deb does not have this problem."
    else
        ui_text "Your system seems to allow it, so there should be no reason to switch it off."
    fi
    ui_put ""
}
body_keep() { ui_begin "Advanced 5/5: the build folder"; ui_text "It holds the source, the npm packages and the tools (a few GB)."; ui_put ""; }
body_review() {
    ui_begin "Check before it starts"
    ui_text "This command does the work. You can copy it and run it yourself:"
    put_command "bash $(printf '%q' "$ENGINE")" "${ENGINE_ARGS[@]}"
    if [ "$INSTALL_KIND" = deb ]; then
        ui_put ""
        ui_text "Then this installs the package from that temporary folder (asks for your password):"
        ui_put "    ${ACCENT}sudo apt install -y --reinstall --allow-downgrades <the .deb>$RESET"
    fi
    ui_put ""
}

flow_advanced() {
    local kinds first
    SOURCE_REF="$STABLE_REF" SOURCE_REPO="$OFFICIAL_REPO" PREFIX="$(default_prefix)" OUTPUT="$HOME/dopamine-package" NO_SANDBOX=0 KEEP=0

    ui_menu body_version 0 "Stable (apolox-master)|The released version. Take this one if you are not sure." \
        "Newest development (apolox-dev)|What is being worked on now. Can have rough edges." "Another branch or tag|You type its name."
    case "$CHOICE" in
        0) ;;
        1) SOURCE_REF="apolox-dev" ;;
        2) ui_ask body_version "$STABLE_REF" check_ref; SOURCE_REF="$ANSWER" ;;
        *) return 0 ;;
    esac

    ui_menu body_source 0 "The official repository of this fork|$OFFICIAL_REPO" "Another one|An https address or a git folder on this computer."
    case "$CHOICE" in
        0) ;;
        1) ui_ask body_source "$OFFICIAL_REPO" check_repo; SOURCE_REPO="$ANSWER" ;;
        *) return 0 ;;
    esac

    if has_apt; then
        kinds=(deb user files)
        ui_menu body_kind 0 "For everyone on this computer (.deb package)|Best choice here: your system knows about it, and the sandbox works. Asks for your password at the end." \
            "Only for me, in a folder|No password needed." "Only build the package|Installs nothing."
    else
        kinds=(user files)
        first="Your system has no apt, so this is the way to go. No password needed."
        ! is_mac || first="Goes into the Applications folder of your home folder. No password needed."
        ui_menu body_kind 0 "Only for me, in a folder|$first" "Only build the package|Installs nothing."
    fi
    [ "$CHOICE" -ge 0 ] || return 0
    INSTALL_KIND="${kinds[$CHOICE]}"

    if [ "$INSTALL_KIND" = files ]; then
        ui_ask body_output "$OUTPUT" check_output
        OUTPUT="$(strip_slashes "$ANSWER")"
    elif [ "$INSTALL_KIND" = user ]; then
        ui_ask body_prefix "$PREFIX" check_new_prefix
        PREFIX="$(strip_slashes "$ANSWER")"
        if ! is_mac; then
            ui_menu body_sandbox 0 "Keep the sandbox (recommended)" "Start Dopamine without the sandbox|Less safe."
            [ "$CHOICE" -ge 0 ] || return 0
            NO_SANDBOX="$CHOICE"
        fi
    fi

    ui_menu body_keep 0 "Remove it at the end (recommended)" "Keep it, I want to look at it|You have to remove it yourself later."
    [ "$CHOICE" -ge 0 ] || return 0
    KEEP="$CHOICE"

    prepare_args
    if ready_to_start; then
        ui_menu body_review 0 "Start" "Cancel, go back to the start"
        if [ "$CHOICE" = 0 ]; then start_installation; fi
    fi
    remove_package_folder
}

check_new_prefix() {
    local path
    path="$(strip_slashes "$1")"
    check_prefix "$path" || return 1
    if { [ -e "$path" ] || [ -L "$path" ]; } && ! is_installed_copy "$path"; then
        echo "That folder exists and is not from this installer. Choose one that does not exist yet."
        return 1
    fi
}

# ---- uninstall ----
FOUND_DEB="" UNINSTALL_WHAT=""
body_uninstall() {
    ui_begin "Uninstall Dopamine"
    ui_text "What do you want to remove? Your settings, your collection and your music stay."
    ui_put ""
}
body_uninstall_sure() {
    ui_begin "Uninstall Dopamine"
    ui_text "Remove this?"
    ui_put "    $BOLD$UNINSTALL_WHAT$RESET"
    ui_put ""
    ui_text "Your settings, your collection and your music stay."
    ui_put ""
}
body_running() {
    ui_begin "Dopamine is open"
    ui_text "Please close Dopamine first."
    ui_put ""
}
body_settings() {
    ui_begin "Also remove your settings and collection?"
    ui_text "Dopamine is removed. What it remembered is still in this folder:"
    ui_put "    $(settings_folder)"
    ui_put ""
    ui_note "It holds your settings, your collection, your ratings and your play counts. Keep it if you may use Dopamine again, also another version of it."
    ui_put ""
    ui_text "Your music files are somewhere else and are never touched."
    ui_put ""
}

wait_until_closed() {
    while is_running; do
        ui_menu body_running 0 "I closed it" "Go back"
        [ "$CHOICE" = 0 ] || return 1
    done
}

offer_settings() {
    local folder moved=0
    is_settings_folder || return 0
    # Another copy still uses them.
    if [ -n "$(installed_copies)" ] || deb_version >/dev/null; then return 0; fi
    ui_menu body_settings 0 "No, keep them (recommended)" "Yes, move them to the trash"
    [ "$CHOICE" = 1 ] || { FAREWELL="$FAREWELL"$'\n'"Your settings and collection are still in $(settings_folder)"; return 0; }
    wait_until_closed || return 0
    is_settings_folder || return 0
    folder="$(settings_folder)"
    # The trash and not a delete: ratings and play counts of years cannot be made again.
    if is_mac; then
        [ -d "$HOME/.Trash" ] && mv -n -- "$folder" "$HOME/.Trash/Dopamine settings $(date +%Y%m%d-%H%M%S)" && moved=1
    elif command -v gio >/dev/null 2>&1; then
        gio trash -- "$folder" >/dev/null 2>&1 && moved=1
    fi
    if [ "$moved" = 1 ] && [ ! -e "$folder" ]; then
        MESSAGE_TITLE="Moved to the trash" MESSAGE="Your settings and collection are in the trash now. As long as you do not empty it, you can bring them back."
        FAREWELL="$FAREWELL"$'\n'"Your settings and collection are in the trash."
    else
        MESSAGE_TITLE="Not removed" MESSAGE="The folder could not be moved to the trash, so it is still there. You can remove it yourself in your file manager:"$'\n'"$folder"
        FAREWELL="$FAREWELL"$'\n'"Your settings and collection are still in $folder"
    fi
    show_message
}

flow_uninstall() {
    local copies=() copy options=() kinds=() what output status
    while IFS= read -r copy; do [ -z "$copy" ] || copies=(${copies[@]+"${copies[@]}"} "$copy"); done <<< "$(installed_copies)"
    if FOUND_DEB="$(deb_version)"; then
        options=("The package on this computer, version ${FOUND_DEB//|/ }|Asks for your password.")
        kinds=(deb)
    fi
    for copy in ${copies[@]+"${copies[@]}"}; do
        options=(${options[@]+"${options[@]}"} "The copy only for me|In $copy")
        kinds=(${kinds[@]+"${kinds[@]}"} "$copy")
    done
    if [ "${#options[@]}" = 0 ]; then
        MESSAGE_TITLE="Nothing to uninstall"
        MESSAGE="No Dopamine was found that came as a .deb package or from this installer. If you got it as a Snap, a Flatpak or an AppImage, remove it where you got it."
        show_message
        return 0
    fi
    what=0
    if [ "${#options[@]}" -gt 1 ]; then
        ui_menu body_uninstall 0 "${options[@]}" "Go back"
        [ "$CHOICE" -ge 0 ] && [ "$CHOICE" -lt "${#options[@]}" ] || return 0
        what="$CHOICE"
    fi
    if [ "${kinds[$what]}" = deb ]; then UNINSTALL_WHAT="Dopamine $FOUND_DEB (package, asks for your password)"; else UNINSTALL_WHAT="${kinds[$what]}"; fi
    ui_menu body_uninstall_sure 1 "Yes, remove it" "No, go back"
    [ "$CHOICE" = 0 ] || return 0
    wait_until_closed || return 0

    status=0
    if [ "${kinds[$what]}" = deb ]; then
        in_foreground sudo apt remove -y dopamine || status=$?
        ! deb_version >/dev/null || status=1
        output=""
    else
        output="$("${BASH:-bash}" "$ENGINE" --uninstall --prefix "${kinds[$what]}" --yes 2>&1 < /dev/null)" || status=$?
        ! is_installed_copy "${kinds[$what]}" || status=1
    fi
    if [ "$status" != 0 ]; then
        MESSAGE_TITLE="Dopamine was not removed"
        MESSAGE="Something went wrong. $(clean_message "$(printf '%s\n' "$output" | tail -n 1)")"
        show_message
        return 0
    fi
    CHANGED=1
    FAREWELL="Dopamine was removed. Your music was not touched."
    if [ "${kinds[$what]}" != deb ] && [ -d "${kinds[$what]}" ]; then
        FAREWELL="$FAREWELL"$'\n'"There are other files in ${kinds[$what]} that this installer did not put there. They were left alone."
    fi
    MESSAGE_TITLE="Dopamine is removed" MESSAGE="$FAREWELL"
    show_message
    offer_settings
}

# ---- help and the main menu ----
body_about() {
    ui_begin "What does this do?"
    ui_text "Dopamine is a free music player. This installer takes its source code, which everybody can read, and turns it into the app on your own computer. You don't have to trust a finished file from somebody else."
    ui_put ""
    ui_item "It works in one temporary folder in $(cache_home) and removes it at the end, also when something fails."
    ui_item "It uses programs and libraries from github.com, npmjs.com and nodejs.org."
    ui_item "Only your system (sudo) asks for your password, never this installer."
    ui_item "It never opens, changes or removes your music."
    ui_item "Uninstalling removes only what was installed. Your collection, ratings and play counts stay, unless you say otherwise."
    ui_put ""
    ui_dim "Ready-made packages: $RELEASES"
    ui_put ""
}
body_main() {
    ui_begin "Welcome! What would you like to do?"
}

main_menu() {
    local current=0
    ui_on
    while :; do
        ui_menu body_main "$current" "Install Dopamine (easy)|For everyone. One question, the rest goes by itself." \
            "Install Dopamine (advanced)|You choose the version, the source and the folder." \
            "Uninstall Dopamine" "What does this do? (read first)" "Quit"
        [ "$CHOICE" -lt 0 ] || current="$CHOICE"
        case "$CHOICE" in
            0) flow_easy ;;
            1) flow_advanced ;;
            2) flow_uninstall ;;
            3) ui_menu body_about 0 "Back" ;;
            4|-1) exit 0 ;;
        esac
    done
}

main_menu
