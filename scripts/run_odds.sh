#!/bin/bash
# Refresh betting lines (NBA + NFL). Failures keep the previous files (odds.py only writes after a successful fetch).
BASE="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$BASE/logs"
LOG="$BASE/logs/odds_$(date +%Y-%m-%d).log"
{ echo "===== $(date '+%F %T') odds start"; (cd "$BASE/scripts" && "${PYTHON:-python3}" -W ignore odds.py) && echo "odds OK $(date '+%F %T')" > "$BASE/last_odds_update.txt" || echo "odds FAILED $(date '+%F %T')" > "$BASE/last_odds_update.txt"; echo "===== done"; } >>"$LOG" 2>&1
# rebuild app data (props + picks) from fresh lines
{ echo "== props build $(date '+%F %T')"; (cd "$BASE/scripts" && "${PYTHON:-python3}" -W ignore props_build.py) && echo "props build OK"; } >>"$LOG" 2>&1
# closing-line capture: once a game has tipped, store the last pre-tip snapshot's line/price for every logged leg (CLV). Safe to repeat: only legs without a close are touched.
{ echo "== clv capture $(date '+%F %T')"; (cd "$BASE/scripts" && "${PYTHON:-python3}" -W ignore picks_log.py); } >>"$LOG" 2>&1
{ echo "== site publish $(date '+%F %T')"; bash "$BASE/scripts/publish_site.sh"; } >>"$LOG" 2>&1
find "$BASE/logs" -name 'odds_*.log' -mtime +30 -delete
${PYTHON:-python3} "$(dirname "$0")/images.py" >> "$(dirname "$0")/../logs/images.log" 2>&1
