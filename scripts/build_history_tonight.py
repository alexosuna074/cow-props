"""Regenerate history-tonight.js (window.COW_HISTORY) for tonight's props.

Dec 16, 2026 bug: file was a Dec 15 snapshot, so Dec 17 props (e.g. Jamal
Murray vs ATL) showed "No games in this view" despite the 5-year dataset.
Reads prop keys from muse-board.js + data.js, builds h2h/similar from
nba/history/player_games_*.csv via props_ctx, writes history-tonight.js.
Run after each board build; muse-sync.js merges it into Muse-board props.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from props_ctx import h2h_history, similar_teams_history  # noqa: E402


def props_from(path):
    try:
        s = path.read_text()
        d = json.loads(re.search(r"=\s*(\{.*\});?\s*$", s, re.S).group(1))
    except Exception:
        return []
    if "lg" in d:
        return (d["lg"].get("nba") or {}).get("props") or []
    return d.get("props") or []


def _compact(o):
    """Trim load size (~5.4MB -> ~4.4MB) without dropping displayed data:
    drop unused duplicates (h2h.last/dates, history_seasons), shorten the
    repeated method string, and write whole floats as ints."""
    if isinstance(o, dict):
        return {k: _compact(v) for k, v in o.items()
                if k not in ("last", "dates", "history_seasons")}
    if isinstance(o, list):
        return [_compact(x) for x in o]
    if isinstance(o, float) and o == int(o):
        return int(o)
    return o


def main():
    keys = {}
    import datetime as _dt2
    _cut = _dt2.datetime.now(_dt2.timezone.utc) - _dt2.timedelta(hours=12)
    for f in ("muse-board.js", "data.js"):  # union: Muse snapshot + pipeline board
        for p in props_from(ROOT / f):
            if not (p.get("pid") and p.get("stat") and p.get("opp")):
                continue
            try:  # upcoming slate only: stale board keys must not bloat/poison tonight
                _st = _dt2.datetime.fromisoformat(str(p.get("start")).replace("Z", "+00:00"))
                if _st < _cut:
                    continue
            except Exception:
                pass
            keys[(str(p["pid"]), p["stat"], p["opp"])] = p
    out = {}
    for (pid, stat, opp), p in sorted(keys.items()):
        try:
            pid_i = int(pid)
        except ValueError:
            continue
        season_avg = (p.get("avg") or {}).get("season") or p.get("proj")
        h2h = h2h_history(pid_i, opp, stat)
        sim = similar_teams_history(pid_i, opp, stat, season_avg)
        if h2h.get("games") or (sim.get("defense") or {}).get("games"):
            out[f"{pid}|{stat}|{opp}"] = {"h2h": h2h, "similar": sim}
    out = _compact(out)
    for _v in out.values():
        if isinstance(_v.get("similar"), dict):
            _v["similar"]["method"] = ("defense: nearest def rating; style: nearest "
                                        "pace/3pt-rate/blk/drb-share (current season)")
    import datetime as _dt
    _meta = {"generated": _dt.datetime.now(_dt.timezone.utc).isoformat(timespec="seconds"),
             "keys": len(keys), "histories": len(out)}
    (ROOT / "history-tonight.js").write_text(
        "window.COW_HISTORY=" + json.dumps(out, separators=(",", ":")) + ";\n"
        "window.COW_HISTORY_META=" + json.dumps(_meta) + ";\n")
    print(f"history-tonight.js: {len(out)} prop histories for {len(keys)} keys")


if __name__ == "__main__":
    main()
