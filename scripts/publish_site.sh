#!/bin/bash
# Publishes this folder (web files only) to a static host (GitHub Pages) so the public site shows fresh data. Does NOTHING until you create site_remote.txt (one line: the git remote URL).
# Safe by design: at most one push per 15 minutes (Pages limits builds), only when files changed, and the site repo keeps ONE commit (force-pushed), so history never bloats.
BASE="$(cd "$(dirname "$0")/.." && pwd)"
CFG="$BASE/site_remote.txt"; [ -f "$CFG" ] || exit 0
REMOTE="$(head -1 "$CFG")"; [ -n "$REMOTE" ] || exit 0
STAMP="$BASE/logs/site.last"; mkdir -p "$BASE/logs"
if [ -f "$STAMP" ] && [ $(( $(date +%s) - $(stat -c %Y 2>/dev/null || stat -f %m "$STAMP") )) -lt 900 ]; then exit 0; fi
D="$BASE/site_deploy"; mkdir -p "$D"; cd "$D" || exit 1
[ -d .git ] || { git init -q -b main && git remote add origin "$REMOTE"; }
git remote set-url origin "$REMOTE"
rsync -a --delete --exclude='.git' --exclude='*.log' --exclude='.DS_Store' --exclude='ale-lab-handoff' --exclude='samples' --exclude='scripts' --exclude='launchd' --exclude='site_deploy' --exclude='logs' --exclude='site_remote.txt' --exclude='test-*.js' --exclude='README-COW.md' --exclude='README.md' --exclude='.github' --exclude='test-*.js' --exclude='requirements.txt' "$BASE/" "$D/"
touch .nojekyll
git add -A
PUSHED="$BASE/logs/site.pushed"; [ -t 0 ] || export GIT_TERMINAL_PROMPT=0    # scheduled runs never wait for a password
if git rev-parse -q --verify HEAD >/dev/null && git diff --cached --quiet && [ "$(cat "$PUSHED" 2>/dev/null)" = "$(git rev-parse HEAD)" ]; then touch "$STAMP"; exit 0; fi
G="git -c user.name=Cow-Props -c user.email=cowprops@localhost"
if ! git diff --cached --quiet || ! git rev-parse -q --verify HEAD >/dev/null; then
  if git rev-parse -q --verify HEAD >/dev/null; then $G commit -q --amend -m "site update $(date '+%F %T')"; else $G commit -q -m "site update $(date '+%F %T')"; fi
fi
if git push -q -f origin HEAD:main; then echo "site published $(date '+%F %T')"; git rev-parse HEAD > "$PUSHED"; touch "$STAMP"; else echo "site push FAILED $(date '+%F %T')"; fi
