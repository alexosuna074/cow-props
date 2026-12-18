// Worker logic tests against an in-memory SQLite stand-in for D1.
// Run: node server/test/worker.test.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { handle } from "../worker.mjs";

const sqlite = new DatabaseSync(":memory:");
sqlite.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
// D1 adapter: prepare(sql).bind(...).first()/.all()/.run()
const DB = {
  prepare(sql) {
    return {
      _args: [],
      bind(...a) { this._args = a; return this; },
      async first() { return sqlite.prepare(sql).get(...this._args) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...this._args) }; },
      async run() { sqlite.prepare(sql).run(...this._args); return { success: true }; },
    };
  },
};
const env = { DB, ADMIN_KEY: "test-admin" };
const ORIGIN = "https://alexosuna074.github.io";
let passed = 0, failed = 0;
function check(name, cond) { cond ? passed++ : failed++; console.log((cond ? "PASS " : "FAIL ") + name); }
async function call(method, path, { body, token, headers = {}, origin = ORIGIN } = {}) {
  const req = new Request("https://api.test" + path, {
    method,
    headers: { "Content-Type": "application/json", Origin: origin, "CF-Connecting-IP": "1.2.3.4",
      ...(token ? { Authorization: "Bearer " + token } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const res = await handle(req, env);
  let data = null; try { data = await res.json(); } catch {}
  return { status: res.status, data, headers: res.headers };
}

// health + CORS lock
let r = await call("GET", "/api/health");
check("health ok", r.status === 200 && r.data.ok);
check("CORS allows pages origin", r.headers.get("Access-Control-Allow-Origin") === ORIGIN);
r = await call("GET", "/api/health", { origin: "https://evil.example" });
check("CORS blocks other origins", !r.headers.get("Access-Control-Allow-Origin"));

// register / duplicate / validation
r = await call("POST", "/api/register", { body: { username: "ale", password: "1234" } });
check("register", r.status === 201);
r = await call("POST", "/api/register", { body: { username: "ALE", password: "1234" } });
check("duplicate username (case-insensitive) 409", r.status === 409);
r = await call("POST", "/api/register", { body: { username: "x!", password: "1234" } });
check("bad username 400", r.status === 400);
const stored = sqlite.prepare("SELECT pass_hash FROM users WHERE username='ale'").get();
check("password stored hashed, not plaintext", stored.pass_hash.startsWith("pbkdf2$") && !stored.pass_hash.includes("1234"));

// login wrong/right, session hashed at rest
r = await call("POST", "/api/login", { body: { username: "ale", password: "nope" } });
check("wrong password 401", r.status === 401);
r = await call("POST", "/api/login", { body: { username: "ale", password: "1234" } });
check("login returns token", r.status === 200 && r.data.token.length === 64);
const token = r.data.token;
const sess = sqlite.prepare("SELECT token_hash FROM sessions").get();
check("session token stored hashed", sess.token_hash !== token && sess.token_hash.length === 64);

// slip sync round-trip + auth gate
r = await call("GET", "/api/slip");
check("slip requires login", r.status === 401);
r = await call("PUT", "/api/slip", { token, body: { legs: [{ lg: "nba", id: "p1", side: "over" }], stake: 10 } });
check("slip put", r.status === 200);
r = await call("GET", "/api/slip", { token });
check("slip get round-trip", r.data.slip.legs[0].id === "p1" && r.data.slip.stake === 10);

// shared cards
r = await call("POST", "/api/cards", { token, body: { title: "Best of night", payload: { legs: [1, 2] } } });
check("share card", r.status === 201 && r.data.id);
const cardId = r.data.id;
r = await call("GET", "/api/cards/" + cardId);
check("fetch shared card public", r.status === 200 && r.data.card.username === "ale");
r = await call("GET", "/api/cards");
check("list shared cards requires login (no anonymous enumeration)", r.status === 401);
r = await call("GET", "/api/cards", { token });
check("list shared cards", r.data.cards.length === 1);

// leaderboard
r = await call("PUT", "/api/results", { token, body: { wins: 7, losses: 3, pushes: 0, profit: 42.5, staked: 100 } });
check("results put", r.status === 200);
r = await call("GET", "/api/leaderboard");
check("leaderboard requires login (friends' profit is not public)", r.status === 401);
r = await call("GET", "/api/leaderboard", { token });
check("leaderboard shows user", r.data.leaderboard[0].username === "ale" && r.data.leaderboard[0].profit === 42.5);

// alerts: admin-only post, public feed, push subscribe
r = await call("POST", "/api/alerts", { body: { title: "Scratch", body: "X out" } });
check("alert post without admin key 403", r.status === 403);
r = await call("POST", "/api/alerts", { headers: { "X-Admin-Key": "test-admin" }, body: { kind: "scratch", title: "Scratch", body: "X out" } });
check("alert post with admin key", r.status === 201);
r = await call("GET", "/api/alerts?since=0");
check("alerts feed", r.data.alerts.length === 1 && r.data.alerts[0].title === "Scratch");
r = await call("POST", "/api/push/subscribe", { token, body: { endpoint: "https://push.example/abc", keys: {} } });
check("push subscribe stored", r.status === 200);


// --- my-book / bet-log sync round-trip (inside slips.payload JSON, no migration)
async function callRaw(method, path, rawBody, { token, headers = {} } = {}) {
  const req = new Request("https://api.test" + path, {
    method,
    headers: { "Content-Type": "application/json", Origin: ORIGIN, "CF-Connecting-IP": "1.2.3.4",
      ...(token ? { Authorization: "Bearer " + token } : {}), ...headers },
    body: rawBody,
  });
  const res = await handle(req, env);
  let data = null; try { data = await res.json(); } catch {}
  return { status: res.status, data, headers: res.headers };
}
const myBookSlip = {
  legs: [
    { lg: "nba", id: "p1", side: "over", line: 24.5, odds: -115, player: "A", label: "Points",
      my_book: true, board_line: 25.5, typed_line: 24.5, typed_odds: -115 },
    { lg: "nba", id: "p2", side: "under", line: 7.5, odds: -110, player: "B", label: "Rebounds" },
  ],
  stake: 25,
  bets: [{ t: 1766000000000, stake: 25, dec: 3.2, legs: [
    { lg: "nba", id: "p1", side: "over", line: 24.5, odds: -115, player: "A", label: "Points",
      my_book: true, board_line: 25.5, typed_line: 24.5, typed_odds: -115 }] }],
  mybook: { name: "Hard Rock", only: true, legs: { p1: { line: 24.5, odds: -115 }, p3: { off: true } } },
};
r = await call("PUT", "/api/slip", { token, body: myBookSlip });
check("slip put with bet log + mybook", r.status === 200);
r = await call("GET", "/api/slip", { token });
check("my-book leg round-trip (typed vs board line kept apart)",
  r.data.slip.legs[0].my_book === true && r.data.slip.legs[0].typed_line === 24.5 &&
  r.data.slip.legs[0].board_line === 25.5 && r.data.slip.legs[0].typed_odds === -115);
check("non-my-book leg normalised (my_book false, board_line = line, typed_line null)",
  r.data.slip.legs[1].my_book === false && r.data.slip.legs[1].board_line === 7.5 &&
  r.data.slip.legs[1].typed_line === null);
check("bet log round-trip with my_book/board_line/typed_line",
  r.data.slip.bets.length === 1 && r.data.slip.bets[0].legs[0].my_book === true &&
  r.data.slip.bets[0].legs[0].board_line === 25.5 && r.data.slip.bets[0].legs[0].typed_line === 24.5);
check("mybook round-trip (name/only/typed/off)",
  r.data.slip.mybook.name === "Hard Rock" && r.data.slip.mybook.only === true &&
  r.data.slip.mybook.legs.p1.line === 24.5 && r.data.slip.mybook.legs.p3.off === true);

// older client (only {legs,stake}) must not wipe the synced bet log/mybook
r = await call("PUT", "/api/slip", { token, body: { legs: [{ lg: "nba", id: "p9", side: "over" }], stake: 10 } });
check("old-style slip put still works", r.status === 200);
r = await call("GET", "/api/slip", { token });
check("old-style push preserves stored bets + mybook",
  r.data.slip.legs[0].id === "p9" && r.data.slip.bets.length === 1 && r.data.slip.mybook.name === "Hard Rock");

// results sync can also carry the bet log; slip legs are preserved
r = await call("PUT", "/api/results", { token, body: { wins: 8, losses: 3, pushes: 1, profit: 55, staked: 125,
  bets: [{ t: 1766000001000, stake: 10, dec: 2.0, legs: [
    { lg: "nba", id: "p2", side: "under", line: 7.5, odds: -110, my_book: false, board_line: 7.5, typed_line: null }] }] } });
check("results put with bets", r.status === 200);
r = await call("GET", "/api/slip", { token });
check("results-carried bet log stored, slip legs untouched",
  r.data.slip.bets.length === 1 && r.data.slip.bets[0].t === 1766000001000 && r.data.slip.legs[0].id === "p9");

// --- hardening: malformed / oversized bodies never overwrite stored data
const slipBefore = JSON.stringify((await call("GET", "/api/slip", { token })).data.slip);
r = await callRaw("PUT", "/api/slip", "{not json", { token });
check("malformed JSON slip PUT 400", r.status === 400);
r = await callRaw("PUT", "/api/slip", "", { token });
check("empty slip PUT 400", r.status === 400);
r = await callRaw("PUT", "/api/slip", "[1,2,3]", { token });
check("non-object slip PUT 400", r.status === 400);
r = await call("PUT", "/api/slip", { token, body: { legs: "nope", stake: 10 } });
check("wrong-shape legs 400", r.status === 400);
r = await callRaw("PUT", "/api/slip", JSON.stringify({ legs: [], stake: 10, pad: "x".repeat(70000) }), { token });
check("oversized body 413", r.status === 413);
r = await call("GET", "/api/slip", { token });
check("stored slip unchanged after malformed/oversized PUTs", JSON.stringify(r.data.slip) === slipBefore);

r = await callRaw("PUT", "/api/results", "{broken", { token });
check("malformed JSON results PUT 400", r.status === 400);
r = await call("PUT", "/api/results", { token, body: { wins: "many", losses: 0, pushes: 0, profit: 0, staked: 0 } });
check("non-numeric results field 400 (no zero-overwrite)", r.status === 400);
r = await call("GET", "/api/leaderboard", { token });
check("stored results unchanged after malformed PUTs",
  r.data.leaderboard[0].wins === 8 && r.data.leaderboard[0].profit === 55);

r = await callRaw("POST", "/api/login", "{broken");
check("malformed JSON login 400 (not 401)", r.status === 400);
r = await callRaw("POST", "/api/register", "x".repeat(70000));
check("oversized register body 413", r.status === 413);
r = await callRaw("POST", "/api/cards", "{broken", { token });
check("malformed JSON card POST 400", r.status === 400);

// login rate limit: 10 failures / 15 min per ip+username
for (let i = 0; i < 10; i++) await call("POST", "/api/login", { body: { username: "victim", password: "x" } });
r = await call("POST", "/api/login", { body: { username: "victim", password: "x" } });
check("login rate limited 429", r.status === 429);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
