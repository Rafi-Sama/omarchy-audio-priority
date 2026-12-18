#!/bin/bash
# Draws and works the panel offscreen, over a pretend service. With a folder as
# the first argument it also saves a picture of every state there.
# THEME=<name> picks an Omarchy theme, RTL=1 mirrors the layout.
set -euo pipefail
plugin=$(realpath "$(dirname "$0")/..")
omarchy=${OMARCHY_PATH:-/usr/share/omarchy}
work=$(mktemp -d "${TMPDIR:-/tmp}/apXXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir -p "$work"/{config,run,home} && chmod 700 "$work/run"
for item in "$omarchy"/shell/*; do
  [[ ${item##*/} == shell.qml ]] || ln -s "$item" "$work/config/${item##*/}"
done
sed "s|file:PLUGIN|file://$plugin|" "$plugin/tests/harness/panel.qml" > "$work/config/shell.qml"
cp "$plugin/Priority.js" "$work/config/"
if [[ -n ${THEME:-} ]]; then "$plugin/tests/theme.sh" "$THEME" "$work/home"; else ln -s "$HOME/.local" "$work/home/.local"; fi
# Its own runtime folder and no sound server: the panel needs neither.
timeout 60 env -u WAYLAND_DISPLAY HOME="$work/home" XDG_RUNTIME_DIR="$work/run" PULSE_SERVER=none PIPEWIRE_REMOTE=none \
  QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=software SHOTS="${1:-}" RTL="${RTL:-}" \
  quickshell -p "$work/config" --no-color > "$work/log" 2>&1 || true
grep -o 'RESULT .*' "$work/log" | sed 's/^RESULT /  /' || true
# Anything our own files complain about is a failure too.
if grep -E 'WARN|ERROR' "$work/log" | grep -F "$plugin"; then exit 1; fi
grep -q 'RESULT done, 0 failed' "$work/log" || { tail -20 "$work/log" >&2; exit 1; }
