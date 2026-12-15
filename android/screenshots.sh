#!/bin/bash
# Google Play screenshots of the Android app (Phase 16), taken in the
# emulator on GitHub's Linux runners. The Score screens are practice games
# with made-up players, opened straight to a moment by intent extras (see
# MainActivity); the last one is the More tab. (Not Standings: it is the
# live league site, with real players' names, and store screenshots are public.)
#
#   bash screenshots.sh <app-debug.apk> <output folder>
set -euo pipefail
APK="$1"
OUT="$2"
APP=com.njohnsen.pickleballers
mkdir -p "$OUT"

adb install -r "$APK"
adb shell pm grant "$APP" android.permission.POST_NOTIFICATIONS || true
# A tidy status bar (9:41, full battery).
adb shell settings put global sysui_demo_allowed 1
adb shell am broadcast -a com.android.systemui.demo -e command enter >/dev/null
adb shell am broadcast -a com.android.systemui.demo -e command clock -e hhmm 0941 >/dev/null
adb shell am broadcast -a com.android.systemui.demo -e command battery -e level 100 -e plugged false >/dev/null
adb shell am broadcast -a com.android.systemui.demo -e command network -e wifi show -e level 4 >/dev/null
adb shell am broadcast -a com.android.systemui.demo -e command notifications -e visible false >/dev/null

# name|taps ("P" point, "F" fault); js/live-score.js gives the same calls.
for scene in "1-rally|PPFPFFPPPFFPPFPFPPFFPP" "2-game-point|PPFPFFPPPFFPPFPFPPFFPPFFPPP" "3-final|PPFPFFPPPFFPPFPFPPFFPPFFPPPP"; do
  adb shell am start -S -W -n "$APP/.MainActivity" --ez demo true --es demoTaps "${scene#*|}" --es startTab score >/dev/null
  sleep 6
  adb exec-out screencap -p > "$OUT/android-${scene%%|*}.png"
done
adb shell am start -S -W -n "$APP/.MainActivity" --es startTab more >/dev/null
sleep 6
adb exec-out screencap -p > "$OUT/android-4-more.png"
ls -l "$OUT"
