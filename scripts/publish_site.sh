#!/bin/bash
# Publishes this folder (web files only) to a static host (GitHub Pages) so the public site shows fresh data. Does NOTHING until you create site_remote.txt (one line: the git remote URL).
# Safe by design: at most one push per 15 minutes (Pages limits builds), only when files changed, and the site repo keeps ONE commit (force-pushed), so history never bloats.
# SECURITY (P0 Dec 18, 2026): server/ (incl. server/.admin_key), *.admin_key,
# .env* and pipeline working data (nba/ nfl/ ucl/ odds/ picks/) are excluded
# from the rsync, and the staged tree is scanned before commit: if any
# *.admin_key or .env* file is present in the deploy tree (e.g. left by an
# older publish), abort WITHOUT committing or pushing. The local
# server/.admin_key itself is expected and stays local; what must never
# happen is it reaching the public site repo.
BASE="$(cd "$(dirname "$0")/.." && pwd)"
CFG="$BASE/site_remote.txt"; [ -f "$CFG" ] || exit 0
REMOTE="$(head -1 "$CFG")"; [ -n "$REMOTE" ] || exit 0
STAMP="$BASE/logs/site.last"; mkdir -p "$BASE/logs"
if [ -f "$STAMP" ] && [ $(( $(date +%s) - $(stat -c %Y 2>/dev/null || stat -f %m "$STAMP") )) -lt 900 ]; then exit 0; fi
D="$BASE/site_deploy"; mkdir -p "$D"; cd "$D" || exit 1
[ -d .git ] || { git init -q -b main && git remote add origin "$REMOTE"; }
git remote set-url origin "$REMOTE"
rsync -a --delete --exclude='.git' --exclude='*.log' --exclude='.DS_Store' --exclude='ale-lab-handoff' --exclude='samples' --exclude='scripts' --exclude='launchd' --exclude='site_deploy' --exclude='logs' --exclude='site_remote.txt' --exclude='test-*.js' --exclude='README-COW.md' --exclude='README.md' --exclude='.github' --exclude='requirements.txt' --exclude='server' --exclude='*.admin_key' --exclude='.env*' --exclude='nba' --exclude='nfl' --exclude='ucl' --exclude='odds' --exclude='picks' --exclude='.venv' --exclude='__pycache__' --exclude='*.pyc' --exclude='.bak_*' --exclude='last_update.txt' --exclude='last_odds_update.txt' "$BASE/" "$D/"
touch .nojekyll
# Abort guard: no secret may be staged, tracked, or left in the deploy tree.
LEAK="$(find "$D" -path "$D/.git" -prune -o \( -name '*.admin_key' -o -name '.env*' \) -print 2>/dev/null)"
if [ -n "$LEAK" ] || git ls-files | grep -qE '(^|/)[^/]*\.admin_key$|(^|/)\.env'; then
  echo "site publish ABORTED: secret file present in deploy tree (not committed, not pushed):" >&2
  [ -n "$LEAK" ] && echo "$LEAK" >&2
  git ls-files | grep -E '(^|/)[^/]*\.admin_key$|(^|/)\.env' >&2 || true
  exit 1
fi
git add -A
# Re-check the index itself (defense in depth against a tracked leftover).
if git diff --cached --name-only | grep -qE '(^|/)[^/]*\.admin_key$|(^|/)\.env|(^|/)(server|nba|nfl|ucl|odds|picks)/'; then
  echo "site publish ABORTED: secret/working-data path staged (not committed, not pushed)" >&2
  git diff --cached --name-only | grep -E '(^|/)[^/]*\.admin_key$|(^|/)\.env|(^|/)(server|nba|nfl|ucl|odds|picks)/' >&2 || true
  exit 1
fi
PUSHED="$BASE/logs/site.pushed"; [ -t 0 ] || export GIT_TERMINAL_PROMPT=0    # scheduled runs never wait for a password
if git rev-parse -q --verify HEAD >/dev/null && git diff --cached --quiet && [ "$(cat "$PUSHED" 2>/dev/null)" = "$(git rev-parse HEAD)" ]; then touch "$STAMP"; exit 0; fi
G="git -c user.name=Cow-Props -c user.email=cowprops@localhost"
if ! git diff --cached --quiet || ! git rev-parse -q --verify HEAD >/dev/null; then
  if git rev-parse -q --verify HEAD >/dev/null; then $G commit -q --amend -m "site update $(date '+%F %T')"; else $G commit -q -m "site update $(date '+%F %T')"; fi
fi
if git push -q -f origin HEAD:main; then echo "site published $(date '+%F %T')"; git rev-parse HEAD > "$PUSHED"; touch "$STAMP"; else echo "site push FAILED $(date '+%F %T')"; fi
