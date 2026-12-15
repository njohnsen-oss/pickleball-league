#!/bin/bash
# App Store screenshots of the watch app (Phase 14), taken in Apple's watch
# simulators on GitHub's Macs. Every scene is a practice game with made-up
# players, opened straight to a moment by launch arguments (see LiveStore).
# The simulators' screens are the exact sizes App Store Connect asks for.
#
#   bash screenshots.sh <path to Pickleballers.app> <output folder>
set -euo pipefail
APP="$1"
OUT="$2"
BUNDLE=com.njohnsen.pickleballers.watchapp
mkdir -p "$OUT"

# name|taps ("P" point, "F" fault); js/live-score.js gives the same calls.
SCENES=(
  "1-rally|PPFPFFPPPFFPPFPFPPFFPP"          # 6-7-1, Jordan serves
  "2-game-point|PPFPFFPPPFFPPFPFPPFFPPFFPPP" # 10-6-1, game point
  "3-final|PPFPFFPPPFFPPFPFPPFFPPFFPPPP"    # Alex & Sam win 11-6
)

RUNTIME=$(xcrun simctl list runtimes -j | jq -r '[.runtimes[] | select(.platform == "watchOS" and .isAvailable)] | sort_by(.version | split(".") | map(tonumber)) | last | .identifier // empty')
if [ -z "$RUNTIME" ]; then echo "::error::No watchOS simulator runtime on this Mac"; exit 1; fi
echo "watchOS runtime: $RUNTIME"

# The newest watch of each kind this Xcode knows (list order is oldest first).
newest() {
  xcrun simctl list devicetypes -j | jq -r --arg re "$1" '[.devicetypes[] | select(.name | test($re))] | last | .identifier // empty'
}

shoot() {
  local type_id="$1" label="$2" udid scene name taps
  udid=$(xcrun simctl create "Shots $label" "$type_id" "$RUNTIME")
  xcrun simctl boot "$udid"
  xcrun simctl bootstatus "$udid" -b >/dev/null 2>&1 || sleep 30
  xcrun simctl status_bar "$udid" override --time "9:41" >/dev/null 2>&1 || true
  xcrun simctl install "$udid" "$APP"
  for scene in "${SCENES[@]}"; do
    name="${scene%%|*}"
    taps="${scene#*|}"
    xcrun simctl launch --terminate-running-process "$udid" "$BUNDLE" -demo YES -demoTaps "$taps" >/dev/null
    sleep 8
    xcrun simctl io "$udid" screenshot "$OUT/$label-$name.png" >/dev/null
    echo "$label-$name: $(sips -g pixelWidth -g pixelHeight "$OUT/$label-$name.png" | awk '/pixel/ {print $2}' | paste -sd x -)"
  done
  xcrun simctl shutdown "$udid" >/dev/null 2>&1 || true
  xcrun simctl delete "$udid" >/dev/null 2>&1 || true
}

ULTRA=$(newest 'Apple Watch Ultra')
SERIES=$(newest 'Apple Watch Series [0-9]+ \(46mm\)')
[ -n "$SERIES" ] || SERIES=$(newest 'Apple Watch Series [0-9]+ \(45mm\)')
[ -n "$ULTRA" ] && shoot "$ULTRA" ultra
[ -n "$SERIES" ] && shoot "$SERIES" series
ls "$OUT"/*.png >/dev/null
