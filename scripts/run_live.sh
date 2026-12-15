#!/bin/bash
# Live refresh: launchd fires every 5 minutes. A run happens every 5 minutes while a game tips within 2 hours (or started under 4 hours ago), otherwise at most every 25 minutes.
# Original note: every 30 minutes between 10:00 and 23:30 local, refetch lines, injuries (fetched inside the build) and rebuild the app data.
# Skips overnight (the 5 AM nightly job covers stats) and never overlaps itself.
BASE="$(cd "$(dirname "$0")/.." && pwd)"
H=$((10#$(date +%H)))
[ "$H" -lt 10 ] && exit 0
STAMP="$BASE/logs/live.last"; mkdir -p "$BASE/logs"
NEAR=$("${PYTHON:-python3}" -W ignore - "$BASE" <<'PY'
import sys, glob, pandas as pd
now = pd.Timestamp.now(tz="UTC"); near = False
for f in glob.glob(sys.argv[1] + "/odds/*/game_lines_current.csv"):
    try:
        d = pd.to_datetime(pd.read_csv(f, usecols=["start_time_utc"]).start_time_utc.drop_duplicates(), utc=True, errors="coerce") - now
        near = near or bool(((d < pd.Timedelta(hours=2)) & (d > pd.Timedelta(hours=-4))).any())
    except Exception:
        pass
print("1" if near else "0")
PY
)
if [ "$NEAR" != "1" ] && [ -f "$STAMP" ] && [ $(( $(date +%s) - $(stat -c %Y 2>/dev/null || stat -f %m "$STAMP") )) -lt 1500 ]; then exit 0; fi
touch "$STAMP"
LOCK="$BASE/logs/live.lock"; mkdir -p "$BASE/logs"
if [ -f "$LOCK" ] && [ $(( $(date +%s) - $(stat -c %Y 2>/dev/null || stat -f %m "$LOCK") )) -lt 600 ]; then exit 0; fi
touch "$LOCK"; trap 'rm -f "$LOCK"' EXIT
bash "$BASE/scripts/run_odds.sh"
