#!/bin/bash
# pactl, with sound card ports added from $PRIVATE_AUDIO_ROOT/ports.json: the
# private server has no sound card, so this is how the tests plug in a jack.
if [[ " $* " == *" list "* && -f $PRIVATE_AUDIO_ROOT/list-mode ]]; then
  mode=$(<"$PRIVATE_AUDIO_ROOT/list-mode")
  case "$mode" in
    huge)
      head -c 52428800 /dev/zero | tr '\0' 'x'
      exit 0
      ;;
    over1)
      printf '[]'
      head -c 1048575 /dev/zero | tr '\0' ' '
      exit 0
      ;;
    exact)
      body=$(/usr/bin/pactl "$@") || exit $?
      pad=$((1048576 - ${#body}))
      printf '%s' "$body"
      if (( pad > 0 )); then head -c "$pad" /dev/zero | tr '\0' ' '; fi
      exit 0
      ;;
    utf8-over)
      # Multi-byte UTF-8: 1048574 ASCII spaces + 1x 2-byte char 'é' + '[]' = 1048578 bytes (> 1 MiB, < 1 MiB chars).
      printf '[]'
      head -c 1048572 /dev/zero | tr '\0' ' '
      printf '\303\251\303\251'
      exit 0
      ;;
    hang)
      exec sleep 5
      ;;
  esac
elif [[ ${1:-} == list && ${2:-} == modules && ${3:-} == short && -f $PRIVATE_AUDIO_ROOT/fail-list-modules ]]; then
  left=$(<"$PRIVATE_AUDIO_ROOT/fail-list-modules")
  if (( left > 0 )); then
    echo $((left - 1)) >"$PRIVATE_AUDIO_ROOT/fail-list-modules"
    echo "simulated transient list modules failure ($left left)" >&2
    exit 1
  fi
  rm -f "$PRIVATE_AUDIO_ROOT/fail-list-modules"
  exec /usr/bin/pactl "$@"
elif [[ ${1:-} == load-module && ${2:-} == module-combine-sink && -f $PRIVATE_AUDIO_ROOT/fail-load-after-create ]]; then
  rm -f "$PRIVATE_AUDIO_ROOT/fail-load-after-create"
  /usr/bin/pactl "$@" >"$PRIVATE_AUDIO_ROOT/delayed-load-id" 2>/dev/null
  touch "$PRIVATE_AUDIO_ROOT/load-finished"
  echo "simulated load failure after server created module" >&2
  exit 1
elif [[ ${1:-} == load-module && ${2:-} == module-combine-sink && -f $PRIVATE_AUDIO_ROOT/delay-load ]]; then
  delay=$(<"$PRIVATE_AUDIO_ROOT/delay-load")
  rm -f "$PRIVATE_AUDIO_ROOT/delay-load"
  touch "$PRIVATE_AUDIO_ROOT/load-started"
  setsid bash -c '
    sleep "$1"
    shift
    root="$1"
    shift
    /usr/bin/pactl "$@" >"$root/delayed-load-id" 2>/dev/null
    touch "$root/load-finished"
  ' _ "$delay" "$PRIVATE_AUDIO_ROOT" "$@" </dev/null >/dev/null 2>&1 &
  exec sleep 5
elif [[ ${1:-} == unload-module && -f $PRIVATE_AUDIO_ROOT/fail-unload ]]; then
  echo "simulated unload failure" >&2
  exit 1
elif [[ " $* " == *" list "* && -f $PRIVATE_AUDIO_ROOT/ports.json ]]; then
  /usr/bin/pactl "$@" | jq -c --slurpfile ports "$PRIVATE_AUDIO_ROOT/ports.json" 'map(. * ($ports[0][.name] // {}))'
  exit "${PIPESTATUS[0]}"
elif [[ ${1:-} == subscribe ]]; then
  touch "$PRIVATE_AUDIO_ROOT/events"
  exec tail -n 0 -F "$PRIVATE_AUDIO_ROOT/events"
fi
exec /usr/bin/pactl "$@"
