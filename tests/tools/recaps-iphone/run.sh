#!/bin/bash
# Throwaway: the weekly and monthly recaps in Safari on one small and one
# large iPhone simulator, on the practice copy with its made-up players.
set -uo pipefail
IOS=$(xcrun simctl list runtimes -j | jq -r '[.runtimes[] | select(.platform=="iOS" and .isAvailable)] | sort_by(.version | split(".") | map(tonumber)) | last | .identifier')
echo "runtime $IOS"
pick() { xcrun simctl list runtimes -j | jq -r --arg id "$IOS" --arg n "$1" '.runtimes[] | select(.identifier==$id) | [.supportedDeviceTypes[] | select(.name == $n)] | last | .identifier // empty'; }
case "$1" in small) T=$(pick 'iPhone SE (3rd generation)');; large) T=$(pick 'iPhone 17 Pro Max');; esac
echo "$1: $T"
sudo safaridriver --enable
python3 tests/tools/recaps-iphone/serve.py &
ID=$(xcrun simctl create "Recaps $1" "$T" "$IOS"); xcrun simctl boot "$ID"; xcrun simctl bootstatus "$ID" -b >/dev/null 2>&1
for i in $(seq 1 30); do [ "$(curl -s -m 5 -o /dev/null -w '%{http_code}' http://localhost:8765/wrapped.html)" = 200 ] && break; sleep 2; done; echo "site up after $i tries"
# Safari's first start is slow: open it once before the driver asks for it.
xcrun simctl openurl "$ID" "http://localhost:8765/icons/apple-touch-icon.png"; sleep 15
safaridriver -p 4444 &
for i in $(seq 1 60); do curl -s -m 5 http://localhost:4444/status >/dev/null 2>&1 && break; sleep 2; done; echo "driver up after $i tries"
python3 tests/tools/recaps-iphone/check.py "$ID" "$1 iPhone"
