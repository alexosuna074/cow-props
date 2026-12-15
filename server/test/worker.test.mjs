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
check("list shared cards", r.data.cards.length === 1);

// leaderboard
r = await call("PUT", "/api/results", { token, body: { wins: 7, losses: 3, pushes: 0, profit: 42.5, staked: 100 } });
check("results put", r.status === 200);
r = await call("GET", "/api/leaderboard");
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

// login rate limit: 10 failures / 15 min per ip+username
for (let i = 0; i < 10; i++) await call("POST", "/api/login", { body: { username: "victim", password: "x" } });
r = await call("POST", "/api/login", { body: { username: "victim", password: "x" } });
check("login rate limited 429", r.status === 429);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
