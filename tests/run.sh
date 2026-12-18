#!/bin/bash
# Runs every test, side by side, in about a minute. Nothing here touches the
# audio of this computer. Needs what Omarchy ships, plus Node.js.
set -uo pipefail
cd "$(dirname "$0")/.."
export OMARCHY_PATH=${OMARCHY_PATH:-/usr/share/omarchy}
work=$(mktemp -d "${TMPDIR:-/tmp}/apXXXXXX")
trap 'rm -rf "$work"' EXIT
node=$(node -p process.execPath) || exit 1

lint() {
  mkdir "$work/imports" && ln -s "$OMARCHY_PATH/shell" "$work/imports/qs"
  # Off: what it can't see into, such as Omarchy's untyped style groups and
  # properties declared `var`.
  /usr/lib/qt6/bin/qmllint -I "$work/imports" --max-warnings 0 \
    --unqualified disable --missing-property disable --incompatible-type disable *.qml
}

names=(decisions integration panel-dark panel-light panel-rtl qmllint validate)
"$node" --test tests/priority.test.js >"$work/decisions" 2>&1 & pids=($!)
tests/private-audio.sh "$node" tests/integration.js >"$work/integration" 2>&1 & pids+=($!)
THEME=tokyo-night tests/panel.sh >"$work/panel-dark" 2>&1 & pids+=($!)
THEME=catppuccin-latte tests/panel.sh >"$work/panel-light" 2>&1 & pids+=($!)
RTL=1 THEME=nord tests/panel.sh >"$work/panel-rtl" 2>&1 & pids+=($!)
lint >"$work/qmllint" 2>&1 & pids+=($!)
omarchy plugin validate . >"$work/validate" 2>&1 & pids+=($!)

failed=0
for i in "${!names[@]}"; do
  if wait "${pids[i]}"; then echo "pass  ${names[i]}"; else echo "FAIL  ${names[i]}"; failed=1; fi
  # With -v, or on failure, what it said.
  if [[ ${1:-} == -v || $failed == 1 ]]; then sed 's/^/      /' "$work/${names[i]}"; fi
done
exit $failed
