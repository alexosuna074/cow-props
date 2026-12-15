# Cow Props

NBA and NFL prop research ranked Cow's way: role and minutes first, injury
impact, matchup as a flag (never a veto), teammate competition, trend and
floor, 70%+ hit rate, 15%+ projection gap. Every leg shows a matchup verdict
(helps / neutral / fights), a play/drop trigger, and a plain-English reason.
Plus a spread + over/under filter: per game, which side is better and why,
with a Best of the Night. Main lines only. Research tool — it places no bets.

## Deploy to GitHub Pages (one time, ~5 minutes)

1. On github.com, create a new **public** repo named `cow-props`
   (start empty: no README, no .gitignore).
2. Push this folder's **contents** to it (repo root = `index.html`):
   ```bash
   cd cow-props            # the unzipped folder
   git init -b main
   git add -A
   git commit -m "Cow Props"
   git remote add origin https://github.com/<your-username>/cow-props.git
   git push -u origin main
   ```
   (Or drag the files into the repo's "uploading an existing file" page.
   `data.js` is ~3 MB, under GitHub's 25 MB web-upload limit. Make sure the
   hidden `.github` folder and `.nojekyll` go up too — git does this
   automatically; web upload may skip dotfiles, so git is preferred.)
3. Repo → **Settings → Pages** → Source: "Deploy from a branch",
   Branch: `main`, folder `/ (root)` → Save.
4. Repo → **Settings → Actions → General** → Workflow permissions:
   "Read and write permissions" → Save. (Lets the update bot commit fresh
   data. No secrets or API keys are needed — every feed is public.)
5. Wait 1–2 minutes, open `https://<your-username>.github.io/cow-props/`
   (trailing slash matters for the app icon/manifest).
6. Optional first refresh: repo → **Actions → Update Cow Props data →
   Run workflow** → mode `full`.

## Add it to a phone home screen

- iPhone (Safari): open the Pages URL → Share → "Add to Home Screen".
- Android (Chrome): open the URL → ⋮ → "Install app".

It opens full-screen as "Cow Props". Each visitor's slip, bets and bankroll
live only in their own browser (localStorage) — nothing personal is in the
repo or shared between friends.

## How updates work

`.github/workflows/update.yml` (GitHub Actions, free for public repos):

- **~10:19 AM ET daily:** full rebuild — stats (ESPN, Basketball Reference,
  nflverse), lines (Action Network), board rebuild, grading.
- **Every 15 minutes, 4:00–11:30 PM ET:** lines + injuries + board rebuild.
- Commits only when data actually changed; Pages redeploys in ~1 minute.
  The header in the app always shows line age and flags stale lines.

Limits, honestly:

- GitHub cron is UTC and can lag several minutes under load; an Eastern-time
  gate inside the workflow keeps the windows right across DST.
- ESPN / Action Network sometimes refuse cloud-server IPs. When that
  happens the run keeps the previous board (labelled stale in the app)
  instead of publishing broken data. The Muse artifact version does not
  have this problem and stays the freshest copy; this site is the
  shareable mirror for friends.
- No Underdog/Hard Rock feed exists, so "My book" numbers are typed by hand
  and legs are re-priced at your number.
- NFL spread/total leans are price-only until a pace/rating projection is
  in the bundle; the app labels them as such.

## Run locally

```bash
python3 -m http.server 8000   # open http://localhost:8000
node test-cow-engine.js       # 27 ranking acceptance tests
node test-render.js           # every view, both leagues, zero JS errors
```

21+. Gamble responsibly. Model probabilities are estimates, not guarantees.
