#!/bin/bash
# Sets up Omarchy theme <name> under a pretend home folder, for the pictures.
set -euo pipefail
export OMARCHY_PATH=${OMARCHY_PATH:-/usr/share/omarchy} HOME=$2
state=$HOME/.local/state/omarchy/current
mkdir -p "$state"
cp -r "$OMARCHY_PATH/themes/$1" "$state/next-theme"
omarchy-theme-set-templates
mv "$state/next-theme" "$state/theme"
