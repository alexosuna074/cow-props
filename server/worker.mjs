// Cow Props free server — Cloudflare Worker + D1.
// No secrets in code: ADMIN_KEY is a Worker secret (wrangler secret put ADMIN_KEY).
// CORS is locked to the GitHub Pages origin. Passwords: PBKDF2-SHA256, per-user salt.
// Session tokens are random; only their SHA-256 hash is stored.

const ALLOWED_ORIGIN = "https://alexosuna074.github.io";
const SESSION_MS = 30 * 24 * 3600 * 1000;
const PBKDF2_ITER = 100000;

const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const uid = () => hex(crypto.getRandomValues(new Uint8Array(12)).buffer);
const now = () => Date.now();

async function sha256(s) { return hex(await crypto.subtle.digest("SHA-256", enc.encode(s))); }

async function hashPassword(password, saltB64) {
  const salt = saltB64 ? unb64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITER }, key, 256);
  return `pbkdf2$${PBKDF2_ITER}$${b64(salt.buffer)}$${b64(bits)}`;
}
async function verifyPassword(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 4) return false;
  const candidate = await hashPassword(password, parts[2]);
  // constant-time-ish compare
  let diff = candidate.length ^ stored.length;
  for (let i = 0; i < Math.min(candidate.length, stored.length); i++) diff |= candidate.charCodeAt(i) ^ stored.charCodeAt(i);
  return diff === 0;
}

function corsHeaders(req) {
  const origin = req.headers.get("Origin") || "";
  const h = { "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS", "Access-Control-Allow-Headers": "Content-Type,Authorization", "Vary": "Origin" };
  if (origin === ALLOWED_ORIGIN) h["Access-Control-Allow-Origin"] = origin;
  return h;
}
function json(req, status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", ...corsHeaders(req) } });
}
async function body(req) { try { return await req.json(); } catch { return {}; } }

// Fixed-window rate limit in D1. Returns true if allowed.
async function rateLimit(db, bucket, limit, windowMs) {
  const t = now();
  const row = await db.prepare("SELECT count, window_start FROM rate_limits WHERE bucket=?").bind(bucket).first();
  if (!row || t - row.window_start >= windowMs) {
    await db.prepare("INSERT INTO rate_limits(bucket,count,window_start) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=1, window_start=?")
      .bind(bucket, t, t).run();
    return true;
  }
  if (row.count >= limit) return false;
  await db.prepare("UPDATE rate_limits SET count=count+1 WHERE bucket=?").bind(bucket).run();
  return true;
}

async function authUser(req, db) {
  const m = /^Bearer\s+(.+)$/.exec(req.headers.get("Authorization") || "");
  if (!m) return null;
  const th = await sha256(m[1]);
  const row = await db.prepare(
    "SELECT u.id, u.username FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?")
    .bind(th, now()).first();
  return row || null;
}

const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;

