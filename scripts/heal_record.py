"""Self-heal record.js from the shipped seed.

The first GitHub Actions run (before the anti-clobber guard existed)
overwrote the repo's record.js with an empty summary (0 logged), so the
guard then faithfully preserved zero and the consistency test failed.
record.seed.js is the shipped graded history (1,410 logged / 770 graded).
Rule: richest wins. If record.js is poorer than the seed, restore the
seed; never overwrite a record richer than the seed."""
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT if (ROOT / "index.html").exists() else ROOT / "app"
RECORD = APP / "record.js"
SEED = APP / "record.seed.js"


def total_logged(path):
    try:
        m = re.search(r'"total_logged":\s*(\d+)', Path(path).read_text())
        return int(m.group(1)) if m else 0
    except Exception:
        return 0


def heal_record(record=RECORD, seed=SEED):
    """Restore seed over record iff seed is richer. Returns (action, total)."""
    rec, sd = total_logged(record), total_logged(seed)
    if sd > rec:
        shutil.copyfile(seed, record)
        print(f"record.js healed from seed: {rec} -> {sd} logged")
        return ("healed", sd)
    print(f"record.js kept: {rec} logged (seed has {sd})")
    return ("kept", rec)


if __name__ == "__main__":
    heal_record()
