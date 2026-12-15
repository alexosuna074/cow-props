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
