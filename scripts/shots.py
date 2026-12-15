"""NBA shot locations (ESPN play-by-play coordinates), regular season. Incremental: only fetches games not yet saved."""
import sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import pandas as pd, requests

BASE = Path(__file__).resolve().parent.parent / "nba"
OUT = BASE / "shots.csv"
URL = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event={}"


def fetch(gid):
    for _ in range(3):
        try:
            r = requests.get(URL.format(gid), timeout=30)
            if r.status_code != 200:
                time.sleep(1); continue
            rows = []
            for p in r.json().get("plays", []):
                c = p.get("coordinate")
                if not p.get("shootingPlay") or not c or not p.get("participants") or "Free Throw" in p.get("type", {}).get("text", ""):
                    continue
                if p.get("pointsAttempted") not in (2, 3):
                    continue
                rows.append({"game_id": gid, "pid": p["participants"][0]["athlete"]["id"], "team_id": p.get("team", {}).get("id"), "x": c["x"], "y": c["y"],
                             "made": int(bool(p.get("scoringPlay"))), "pts_att": p["pointsAttempted"], "text": p.get("text", ""), "period": p["period"]["number"]})
            return rows
        except Exception:
            time.sleep(1)
    return None


def main():
    g = pd.read_csv(BASE / "team_games.csv")
    g = g[g.season_type == 2]
    ids = sorted(set(int(x) for x in g.game_id))
    old = pd.read_csv(OUT) if OUT.exists() else pd.DataFrame()
    have = set(old.game_id.astype(int)) if len(old) else set()
    todo = [i for i in ids if i not in have]
    print(f"{len(todo)} games to fetch ({len(have)} saved)")
    new, fail = [], 0
    with ThreadPoolExecutor(4) as ex:
        for gid, res in zip(todo, ex.map(fetch, todo)):
            if res is None:
                fail += 1
            else:
                new += res
    df = pd.concat([old, pd.DataFrame(new)], ignore_index=True) if new else old
    if len(df):
        df.to_csv(OUT, index=False)
    print(f"saved {len(df)} shots, {fail} failed games")
    if fail and not len(df):
        sys.exit(1)


if __name__ == "__main__":
    main()
