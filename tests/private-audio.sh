#!/bin/bash
# Runs a command against a private PipeWire + WirePlumber: its own runtime,
# state and config folders, its own D-Bus session, and no hardware monitors.
# Refuses to run the command unless the private server is the one that answers.
# Usage: private-audio.sh <command> [args...]
set -euo pipefail

if [[ ${1:-} != --inside ]]; then
  root=$(mktemp -d "${TMPDIR:-/tmp}/apXXXXXX")
  trap 'rm -rf "$root"' EXIT
  mkdir -p -m 700 "$root"/{run,home,config,state,cache,data}
  mkdir -p "$root/config/wireplumber/wireplumber.conf.d"
  cat > "$root/config/wireplumber/wireplumber.conf.d/private.conf" <<'CONF'
wireplumber.profiles = {
  main = {
    monitor.alsa = disabled
    monitor.alsa-midi = disabled
    monitor.alsa.reserve-device = disabled
    monitor.bluez = disabled
    monitor.bluez-midi = disabled
    monitor.bluez.seat-monitoring = disabled
    monitor.v4l2 = disabled
    monitor.libcamera = disabled
    support.reserve-device = disabled
    support.logind = disabled
  }
}
CONF
  env -i PATH="$PATH" LANG=C.UTF-8 HOME="$root/home" TMPDIR="$root" \
    PRIVATE_AUDIO_ROOT="$root" OMARCHY_PATH="${OMARCHY_PATH:-/usr/share/omarchy}" \
    XDG_RUNTIME_DIR="$root/run" XDG_CONFIG_HOME="$root/config" XDG_STATE_HOME="$root/state" \
    XDG_CACHE_HOME="$root/cache" XDG_DATA_HOME="$root/data" \
    PULSE_SERVER="unix:$root/run/pulse/native" QT_QPA_PLATFORM=offscreen \
    dbus-run-session -- "$0" --inside "$@"
  exit
fi
shift

start_audio() {
  pipewire >>"$PRIVATE_AUDIO_ROOT/pipewire.log" 2>&1 & pids=($!)
  for _ in {1..100}; do [[ -S $XDG_RUNTIME_DIR/pipewire-0 ]] && break; sleep 0.05; done
  wireplumber >>"$PRIVATE_AUDIO_ROOT/wireplumber.log" 2>&1 & pids+=($!)
  pipewire-pulse >>"$PRIVATE_AUDIO_ROOT/pulse.log" 2>&1 & pids+=($!)
  for _ in {1..100}; do timeout 1 pactl info >/dev/null 2>&1 && break; sleep 0.05; done
}
stop_audio() { kill "${pids[@]}" 2>/dev/null || true; wait "${pids[@]}" 2>/dev/null || true; }

start_audio
trap stop_audio EXIT
# The proof: the server answers on the private socket and knows no hardware.
server=$(LC_ALL=C timeout 2 pactl info | sed -n 's/^Server String: //p')
if [[ $server != *"$PRIVATE_AUDIO_ROOT/run/"* ]] || pw-dump | grep -qE '"(alsa|bluez)_(card|output|input)'; then
  echo "ABORT: not the private audio server ($server)" >&2
  exit 99
fi
export -f start_audio stop_audio
# The command restarts the audio server by sending this shell USR1.
trap 'stop_audio; rm -f "$XDG_RUNTIME_DIR"/pipewire-0*; sleep "${PRIVATE_AUDIO_DOWNTIME:-0.5}"; start_audio' USR1
export PRIVATE_AUDIO_PID=$$
"$@" & child=$!
status=0
while kill -0 "$child" 2>/dev/null; do status=0; wait "$child" || status=$?; done
exit "$status"
