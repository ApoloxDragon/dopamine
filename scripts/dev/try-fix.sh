#!/usr/bin/env bash
# After changing dependencies or "overrides" in package.json: installs, runs every gate and prints a compact verdict.
# Logs of failed steps are kept; their last lines are printed.
# Usage: scripts/dev/try-fix.sh [--skip-build]
set -uo pipefail
cd "$(dirname "$0")/../.."
logs="$(mktemp -d)"
failed=0

step() {
    local name="$1"
    shift
    if "$@" >"$logs/$name.log" 2>&1; then
        echo "PASS  $name"
    else
        echo "FAIL  $name  (log: $logs/$name.log)"
        grep -vE "^npm warn deprecated" "$logs/$name.log" | grep -E "FAIL|●|Error|ERR|error" | head -15
        failed=1
    fi
}

step install npm install --ignore-scripts --no-audit --no-fund
step electron-binary node node_modules/electron/install.js
step sqlite-for-node npm rebuild better-sqlite3

# Independent checks run at the same time; their verdicts are printed in order.
unit_tests() { npx jest --silent --noStackTrace --testPathIgnorePatterns /node_modules/ 'image-processor\.spec' 'song-cache-real\.spec'; }
esm_tests() { npm run -s test:esm -- --silent; }
database_tests() { npx jest --silent --noStackTrace --config jest.database.integration.config.js; }
parallel() {
    local name pids=()
    for name in "$@"; do
        ( step "$name" "${name//-/_}" >"$logs/$name.verdict"; exit "$failed" ) &
        pids+=($!)
    done
    for name in "${pids[@]}"; do wait "$name" || failed=1; done
    for name in "$@"; do cat "$logs/$name.verdict"; done
}
production_build() { npm run build:prod; }
# What CI does: a full "npm ci" with every install script, on a machine without cached Node or Electron headers. The install
# above skips the scripts, so it cannot notice that one of them broke (tar 8 with node-gyp 12 did, and stopped every CI job).
clean_install() {
    local dir cache result
    dir="$(mktemp -d)"
    cache="$(npm config get cache)"
    mkdir "$dir/home"
    cp package.json package-lock.json electron-builder.config.js "$dir/"
    [ -f .npmrc ] && cp .npmrc "$dir/"
    (cd "$dir" && HOME="$dir/home" npm_config_cache="$cache" npm ci --no-audit --no-fund)
    result=$?
    rm -rf "$dir"
    return "$result"
}

# Lint must run and must not report more errors than the known pre-existing ones (scripts/dev/lint-baseline.txt).
lint_check() {
    local out errors
    out="$(npx ng lint 2>&1)"
    if echo "$out" | grep -q "An unhandled exception occurred"; then
        echo "$out" | grep "An unhandled exception" >&2
        return 1
    fi
    errors="$(echo "$out" | grep -cE '^\s+[0-9]+:[0-9]+\s+error')"
    echo "lint errors: $errors (baseline $(cat scripts/dev/lint-baseline.txt))"
    [ "$errors" -le "$(cat scripts/dev/lint-baseline.txt)" ]
}
lint() { lint_check; }
parallel unit-tests esm-tests database-tests
if [ "${1:-}" = "--skip-build" ]; then parallel clean-install lint; else parallel clean-install lint production-build; fi
grep -h "^lint errors" "$logs/lint.log" 2>/dev/null | sed 's/^/      /'

grep -hE "^Tests:" "$logs/unit-tests.log" "$logs/esm-tests.log" "$logs/database-tests.log" 2>/dev/null | sed 's/^/      /'
node scripts/dev/vuln-report.js --check scripts/dev/audit-baseline.json 2>&1 | grep -E "^npm audit|^Fixed since|^WARNING|^NEW|^No new" | cut -c1-400
exit "$failed"