export async function handle(req, env) {
  const db = env.DB;
  const url = new URL(req.url);
  const path = url.pathname;
  const ip = req.headers.get("CF-Connecting-IP") || "unknown";

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (!(await rateLimit(db, `ip:${ip}`, 300, 60000))) return json(req, 429, { error: "rate limited" });

  if (path === "/api/health") return json(req, 200, { ok: true, service: "cow-props", time: now() });

  if (path === "/api/register" && req.method === "POST") {
    const { username, password } = await body(req);
    if (!USERNAME_RE.test(username || "")) return json(req, 400, { error: "username must be 3-20 letters, numbers or _" });
    if (!password || String(password).length < 4) return json(req, 400, { error: "password/PIN must be at least 4 characters" });
    if (!(await rateLimit(db, `register:${ip}`, 10, 3600000))) return json(req, 429, { error: "rate limited" });
    const id = uid();
    try {
      await db.prepare("INSERT INTO users(id,username,pass_hash,created_at) VALUES(?,?,?,?)")
        .bind(id, username, await hashPassword(String(password)), now()).run();
    } catch { return json(req, 409, { error: "username taken" }); }
    return json(req, 201, { id, username });
  }

  if (path === "/api/login" && req.method === "POST") {
    const { username, password } = await body(req);
    if (!(await rateLimit(db, `login:${ip}:${String(username || "").toLowerCase()}`, 10, 900000)))
      return json(req, 429, { error: "too many attempts, wait 15 minutes" });
    const user = await db.prepare("SELECT id, username, pass_hash FROM users WHERE username=? COLLATE NOCASE")
      .bind(String(username || "")).first();
    if (!user || !(await verifyPassword(String(password || ""), user.pass_hash)))
      return json(req, 401, { error: "wrong username or password" });
    const token = hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
    await db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)")
      .bind(await sha256(token), user.id, now() + SESSION_MS).run();
    return json(req, 200, { token, username: user.username });
  }

  if (path === "/api/leaderboard" && req.method === "GET") {
    const rows = await db.prepare(
      `SELECT u.username, r.wins, r.losses, r.pushes, r.profit, r.staked
       FROM results r JOIN users u ON u.id=r.user_id
       ORDER BY r.profit DESC LIMIT 50`).all();
    return json(req, 200, { leaderboard: rows.results || [] });
  }

  if (path === "/api/alerts" && req.method === "GET") {
    const since = Math.max(0, Number(url.searchParams.get("since")) || 0);
    const rows = await db.prepare("SELECT id,kind,title,body,created_at FROM alerts WHERE created_at>? ORDER BY created_at DESC LIMIT 50")
      .bind(since).all();
    return json(req, 200, { alerts: rows.results || [], serverTime: now() });
  }

  if (path === "/api/alerts" && req.method === "POST") {
    // Push-ready feed ingest: only Cow's automation (ADMIN_KEY secret) may post.
    if (!env.ADMIN_KEY || req.headers.get("X-Admin-Key") !== env.ADMIN_KEY) return json(req, 403, { error: "forbidden" });
    const { kind, title, body: text } = await body(req);
    if (!title || !text) return json(req, 400, { error: "title and body required" });
    const id = uid();
    await db.prepare("INSERT INTO alerts(id,kind,title,body,created_at) VALUES(?,?,?,?,?)")
      .bind(id, String(kind || "update").slice(0, 40), String(title).slice(0, 140), String(text).slice(0, 1000), now()).run();
    return json(req, 201, { id });
  }

  if (path === "/api/cards" && req.method === "GET") {
    const rows = await db.prepare(
      `SELECT c.id, c.title, c.payload, c.created_at, u.username FROM shared_cards c
       JOIN users u ON u.id=c.user_id ORDER BY c.created_at DESC LIMIT 30`).all();
    return json(req, 200, { cards: (rows.results || []).map((r) => ({ ...r, payload: safeParse(r.payload) })) });
  }
  const cardMatch = /^\/api\/cards\/([A-Za-z0-9]+)$/.exec(path);
  if (cardMatch && req.method === "GET") {
    const row = await db.prepare(
      `SELECT c.id, c.title, c.payload, c.created_at, u.username FROM shared_cards c
       JOIN users u ON u.id=c.user_id WHERE c.id=?`).bind(cardMatch[1]).first();
    if (!row) return json(req, 404, { error: "card not found" });
    return json(req, 200, { card: { ...row, payload: safeParse(row.payload) } });
  }

  // Everything below needs a session.
  const user = await authUser(req, db);
  if (!user) return json(req, 401, { error: "login required" });

  if (path === "/api/me" && req.method === "GET") return json(req, 200, { username: user.username });

  if (path === "/api/slip" && req.method === "GET") {
    const row = await db.prepare("SELECT payload, updated_at FROM slips WHERE user_id=?").bind(user.id).first();
    return json(req, 200, { slip: row ? safeParse(row.payload) : null, updated_at: row ? row.updated_at : 0 });
  }
  if (path === "/api/slip" && req.method === "PUT") {
    const payload = await body(req);
    const text = JSON.stringify(payload || {});
    if (text.length > 20000) return json(req, 413, { error: "slip too large" });
    await db.prepare("INSERT INTO slips(user_id,payload,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET payload=?, updated_at=?")
      .bind(user.id, text, now(), text, now()).run();
    return json(req, 200, { ok: true, updated_at: now() });
  }

  if (path === "/api/cards" && req.method === "POST") {
    const { title, payload } = await body(req);
    const text = JSON.stringify(payload || {});
    if (text.length > 20000) return json(req, 413, { error: "card too large" });
    const id = uid().slice(0, 10);
    await db.prepare("INSERT INTO shared_cards(id,user_id,title,payload,created_at) VALUES(?,?,?,?,?)")
      .bind(id, user.id, String(title || "Cow's card").slice(0, 120), text, now()).run();
    return json(req, 201, { id });
  }

  if (path === "/api/results" && req.method === "PUT") {
    // Client-reported settled summary for the friends leaderboard.
    const r = await body(req);
    const num = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));
    await db.prepare(
      `INSERT INTO results(user_id,wins,losses,pushes,profit,staked,updated_at) VALUES(?,?,?,?,?,?,?)
       ON CONFLICT(user_id) DO UPDATE SET wins=?,losses=?,pushes=?,profit=?,staked=?,updated_at=?`)
      .bind(user.id, num(r.wins, 0, 100000), num(r.losses, 0, 100000), num(r.pushes, 0, 100000),
        num(r.profit, -1000000, 1000000), num(r.staked, 0, 10000000), now(),
        num(r.wins, 0, 100000), num(r.losses, 0, 100000), num(r.pushes, 0, 100000),
        num(r.profit, -1000000, 1000000), num(r.staked, 0, 10000000), now()).run();
    return json(req, 200, { ok: true });
  }

  if (path === "/api/push/subscribe" && req.method === "POST") {
    const sub = await body(req);
    if (!sub || !sub.endpoint) return json(req, 400, { error: "subscription endpoint required" });
    await db.prepare("INSERT INTO push_subs(user_id,endpoint,subscription,created_at) VALUES(?,?,?,?) ON CONFLICT(user_id,endpoint) DO UPDATE SET subscription=?")
      .bind(user.id, String(sub.endpoint).slice(0, 500), JSON.stringify(sub).slice(0, 4000), now(), JSON.stringify(sub).slice(0, 4000)).run();
    return json(req, 200, { ok: true });
  }

  return json(req, 404, { error: "not found" });
}

function safeParse(s) { try { return JSON.parse(s); } catch { return null; } }

export default {
  fetch(req, env) {
    return handle(req, env).catch(() => json(req, 500, { error: "server error" }));
  },
};
