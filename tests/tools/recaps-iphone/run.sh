#!/bin/bash
# Throwaway: the weekly and monthly recaps in Safari on one small and one
# large iPhone simulator, on the practice copy with its made-up players.
set -uo pipefail
IOS=$(xcrun simctl list runtimes -j | jq -r '[.runtimes[] | select(.platform=="iOS" and .isAvailable)] | sort_by(.version | split(".") | map(tonumber)) | last | .identifier')
echo "runtime $IOS"
pick() { xcrun simctl list runtimes -j | jq -r --arg id "$IOS" --arg re "$1" '.runtimes[] | select(.identifier==$id) | [.supportedDeviceTypes[] | select(.name | test($re))] | last | .identifier // empty'; }
case "$1" in small) T=$(pick '^iPhone SE'); [ -n "$T" ] || T=$(pick '^iPhone 1[0-9]e$');; large) T=$(pick 'Pro Max$');; esac
echo "$1: $T"
ID=$(xcrun simctl create "Recaps $1" "$T" "$IOS"); xcrun simctl boot "$ID"; xcrun simctl bootstatus "$ID" -b >/dev/null 2>&1; sleep 10
sudo safaridriver --enable
python3 tests/tools/recaps-iphone/serve.py & sleep 2
curl -s -o /dev/null -w 'site %{http_code}\n' http://localhost:8765/wrapped.html
safaridriver -p 4444 & sleep 3
python3 tests/tools/recaps-iphone/check.py "$ID" "$1 iPhone"
