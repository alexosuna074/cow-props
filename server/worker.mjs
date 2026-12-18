// Cow Props free server — Cloudflare Worker + D1.
// No secrets in code: ADMIN_KEY is a Worker secret (wrangler secret put ADMIN_KEY).
// CORS is locked to the GitHub Pages origin. Passwords: PBKDF2-SHA256, per-user salt.
// Session tokens are random; only their SHA-256 hash is stored.

const ALLOWED_ORIGIN = "https://alexosuna074.github.io";
const SESSION_MS = 30 * 24 * 3600 * 1000;
const PBKDF2_ITER = 100000;
// Hard cap on any request body. The slip payload (legs + bet log + my-book
// numbers, all inside the existing slips.payload JSON column — no migration)
// is the largest legitimate body; 64 KiB holds it with room to spare.
const MAX_BODY_BYTES = 65536;
const MAX_SLIP_CHARS = 60000;
const MAX_CARD_CHARS = 20000;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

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
  return new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders(req) } });
}
// Strict body parse: oversized -> 413, malformed/empty/non-object JSON -> 400.
// NEVER fall back to {} — the old fallback let a garbled PUT /api/slip or
// /api/results silently overwrite the stored slip/results with empty/zero
// values. Callers parse before any DB write, so a bad body changes nothing.
async function body(req) {
  const declared = Number(req.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES)
    throw new HttpError(413, "request body too large");
  let text = "";
  if (req.body && typeof req.body.getReader === "function") {
    const reader = req.body.getReader();
    const dec = new TextDecoder();
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        try { await reader.cancel(); } catch {}
        throw new HttpError(413, "request body too large");
      }
      text += dec.decode(value, { stream: true });
    }
    text += dec.decode();
  } else {
    text = await req.text();
    if (enc.encode(text).byteLength > MAX_BODY_BYTES)
      throw new HttpError(413, "request body too large");
  }
  if (!text.trim()) throw new HttpError(400, "JSON body required");
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new HttpError(400, "malformed JSON"); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new HttpError(400, "JSON object body required");
  return parsed;
}

// --- Slip / bet-log payload cleaning ---------------------------------------
// slips.payload is free-form JSON, so the bet log (cow_bets) and the typed
// my-book numbers (cow_mybook) sync inside it with no schema migration:
//   { legs:[{...,my_book,board_line,typed_line,typed_odds}], stake,
//     bets:[{t,stake,dec,legs:[{...,my_book,board_line,typed_line}]}],
//     mybook:{name,only,legs:{<prop id>:{line,odds,off}}} }
// Old clients send only {legs,stake} and keep working (see merge in PUT
// /api/slip: absent bets/mybook keys preserve what is already stored).
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const LEG_FIELDS = ["lg", "id", "side", "line", "odds", "player", "label", "team", "opp",
  "home", "game", "start", "my_book", "board_line", "board_odds", "typed_line", "typed_odds"];
