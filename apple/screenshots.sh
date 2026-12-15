#!/bin/bash
# App Store screenshots of the iPhone and watch apps (Phases 14-15), taken in
# Apple's simulators on GitHub's Macs. The Score screens are practice games
# with made-up players, opened straight to a moment by launch arguments (see
# Shared/LiveStore.swift); the iPhone also shows its More tab. (Not the
# Standings tab: it is the live league site, with real players' names, and
# App Store screenshots are public.)
# The simulators' screens are the exact sizes App Store Connect asks for.
#
#   bash screenshots.sh <products folder> <output folder>
#   (products folder = .../Build/Products/Debug-iphonesimulator)
set -euo pipefail
PRODUCTS="$1"
OUT="$2"
PHONE_APP="$PRODUCTS/Pickleballers.app"
WATCH_APP="$PRODUCTS/../Debug-watchsimulator/Pickleballers.app"
PHONE_ID=com.njohnsen.pickleballers
WATCH_ID=com.njohnsen.pickleballers.watchkitapp
mkdir -p "$OUT"

# name|taps ("P" point, "F" fault); js/live-score.js gives the same calls.
SCENES=(
  "1-rally|PPFPFFPPPFFPPFPFPPFFPP"          # 6-7-1, Jordan serves
  "2-game-point|PPFPFFPPPFFPPFPFPPFFPPFFPPP" # 10-6-1, game point
  "3-final|PPFPFFPPPFFPPFPFPPFFPPFFPPPP"    # Alex & Sam win 11-6
)

runtime() {
  xcrun simctl list runtimes -j | jq -r --arg p "$1" '[.runtimes[] | select(.platform == $p and .isAvailable)] | sort_by(.version | split(".") | map(tonumber)) | last | .identifier // empty'
}

# The newest device of a kind this Xcode knows (list order is oldest first).
newest() {
  xcrun simctl list devicetypes -j | jq -r --arg re "$1" '[.devicetypes[] | select(.name | test($re))] | last | .identifier // empty'
}

boot() {
  local udid
  udid=$(xcrun simctl create "Shots $2" "$1" "$3")
  xcrun simctl boot "$udid"
  xcrun simctl bootstatus "$udid" -b >/dev/null 2>&1 || sleep 30
  xcrun simctl status_bar "$udid" override --time "9:41" --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3 >/dev/null 2>&1 || true
  echo "$udid"
}

snap() {
  xcrun simctl io "$1" screenshot "$OUT/$2.png" >/dev/null
  echo "$2: $(sips -g pixelWidth -g pixelHeight "$OUT/$2.png" | awk '/pixel/ {print $2}' | paste -sd x -)"
}

done_with() {
  xcrun simctl shutdown "$1" >/dev/null 2>&1 || true
  xcrun simctl delete "$1" >/dev/null 2>&1 || true
}

# iPhone: the largest current iPhone (6.9-inch screenshots).
IOS=$(runtime iOS)
# The highest-numbered Pro Max this iOS runtime supports (6.9-inch, 1320x2868).
PHONE=$(xcrun simctl list runtimes -j | jq -r --arg id "$IOS" '.runtimes[] | select(.identifier == $id) | [.supportedDeviceTypes[] | select(.name | test("^iPhone [0-9]+ Pro Max$"))] | sort_by(.name | capture("iPhone (?<n>[0-9]+)").n | tonumber) | last | .identifier // empty')
[ -n "$PHONE" ] || PHONE=$(newest 'iPhone [0-9]+ Pro Max')
echo "iPhone simulator: $PHONE"
if [ -n "$IOS" ] && [ -n "$PHONE" ] && [ -d "$PHONE_APP" ]; then
  udid=$(boot "$PHONE" iphone "$IOS")
  xcrun simctl install "$udid" "$PHONE_APP"
  for scene in "${SCENES[@]}"; do
    xcrun simctl launch --terminate-running-process "$udid" "$PHONE_ID" -startTab score -demo YES -demoTaps "${scene#*|}" >/dev/null
    sleep 8
    snap "$udid" "iphone-${scene%%|*}"
  done
  # More: everything else in the league. Native, so no real names.
  xcrun simctl launch --terminate-running-process "$udid" "$PHONE_ID" -startTab more >/dev/null
  sleep 6
  snap "$udid" iphone-4-more
  done_with "$udid"
else
  echo "::warning::No iPhone simulator or app; skipped the iPhone screenshots"
fi

# Watch: the newest Ultra and the newest 46 mm (or 45 mm) Series.
WATCHOS=$(runtime watchOS)
for pattern in 'Apple Watch Ultra' 'Apple Watch Series [0-9]+ \(46mm\)' 'Apple Watch Series [0-9]+ \(45mm\)'; do
  type=$(newest "$pattern")
  [ -n "$type" ] && [ -n "$WATCHOS" ] && [ -d "$WATCH_APP" ] || continue
  label=$(echo "$pattern" | awk '{print tolower($3)}')
  ls "$OUT"/watch-"$label"-* >/dev/null 2>&1 && continue # one Series size is enough
  udid=$(boot "$type" "watch-$label" "$WATCHOS")
  xcrun simctl install "$udid" "$WATCH_APP"
  for scene in "${SCENES[@]}"; do
    xcrun simctl launch --terminate-running-process "$udid" "$WATCH_ID" -demo YES -demoTaps "${scene#*|}" >/dev/null
    sleep 8
    snap "$udid" "watch-$label-${scene%%|*}"
  done
  done_with "$udid"
done
ls "$OUT"/*.png >/dev/null
