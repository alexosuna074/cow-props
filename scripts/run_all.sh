#!/bin/bash
# Nightly refresh of NBA / NFL / Champions League stats.
# Each league runs independently; if one fails, its previous files are restored so you never end up with half-written data.
BASE="$(cd "$(dirname "$0")/.." && pwd)"
PY="${PYTHON:-$BASE/.venv/bin/python}"; [ -x "$PY" ] || PY=python3
LOG="$BASE/logs/nightly_$(date +%Y-%m-%d).log"
STATUS="$BASE/last_update.txt"
mkdir -p "$BASE/logs"
exec >>"$LOG" 2>&1
echo "===== $(date '+%F %T') start ====="

run_league() {   # name, command...
  local name="$1"; shift
  rm -rf "$BASE/.bak_$name"; cp -R "$BASE/$name" "$BASE/.bak_$name"
  local ok=1
  for step in "$@"; do
    echo "--- $name: $step"
    (cd "$BASE/scripts" && eval "$PY -W ignore $step") || { ok=0; echo "!!! $name step failed: $step"; break; }
  done
  if [ $ok -eq 1 ]; then
    echo "$name OK $(date '+%F %T')" >> "$STATUS.new"
  else
    rm -rf "$BASE/$name"; mv "$BASE/.bak_$name" "$BASE/$name"
    echo "$name FAILED (previous files restored) $(date '+%F %T')" >> "$STATUS.new"
  fi
  rm -rf "$BASE/.bak_$name"
}

: > "$STATUS.new"
run_league nba "collect.py nba" "nba_advanced.py" "shots.py"
run_league nfl "collect.py nfl" "nfl_advanced.py"
run_league ucl "collect.py ucl" "ucl_advanced.py"
(cd "$BASE/scripts" && $PY -W ignore props_build.py) >/dev/null 2>&1 || echo "props_build failed" >> "$STATUS.new"   # refresh app data with new stats
(cd "$BASE/scripts" && $PY -W ignore picks_log.py) >> "$BASE/logs/grade_$(date +%F).log" 2>&1 || echo "grading failed" >> "$STATUS.new"   # grade last night's picks
if [ "$(date +%d)" = "01" ]; then (cd "$BASE/scripts" && $PY -W ignore calibrate.py) >> "$BASE/logs/calibrate.log" 2>&1 || echo "calibration failed" >> "$STATUS.new"; fi   # monthly refit
mv "$STATUS.new" "$STATUS"
find "$BASE/logs" -name 'nightly_*.log' -mtime +30 -delete
echo "===== $(date '+%F %T') done ====="
${PYTHON:-python3} "$(dirname "$0")/images.py" >> "$(dirname "$0")/../logs/images.log" 2>&1
