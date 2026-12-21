# Cow Props

Ale Lab's template and data pipeline, Cow's brain. NBA and NFL player-prop
research ranked by Alejandro's Dec 1 parameters, with a matchup verdict, a
play/drop trigger, and a plain-English reason on every leg.

## Run it

```bash
cd ~/workspace/betting/cow-props && python3 -m http.server 8000
# open http://localhost:8000
```

Works offline with the bundled `data.js` snapshot (player photos are remote
ESPN / Action Network images, so those need internet; everything else does
not). Lines carry their snapshot time in the header; anything over 90 minutes
old is flagged stale in plain text.

## Design (synced 2026-12-15 to the hosted Cow Props space)

Dark midnight navy gradient (near-black #05080F into #0B1220, topping
#12203C), navy-black cards (#0E1626), cream text, Midnight Barn amber
buttons/scores/highlights. Strategic cows only — header mascot, Ask Cow,
best of the night, empty states — hand-drawn SVG, no emoji. Pick cards are
hero cards: player photo (ESPN headshot for NBA, the pipeline's Action
Network image for NFL, initials only if both fail), filters badge, `#rank ·
score` pill, big model %, last-5 bars, and F/H filter chips, with Cow's
verdict / trigger / reason / risk block on top. NBA cards carry a real shot
map when the bundle has the player's shot sample: dots coloured green where
the opponent's zone defense is soft, red where it is tough, zone rank tags
(30th = softest), a zone breakdown, and the defense-vs-position grid. A
player with no shot sample shows zone ranks only with a plain no-sample
note — dots are never invented. The Slip button sits in the header, so it
never overlaps cards or the phone bottom nav.

Games tab has the spread + over/under filter (`gamelines.js`): per game,
which is better — spread side or total side — with a reason, lean strength
(strong / lean / pass), a play/drop trigger, and a Best of the Night.
Projection edges are shrunk halfway to the market; NFL has no pace/rating
projection in the bundle yet, so its leans are price-only and labelled.

## How ranking works now (`cow-engine.js`)

The Python pipeline still builds `data.js` exactly as before (same shape, same
feeds, no keys). Cow's engine runs in the browser on top of it — including on
every 5-minute poll refresh — and re-judges every prop on both sides:

- Role/minutes first; a minutes-risk flag is a drop, not a keep
  (projected under 24 min, or started under 40% of last 5 without 28+ projected).
- Injury impact, teammate competition, last-3 trend + floor, 70%+ L10 hit
  rate, 15%+ projection gap (20%+ for rebound/assist/RA), usage and script.
- Matchup (defense vs position) is a flag with a number — helps / neutral /
  fights — worth at most ±4 score points. Never a veto.
- Softened rebound/assist rule: those legs earn their place at 70%+ hit rate
  and 20%+ gap with confirmed minutes, rank below points/threes/combos, and a
  spread of 8.5+ downgrades instead of auto-failing.
- Hard gates: Kyle Kuzma, Noah Clowney, and Onyeka Okongwu never appear (Chris Olave ban lifted Dec 20, 2026); no steals/blocks; no
  cold-shooter unders; tiny lines need a real role; juice worse than -160
  needs +4 pts of edge to pay for it; trigger-fail legs are excluded.
- Trigger on every leg: "Play 39.5 or lower, drop 40+" — the worst number
  that still clears both the 70% hit-rate and gap bars.
- Probabilities stay shrunk toward the market; edge claims capped at +8 pts
  until calibration (300+ graded legs) earns more. Tiny-line markets and
  too-good gaps (>60%, usually stale role data) are penalized.
- Picks are the best legs overall (max 2 per game, one per player, no forced
  split). Cards are built by tip window (early / mid / late) plus best of the
  night; no leg repeats across window cards; every card names its weakest leg
  and its correlation state. A thin slate shows a watch list of the closest
  legs instead of forcing a card.
- My book defaults to Hard Rock: type your number and the leg is re-priced at
  it (gap, hit rate, trigger, edge, tier), never silently kept at the feed's.

## Tests

```bash
node test-cow-engine.js   # 27 acceptance tests, one per known Ale Lab bug class
node test-render.js       # every view, both leagues, zero JS errors
node test-alerts.js       # phantom-alert guard: same slate+source only, first-load/source-switch baseline
```

## Data and freshness

Feeds are unchanged from Ale Lab (Action Network lines, ESPN stats/injuries,
Basketball Reference advanced, nflverse; all public, no API keys — see
`ale-lab-handoff/README.md`). No Underdog/Hard Rock feed exists, hence the
manual my-book override. Cow's NBA knowledge base
(`~/workspace/betting/nba-master-knowledge/`) is context for chat cards; the
app itself ranks from the pipeline data so numbers are never fabricated.

## Publish to GitHub Pages

See `README.md` — it is the deploy doc (create repo, push, enable Pages +
Actions write permission, add to home screen). `.github/workflows/update.yml`
refreshes data on GitHub's servers: full rebuild ~10:19 AM ET, lines every
15 minutes 4:00-11:30 PM ET (ET gate inside, DST-safe), committing only when
data changed. No secrets needed; feeds are public. Known limit: ESPN /
Action Network sometimes refuse cloud IPs, in which case the previous board
stays up labelled stale. Friends-safe: slip/bets/bankroll are per-visitor
localStorage only; nothing personal is baked into the package.

## Muse sync (Dec 15, 2026)
The Muse Space board is the single source of truth for NBA. `muse-board.js`
carries that exact snapshot; `muse-sync.js` swaps it in before the engine
judges, so website picks/Cow's Play/cards match Muse. Every Muse refresh
must run `scripts/sync_muse_board.py <getboard.json>` and push
`muse-board.js` + `version.json` (PAT helper) alongside the website
workflow dispatch. Stale-slate snapshots are ignored by the site.

**PAT expiry:** the fine-grained GitHub PAT the helper uses (scoped to
`alexosuna074/cow-props`) expires **~Dec 2027** — renew it before then or
Muse-board pushes and workflow dispatches will start failing auth. Renewal
is a human step (GitHub settings → developer settings → fine-grained
tokens); never paste the token value into chat, code, or this repo.
`server/.admin_key` and `server/.env*` are gitignored and excluded/abort-
guarded in `scripts/publish_site.sh` — they must never reach the site repo.
