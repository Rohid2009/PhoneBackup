#!/usr/bin/env bash
# Smoke test on an Android emulator: install APK, launch, tap "Sign in",
# collect screenshots, UI dumps and logcat, and fail on any app crash.
set -u
APK="$1"
OUT="$2"
PKG="tj.rohid.phonebackup"
mkdir -p "$OUT"
log() { echo "$*" | tee -a "$OUT/result.txt"; }

adb wait-for-device
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
log "Device API: $(adb shell getprop ro.build.version.sdk | tr -d '\r')"

adb install -r -g "$APK" | tee -a "$OUT/result.txt"
adb logcat -c

log "== Launch =="
adb shell am start -W -n "$PKG/.ui.MainActivity" | tee -a "$OUT/result.txt"
sleep 8
adb exec-out screencap -p > "$OUT/01_launch.png"
adb shell uiautomator dump /sdcard/ui1.xml >/dev/null && adb pull /sdcard/ui1.xml "$OUT/01_ui.xml" >/dev/null
PID1=$(adb shell pidof "$PKG" | tr -d '\r')
log "PID after launch: ${PID1:-none}"
grep -q 'id/btnSignIn' "$OUT/01_ui.xml" && log "Sign-in button visible: YES" || log "Sign-in button visible: NO"

log "== Tap sign-in =="
XY=$(python3 - "$OUT/01_ui.xml" <<'PY'
import re, sys
s = open(sys.argv[1], encoding="utf-8").read()
m = re.search(r'resource-id="tj\.rohid\.phonebackup:id/btnSignIn"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', s)
if m:
    x1, y1, x2, y2 = map(int, m.groups())
    print((x1 + x2) // 2, (y1 + y2) // 2)
PY
)
if [ -n "$XY" ]; then
  adb shell input tap $XY
  sleep 10
  adb exec-out screencap -p > "$OUT/02_after_signin_tap.png"
  adb shell uiautomator dump /sdcard/ui2.xml >/dev/null && adb pull /sdcard/ui2.xml "$OUT/02_ui.xml" >/dev/null
  FOCUS=$(adb shell dumpsys window | grep -E 'mCurrentFocus|mFocusedApp' | head -2 | tr -d '\r')
  log "Focused window after tap: $FOCUS"
fi

log "== Back to app, rotate, dark mode =="
adb shell input keyevent KEYCODE_BACK
sleep 3
adb shell am start -n "$PKG/.ui.MainActivity" >/dev/null
sleep 3
adb shell settings put system accelerometer_rotation 0
adb shell settings put system user_rotation 1
sleep 4
adb exec-out screencap -p > "$OUT/03_landscape.png"
SIZE=$(adb shell wm size | tail -1 | grep -o '[0-9]*x[0-9]*')
W=${SIZE%x*}; H=${SIZE#*x}
# wm size reports portrait size; in landscape width/height are swapped
if [ "$W" -lt "$H" ]; then T=$W; W=$H; H=$T; fi
for n in 1 2 3; do adb shell input swipe $((W/2)) $((H*85/100)) $((W/2)) $((H*20/100)) 300; sleep 1; done
sleep 2
adb exec-out screencap -p > "$OUT/03b_landscape_scrolled.png"
adb shell uiautomator dump /sdcard/ui3.xml >/dev/null && adb pull /sdcard/ui3.xml "$OUT/03_ui.xml" >/dev/null
grep -q 'id/btnSignIn' "$OUT/03_ui.xml" && log "Landscape: sign-in button reachable: YES" || log "Landscape: sign-in button reachable: NO"
adb shell settings put system user_rotation 0
adb shell cmd uimode night yes 2>/dev/null
sleep 4
adb exec-out screencap -p > "$OUT/04_dark.png"
adb shell cmd uimode night no 2>/dev/null

PID2=$(adb shell pidof "$PKG" | tr -d '\r')
log "PID at end: ${PID2:-none}"

adb logcat -d > "$OUT/logcat_full.txt"
grep -E "AndroidRuntime|FATAL|$PKG|GoogleSignIn|Auth" "$OUT/logcat_full.txt" | tail -300 > "$OUT/logcat_app.txt"

if grep -q "FATAL EXCEPTION" "$OUT/logcat_full.txt" && grep -A3 "FATAL EXCEPTION" "$OUT/logcat_full.txt" | grep -q "$PKG"; then
  log "RESULT: FAIL (app crashed)"
  grep -A40 "FATAL EXCEPTION" "$OUT/logcat_full.txt" >> "$OUT/result.txt"
  exit 1
fi
if [ -z "$PID2" ]; then
  log "RESULT: FAIL (app process not running)"
  exit 1
fi
log "RESULT: PASS (no crash)"
