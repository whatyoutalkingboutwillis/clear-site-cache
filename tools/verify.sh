#!/usr/bin/env bash
# Checks this extension before a browser can load it.
#   tools/verify.sh   → exits 0 only when everything passes
# Self-contained: the suites live in tests/ and their dev dependencies are
# declared in package.json — a fresh clone needs no setup, this script installs
# jsdom + ws on first run (node_modules is never committed).
set -uo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
TESTS="$SRC/tests"
fail=0

echo "── syntax ────────────────────────────────────────────"
for f in "$SRC"/background.js "$SRC"/popup.js "$SRC"/lib/*.js; do
  if node --check "$f" >/dev/null 2>&1; then echo "  ok    ${f#"$SRC"/}"; else
    echo "  FAIL  ${f#"$SRC"/}"; node --check "$f" 2>&1 | head -3 | sed 's/^/        /'; fail=1; fi
done

echo "── manifest ──────────────────────────────────────────"
python3 - "$SRC/manifest.json" <<'PY' || fail=1
import json, sys
m = json.load(open(sys.argv[1]))
perms = m.get("permissions", [])
opt = m.get("optional_permissions", [])
assert "browsingData" in opt, "browsingData must stay OPTIONAL"
assert "browsingData" not in perms, "browsingData must not be granted at install time"
assert "tabs" not in perms, "tabs must not be granted at install time"
assert not m.get("host_permissions"), "this extension needs no host permissions"
print("  ok    browsingData and tabs are optional; no host permissions")
PY

echo "── dependencies ──────────────────────────────────────"
if [ -d "$SRC/node_modules/jsdom" ] && [ -d "$SRC/node_modules/ws" ]; then
  echo "  ok    jsdom + ws present"
elif ! command -v npm >/dev/null 2>&1; then
  echo "  FAIL  npm not found — jsdom and ws are required by the suites"; fail=1
elif out=$(cd "$SRC" && npm install --no-save --no-audit --no-fund 2>&1); then
  echo "  ok    jsdom + ws installed (npm install --no-save)"
else
  echo "  FAIL  npm install"; printf '%s\n' "$out" | tail -5 | sed 's/^/        /'; fail=1
fi

echo "── unit suites ───────────────────────────────────────"
if out=$(cd "$TESTS" && node test_origins.mjs 2>&1); then
  echo "  ok    test_origins.mjs — $(printf '%s' "$out" | tail -1)"
else
  echo "  FAIL  test_origins.mjs"; printf '%s\n' "$out" | tail -5 | sed 's/^/        /'; fail=1
fi

echo "── end-to-end ────────────────────────────────────────"
echo "  (run tools/load-test.mjs — needs a browser; two local servers prove the cache really goes)"
[ $fail -eq 0 ] && echo "\nVERIFIED — safe to load" || echo "\nNOT SAFE — do not reload the extension"
exit $fail
