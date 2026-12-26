#!/usr/bin/env python3
"""Sync the Muse Space NBA board snapshot into the website.

Single source of truth: the Muse artifact's refreshBoard/getboard actions.
Usage (agent refresh path, every Muse refresh + website dispatch):
  1. artifact.invoke_action cow-props refreshboard, then getboard
  2. python3 scripts/sync_muse_board.py <getboard-output.json>
  3. push muse-board.js + version.json via the PAT helper
The website (muse-sync.js) replaces its pipeline NBA board with this
snapshot when the slate matches, so picks/Cow's Play/cards match Muse.
A stale slate is ignored by the site, never relabeled fresh.
"""
import json, sys, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent

def find_board(o):
    if isinstance(o, dict):
        if isinstance(o.get("board"), str):
            return o
        for v in o.values():
            r = find_board(v)
            if r:
                return r
    if isinstance(o, list):
        for v in o:
            r = find_board(v)
            if r:
                return r
    return None

def main():
    src = pathlib.Path(sys.argv[1])
    o = find_board(json.loads(src.read_text()))
    if not o:
        sys.exit("no board found in input")
    b = json.loads(o["board"])
    # Honest-freshness guard (Dec 18, 2026): if refreshboard failed and
    # getboard returned an old stored board, syncing it would push a stale
    # snapshot and bump version.json, masking the staleness. Refuse boards
    # older than 60 minutes so the failure surfaces instead. Override only
    # deliberately: COW_ALLOW_STALE_SYNC=1.
    import os
    from datetime import datetime, timezone
    gen = datetime.fromisoformat(b["generatedAt"].replace("Z", "+00:00"))
    age_min = (datetime.now(timezone.utc) - gen).total_seconds() / 60
    if age_min > 60 and os.environ.get("COW_ALLOW_STALE_SYNC") != "1":
        sys.exit(f"refusing to sync stale Muse board: generatedAt "
                 f"{b['generatedAt']} is {age_min:.0f} min old; refresh the "
                 f"Muse board first (or COW_ALLOW_STALE_SYNC=1 to force)")
    # Race guard (Dec 26, 2026 run 398): pushing muse-board.js +
    # version.json while a GitHub workflow run is mid-flight makes the
    # workflow's own data commit push get rejected (fetch first), losing
    # that refresh and failing the run. Wait for any in-progress run to
    # land first; fail open if the public API is unreachable.
    import time, urllib.request
    for _ in range(24):
        try:
            req = urllib.request.Request(
                "https://api.github.com/repos/alexosuna074/cow-props"
                "/actions/workflows/update.yml/runs?per_page=1",
                headers={"Accept": "application/vnd.github+json",
                         "User-Agent": "cow-props-sync"})
            with urllib.request.urlopen(req, timeout=10) as r:
                runs = json.loads(r.read()).get("workflow_runs") or []
            if not runs or runs[0].get("status") == "completed":
                break
            print(f"waiting on workflow run {runs[0].get('run_number')} "
                  f"({runs[0].get('status')}) before sync push")
            time.sleep(10)
        except Exception as e:
            print(f"workflow status check failed ({e}); syncing anyway")
            break
    snap = {k: b[k] for k in ("scope", "games", "props", "injuries",
            "pos_grid", "slateDate", "generatedAt") if k in b}
    out = ("/* Muse Space board snapshot — single source of truth, synced by "
           "scripts/sync_muse_board.py. Do not hand-edit. */\n"
           "window.MUSE_BOARD = " + json.dumps(snap, separators=(",", ":")) + ";\n")
    (ROOT / "muse-board.js").write_text(out)
    # version.json = honest board as-of in ET
    from datetime import datetime
    from zoneinfo import ZoneInfo
    et = datetime.fromisoformat(snap["generatedAt"].replace("Z", "+00:00")) \
        .astimezone(ZoneInfo("America/New_York"))
    (ROOT / "version.json").write_text(
        json.dumps({"generated": et.strftime("%Y-%m-%dT%H:%M-05:00")}))
    print(snap["generatedAt"], snap["slateDate"], len(snap["props"]), "props")

if __name__ == "__main__":
    main()
