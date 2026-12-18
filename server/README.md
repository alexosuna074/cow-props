# Cow Props server (free)

Cloudflare Worker + D1 backend for the GitHub Pages app. $0 on the free tier
(100k Worker requests/day, 5 GB D1, no inactivity pause, no card to start).

## What it adds
- Friend accounts: username + password/PIN (PBKDF2-hashed, no email)
- Slip sync across devices, including the bet log (`cow_bets`) and typed
  my-book numbers (`cow_mybook`) inside the slip payload JSON — every synced
  leg carries `my_book`/`board_line`/`typed_line`/`typed_odds`, no migration
- Shared cards (shareable card ids)
- Friends leaderboard (client-reported settled results)
- Alerts feed endpoint (push-ready; Web Push subscriptions stored)

The static app works perfectly with no server: `cow-server.js` is a no-op
until `window.COW_API_BASE` is set in `cow-server-config.js`.

## One-time setup (Alejandro)
1. Create a free Cloudflare account (cloudflare.com, no card needed).
2. Create an API token: My Profile → API Tokens → Create Token → custom token with
   - Account → Workers Scripts → Edit
   - Account → D1 → Edit
   - Account → Account Settings → Read
   Scope it to your account only. Paste it into the Secure Vault page Cow sends,
   never in chat.

## Deploy (Cow runs this)
```bash
cd server
npx wrangler d1 create cow-props            # paste database_id into wrangler.toml
npx wrangler d1 execute cow-props --remote --file=schema.sql
npx wrangler secret put ADMIN_KEY           # random value, stored as Worker secret
npx wrangler deploy                          # -> https://cow-props-api.<account>.workers.dev
```
Then set `window.COW_API_BASE` in `../cow-server-config.js` to the Worker URL
and push. CORS in the Worker only allows https://alexosuna074.github.io.

## API
- `GET /api/health`
- `POST /api/register {username,password}` · `POST /api/login` → `{token}`
- `GET/PUT /api/slip` (Bearer) `{legs,stake,bets?,mybook?}` · `GET /api/me`
  (older clients sending only `{legs,stake}` keep working and never wipe the
  stored bet log/my-book numbers)
- `POST /api/cards {title,payload}` (Bearer) · `GET /api/cards` (Bearer) ·
  `GET /api/cards/:id` (public share link)
- `PUT /api/results {wins,losses,pushes,profit,staked,bets?,mybook?}` (Bearer;
  optional bets/mybook are stored in the slip JSON) · `GET /api/leaderboard` (Bearer)
- `GET /api/alerts?since=<ms>` · `POST /api/alerts` (X-Admin-Key) · `POST /api/push/subscribe` (Bearer)

## Security
PBKDF2-SHA256 (100k iterations, per-user salt), session tokens stored hashed,
login/register/IP rate limits in D1, CORS locked to the Pages origin,
64 KiB request-body cap (413) and strict JSON parsing — malformed, empty or
non-object bodies get 400 and never overwrite the stored slip/results.
Leaderboard and the shared-cards list require a session (no anonymous
enumeration); health, the alerts feed and fetch-card-by-id stay public.
No secrets in the repo.

## Tests
`node server/test/worker.test.mjs` — runs the Worker against an in-memory
SQLite stand-in for D1 (register/login/slip/cards/leaderboard/alerts/CORS/rate
limit, my-book/bet-log round-trip, malformed/oversized-body guards).
`node server/test/cow-server.test.mjs` — client sync (typed vs board line,
bet-log merge, old-client payload safety).