function cleanLeg(leg) {
  if (!isObj(leg)) return null;
  const out = {};
  for (const k of LEG_FIELDS) {
    const v = leg[k];
    if (v === undefined) continue;
    if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    else if (typeof v === "boolean") out[k] = v;
    else if (typeof v === "string") out[k] = v.slice(0, 200);
    else if (v === null && (k === "typed_line" || k === "typed_odds" || k === "board_line" || k === "board_odds")) out[k] = null;
  }
  // Normalise the my-book flags so every synced leg carries them explicitly.
  out.my_book = leg.my_book === true;
  if (out.board_line === undefined) out.board_line = typeof leg.line === "number" ? leg.line : null;
  if (out.typed_line === undefined) out.typed_line = out.my_book && typeof leg.line === "number" ? leg.line : null;
  return out;
}
function cleanLegs(legs, cap) {
  if (!Array.isArray(legs)) throw new HttpError(400, "legs must be an array");
  return legs.slice(0, cap).map(cleanLeg).filter(Boolean);
}
function cleanBets(bets) {
  if (!Array.isArray(bets)) throw new HttpError(400, "bets must be an array");
  const out = [];
  for (const b of bets.slice(-500)) {           // keep the most recent 500
    if (!isObj(b) || !Number.isFinite(+b.stake) || !Number.isFinite(+b.dec)) continue;
    out.push({ t: Number.isFinite(+b.t) ? +b.t : 0, stake: +b.stake, dec: +b.dec,
               legs: cleanLegs(Array.isArray(b.legs) ? b.legs : [], 50) });
  }
  return out;
}
function cleanMybook(mb) {
  if (!isObj(mb)) throw new HttpError(400, "mybook must be an object");
  const legs = {};
  if (mb.legs !== undefined && !isObj(mb.legs)) throw new HttpError(400, "mybook.legs must be an object");
  for (const [id, e] of Object.entries(mb.legs || {}).slice(0, 500)) {
    if (!isObj(e)) continue;
    const entry = {};
    if (Number.isFinite(+e.line) && e.line !== null && e.line !== "") entry.line = +e.line;
    if (Number.isFinite(+e.odds) && e.odds !== null && e.odds !== "") entry.odds = +e.odds;
    if (e.off) entry.off = true;
    legs[String(id).slice(0, 200)] = entry;
  }
  return { name: String(mb.name || "My book").slice(0, 40), only: !!mb.only, legs };
}
// Returns the cleaned slip, keeping `bets`/`mybook` keys absent when the
// client did not send them (so the caller can preserve the stored copies).
function cleanSlip(p) {
  const out = { legs: cleanLegs(p.legs === undefined ? [] : p.legs, 50) };
  if (p.stake !== undefined) {
    if (!Number.isFinite(+p.stake)) throw new HttpError(400, "stake must be a number");
    out.stake = Math.min(1000000, Math.max(0, +p.stake));
  } else out.stake = 10;
  if (p.bets !== undefined) out.bets = cleanBets(p.bets);
  if (p.mybook !== undefined) out.mybook = cleanMybook(p.mybook);
  return out;
}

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
  try { return await handleInner(req, env); }
  catch (e) {
    if (e instanceof HttpError) return json(req, e.status, { error: e.message });
    throw e;
  }
}

