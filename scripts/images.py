#!/usr/bin/env python3
"""Download small headshots + team logos for every player/team in app/data.js into app/img/ (only the missing ones).
Needed because the published app cannot load remote images. Usage: python images.py"""
import json
import re
import sys
import time
import requests
from pathlib import Path

_R = Path(__file__).resolve().parent.parent
APP = _R if (_R / "index.html").exists() else _R / "app"
D = json.loads(re.sub(r"^window\.PROP_DATA = |;\s*$", "", (APP / "data.js").read_text()))
want = {}
for lg, l in D["lg"].items():
    for p in l["props"]:
        if lg == "nba":
            want[f"{lg}/{p['pid']}"] = [f"https://a.espncdn.com/combiner/i?img=/i/headshots/nba/players/full/{p['pid']}.png&w=350&h=254"] + ([p["img"]] if p.get("img") else [])
        elif p.get("img"):
            want[f"{lg}/{p['pid']}"] = [p["img"]]
        want[f"logo/{lg}/{str(p['team']).lower()}"] = f"https://a.espncdn.com/combiner/i?img=/i/teamlogos/{lg}/500/{str(p['team']).lower()}.png&w=160&h=160"
        want[f"logo/{lg}/{str(p['opp']).lower()}"] = f"https://a.espncdn.com/combiner/i?img=/i/teamlogos/{lg}/500/{str(p['opp']).lower()}.png&w=160&h=160"
got = miss = 0
for key, url in sorted(want.items()):
    f = APP / "img" / (key + ".png")
    if f.exists() and "--force" not in sys.argv:
        continue
    f.parent.mkdir(parents=True, exist_ok=True)
    for u in (url if isinstance(url, list) else [url]):     # ESPN first, then the odds feed's photo as a fallback
        try:
            r = requests.get(u, headers={"User-Agent": "Mozilla/5.0"}, timeout=20)
            data = r.content
            if r.status_code != 200 or len(data) < 200 or not (data[:8] == b"\x89PNG\r\n\x1a\n" or data[:3] == b"\xff\xd8\xff" or data[:4] == b"RIFF"):
                raise ValueError("not an image")
            f.write_bytes(data)
            got += 1
            break
        except Exception:
            continue
    else:
        miss += 1
    time.sleep(0.15)
print(f"images: {got} downloaded, {miss} unavailable, {len(want)} wanted")
