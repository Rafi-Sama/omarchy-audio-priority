#!/bin/bash
# pactl, with sound card ports added from $PRIVATE_AUDIO_ROOT/ports.json: the
# private server has no sound card, so this is how the tests plug in a jack.
if [[ " $* " == *" list "* && -f $PRIVATE_AUDIO_ROOT/ports.json ]]; then
  /usr/bin/pactl "$@" | jq -c --slurpfile ports "$PRIVATE_AUDIO_ROOT/ports.json" 'map(. * ($ports[0][.name] // {}))'
  exit "${PIPESTATUS[0]}"
elif [[ ${1:-} == subscribe ]]; then
  touch "$PRIVATE_AUDIO_ROOT/events"
  exec tail -n 0 -F "$PRIVATE_AUDIO_ROOT/events"
fi
exec /usr/bin/pactl "$@"