async function handleInner(req, env) {
  const db = env.DB;
  const url = new URL(req.url);
  const path = url.pathname;
  const ip = req.headers.get("CF-Connecting-IP") || "unknown";

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (!(await rateLimit(db, `ip:${ip}`, 300, 60000))) return json(req, 429, { error: "rate limited" });

  if (path === "/api/health") return json(req, 200, { ok: true, service: "cow-props", time: now() });

  if (path === "/api/register" && req.method === "POST") {
    const { username, password } = await body(req);
    if (typeof username !== "string" || typeof password !== "string")
      return json(req, 400, { error: "username and password must be strings" });
    if (!USERNAME_RE.test(username)) return json(req, 400, { error: "username must be 3-20 letters, numbers or _" });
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
    if (typeof username !== "string" || typeof password !== "string")
      return json(req, 400, { error: "username and password must be strings" });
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

  if (path === "/api/leaderboard" && req.method === "GET") {
    const rows = await db.prepare(
      `SELECT u.username, r.wins, r.losses, r.pushes, r.profit, r.staked
       FROM results r JOIN users u ON u.id=r.user_id
       ORDER BY r.profit DESC LIMIT 50`).all();
    return json(req, 200, { leaderboard: rows.results || [] });
  }

  if (path === "/api/cards" && req.method === "GET") {
    const rows = await db.prepare(
      `SELECT c.id, c.title, c.payload, c.created_at, u.username FROM shared_cards c
       JOIN users u ON u.id=c.user_id ORDER BY c.created_at DESC LIMIT 30`).all();
    return json(req, 200, { cards: (rows.results || []).map((r) => ({ ...r, payload: safeParse(r.payload) })) });
  }

  if (path === "/api/slip" && req.method === "GET") {
    const row = await db.prepare("SELECT payload, updated_at FROM slips WHERE user_id=?").bind(user.id).first();
    return json(req, 200, { slip: row ? safeParse(row.payload) : null, updated_at: row ? row.updated_at : 0 });
  }
  if (path === "/api/slip" && req.method === "PUT") {
    const cleaned = cleanSlip(await body(req));   // 400 on bad shape, before any write
    if (cleaned.bets === undefined || cleaned.mybook === undefined) {
      // Older clients send only {legs,stake}: never let that wipe the synced
      // bet log / my-book numbers a newer client stored.
      const row = await db.prepare("SELECT payload FROM slips WHERE user_id=?").bind(user.id).first();
      const prev = row ? safeParse(row.payload) : null;
      if (prev) {
        if (cleaned.bets === undefined && Array.isArray(prev.bets)) cleaned.bets = prev.bets;
        if (cleaned.mybook === undefined && isObj(prev.mybook)) cleaned.mybook = prev.mybook;
      }
    }
    const text = JSON.stringify(cleaned);
    if (text.length > MAX_SLIP_CHARS) return json(req, 413, { error: "slip too large" });
    const t = now();
    await db.prepare("INSERT INTO slips(user_id,payload,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET payload=?, updated_at=?")
      .bind(user.id, text, t, text, t).run();
    return json(req, 200, { ok: true, updated_at: t });
  }

  if (path === "/api/cards" && req.method === "POST") {
    const { title, payload } = await body(req);
    if (payload !== undefined && !isObj(payload)) return json(req, 400, { error: "payload must be an object" });
    const text = JSON.stringify(payload || {});
    if (text.length > MAX_CARD_CHARS) return json(req, 413, { error: "card too large" });
    const id = uid().slice(0, 10);
    await db.prepare("INSERT INTO shared_cards(id,user_id,title,payload,created_at) VALUES(?,?,?,?,?)")
      .bind(id, user.id, String(title || "Cow's card").slice(0, 120), text, now()).run();
    return json(req, 201, { id });
  }

  if (path === "/api/results" && req.method === "PUT") {
    // Client-reported settled summary for the friends leaderboard.
    const r = await body(req);
    for (const k of ["wins", "losses", "pushes", "profit", "staked"])
      if (r[k] !== undefined && (typeof r[k] !== "number" || !Number.isFinite(r[k])))
        return json(req, 400, { error: k + " must be a number" });
    const bets = r.bets === undefined ? undefined : cleanBets(r.bets);
    const mybook = r.mybook === undefined ? undefined : cleanMybook(r.mybook);
    const num = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));
    const t = now();
    await db.prepare(
      `INSERT INTO results(user_id,wins,losses,pushes,profit,staked,updated_at) VALUES(?,?,?,?,?,?,?)
       ON CONFLICT(user_id) DO UPDATE SET wins=?,losses=?,pushes=?,profit=?,staked=?,updated_at=?`)
      .bind(user.id, num(r.wins, 0, 100000), num(r.losses, 0, 100000), num(r.pushes, 0, 100000),
        num(r.profit, -1000000, 1000000), num(r.staked, 0, 10000000), t,
        num(r.wins, 0, 100000), num(r.losses, 0, 100000), num(r.pushes, 0, 100000),
        num(r.profit, -1000000, 1000000), num(r.staked, 0, 10000000), t).run();
    if (bets !== undefined || mybook !== undefined) {
      const row = await db.prepare("SELECT payload, updated_at FROM slips WHERE user_id=?").bind(user.id).first();
      const prev = (row && safeParse(row.payload)) || { legs: [], stake: 10 };
      if (bets !== undefined) prev.bets = bets;
      if (mybook !== undefined) prev.mybook = mybook;
      const text = JSON.stringify(prev);
      if (text.length <= MAX_SLIP_CHARS)
        await db.prepare("INSERT INTO slips(user_id,payload,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET payload=?")
          .bind(user.id, text, row ? row.updated_at : t, text).run();
    }
    return json(req, 200, { ok: true });
  }

  if (path === "/api/push/subscribe" && req.method === "POST") {
    const sub = await body(req);
    if (typeof sub.endpoint !== "string" || !sub.endpoint) return json(req, 400, { error: "subscription endpoint required" });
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
