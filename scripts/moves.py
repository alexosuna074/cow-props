"""Line movement from the saved odds snapshots, and late-news (injury status changes) between app builds."""
import glob, json, time
from pathlib import Path
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
FAKE = {"Consensus", "Open"}


def line_moves(lg):
    """(player, market) -> {open_line, open_over, open_under, first} from the earliest snapshot still on disk (≤3 days)."""
    files = sorted(glob.glob(str(ROOT / "odds" / lg / "history" / "*_props.csv.gz")))
    files = [f for f in files if time.time() - Path(f).stat().st_mtime < 3 * 86400]
    if len(files) < 2:
        return {}
    d = pd.read_csv(files[0])
    d = d[~d.book.isin(FAKE) & ~d.is_alt.fillna(False) & ~d.is_live.fillna(False) & d.side.isin(["over", "under"])]
    out = {}
    for (pl, mk), g in d.groupby(["player", "market"]):
        line = float(g.line.mode().iloc[0])
        at = g[g.line == line]
        o, u = at[at.side == "over"].odds, at[at.side == "under"].odds
        out[(pl, mk)] = {"line": line, "over": int(o.max()) if len(o) else None, "under": int(u.max()) if len(u) else None,
                         "t": str(g.snapshot_utc.iloc[0])}
    return out


STEAM_PTS = 1.5            # a move of this size or more is steam
STEAM_WINDOW_MIN = 30      # two moves the same way within this many minutes is steam


def _snap_lines(f):
    """(snapshot time, {(player, market): main line}) for one saved snapshot: the most common line among real books, no alternates, no live rows."""
    d = pd.read_csv(f, usecols=lambda c: c in {"snapshot_utc", "player", "market", "line", "side", "book", "is_alt", "is_live"}, low_memory=False)
    d = d[~d.book.isin(FAKE) & ~d.is_alt.fillna(False).astype(bool) & ~d.is_live.fillna(False).astype(bool) & d.side.isin(["over", "under"]) & d.player.notna()]
    if d.empty:
        return None
    return str(d.snapshot_utc.iloc[0]), {k: float(g.line.mode().iloc[0]) for k, g in d.groupby(["player", "market"])}


def move_series(lg, max_files=240):
    """(player, market) -> movement summary from the saved odds snapshots (the same 5-minute polling that feeds the app): first line, current line, move size,
    time of the last move, number of moves and whether it is steam (1.5+ points, or two moves the same way within 30 minutes). Parsed snapshots are cached
    so each refresh only reads the new file. Only legs whose line actually changed are returned."""
    import pickle
    files = sorted(glob.glob(str(ROOT / "odds" / lg / "history" / "*_props.csv.gz")))[-max_files:]
    if len(files) < 2:
        return {}
    cache_f = ROOT / "odds" / lg / "line_series.pkl"
    try:
        cache = pickle.loads(cache_f.read_bytes())
    except Exception:
        cache = {}
    snaps = []
    for f in files:
        if f not in cache:
            try:
                cache[f] = _snap_lines(f)
            except Exception:
                cache[f] = None
        if cache[f]:
            snaps.append(cache[f])
    cache = {f: v for f, v in cache.items() if f in set(files)}
    try:
        cache_f.write_bytes(pickle.dumps(cache))
    except Exception:
        pass
    snaps.sort(key=lambda x: x[0])
    keys = set().union(*[set(m) for _, m in snaps]) if snaps else set()
    out = {}
    for k in keys:
        seq = [(t, m[k]) for t, m in snaps if k in m]
        if len(seq) < 2:
            continue
        ch = [(t2, l2 - l1) for (t1, l1), (t2, l2) in zip(seq, seq[1:]) if l2 != l1]
        if not ch:
            continue
        size = seq[-1][1] - seq[0][1]
        ts = [pd.Timestamp(t, tz="UTC") if pd.Timestamp(t).tzinfo is None else pd.Timestamp(t) for t, _ in ch]
        fast = any((ts[i + 1] - ts[i]).total_seconds() <= STEAM_WINDOW_MIN * 60 and (ch[i][1] > 0) == (ch[i + 1][1] > 0) for i in range(len(ch) - 1))
        why = [w for w, c in ((f"moved {abs(size):g} points", abs(size) >= STEAM_PTS), (f"two moves the same way within {STEAM_WINDOW_MIN} minutes", fast)) if c]
        out[k] = {"first": seq[0][1], "now": seq[-1][1], "size": round(size, 2), "n": len(ch), "last_t": ch[-1][0], "t_first": seq[0][0], "steam": bool(why), "why": "; ".join(why)}
    return out


def late_news(lg, inj):
    """Compare injury statuses to the previous build; keep a rolling 36h list of changes."""
    f = (ROOT if (ROOT / "index.html").exists() else ROOT / "app") / f"news_{lg}.json"
    prev = json.loads(f.read_text()) if f.exists() else {"state": {}, "items": []}
    now = time.time()
    state = {f"{t}|{e['name']}": e["status"] for t, v in inj.items() for e in v}
    items = [i for i in prev["items"] if now - i["ts"] < 36 * 3600]
    if prev["state"]:
        for k, st in state.items():
            old = prev["state"].get(k, "Healthy")
            if old != st:
                t, n = k.split("|", 1)
                items.append({"team": t, "name": n, "from": old, "to": st, "ts": now})
        for k, old in prev["state"].items():
            if k not in state:
                t, n = k.split("|", 1)
                items.append({"team": t, "name": n, "from": old, "to": "Healthy", "ts": now})
    f.write_text(json.dumps({"state": state, "items": items}))
    return items
