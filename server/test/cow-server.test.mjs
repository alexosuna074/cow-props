// Client sync tests for cow-server.js (bet log + my-book numbers).
// Run: node server/test/cow-server.test.mjs
import { readFileSync } from "node:fs";
import vm from "node:vm";

let passed = 0, failed = 0;
const check = (name, cond) => { cond ? passed++ : failed++; console.log((cond ? "PASS " : "FAIL ") + name); };

const store = new Map(Object.entries({
  cow_server_token: "tok", cow_server_user: "ale", cow_slip_synced: "1000",
  cow_stake: "25",
  cow_slip: JSON.stringify([
    { lg: "nba", id: "p1", side: "over", line: 24.5, odds: -115, player: "A", label: "Points" },
    { lg: "nba", id: "p2", side: "under", line: 7.5, odds: -110, player: "B", label: "Rebounds" },
  ]),
  cow_mybook: JSON.stringify({ name: "Hard Rock", only: true, legs: { p1: { line: 24.5, odds: -115 } } }),
  cow_bets: JSON.stringify([
    { t: 111, stake: 25, dec: 3.2, legs: [
      { lg: "nba", id: "p1", side: "over", line: 24.5, odds: -115, player: "A", label: "Points", my_book: true, board_line: 25.5 }] },
  ]),
}));
const localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const calls = [];
let slipResponse = null;
async function fetchStub(url, opts = {}) {
  calls.push({ url, method: opts.method || "GET", body: opts.body ? JSON.parse(opts.body) : undefined });
  const payload = url.endsWith("/api/slip") && (opts.method || "GET") === "GET"
    ? slipResponse
    : { ok: true, updated_at: 2000 };
  return { ok: true, status: 200, json: async () => payload };
}

const window = {
  COW_API_BASE: "https://api.test",
  PROP_DATA: { lg: { nba: { props: [
    { id: "p1", line: 25.5 }, { id: "p2", line: 7.5 },
  ] } } },
};
const sandbox = {
  window, localStorage, fetch: fetchStub, console,
  document: { readyState: "loading", addEventListener() {}, getElementById: () => null, createElement: () => ({ style: {}, querySelector: () => null }) },
  setInterval: () => 0,
  gradeBet: (b) => ({ st: "win", profit: b.stake * (b.dec - 1) }),
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(readFileSync(new URL("../../cow-server.js", import.meta.url), "utf8"), sandbox);
const CowServer = window.CowServer;
check("client enabled with API base", CowServer.enabled === true);

// push: slip legs, bet log and mybook all carry the typed/board split
calls.length = 0;
await CowServer.pushSlip();
const put = calls.find((c) => c.method === "PUT" && c.url.endsWith("/api/slip"));
check("push sends slip PUT", !!put);
check("typed slip leg: my_book + typed_line 24.5 vs board_line 25.5",
  put.body.legs[0].my_book === true && put.body.legs[0].typed_line === 24.5 &&
  put.body.legs[0].board_line === 25.5 && put.body.legs[0].typed_odds === -115);
check("untyped slip leg: my_book false, typed_line null, board_line = line",
  put.body.legs[1].my_book === false && put.body.legs[1].typed_line === null &&
  put.body.legs[1].board_line === 7.5);
check("bet log pushed with my_book/board_line/typed_line",
  put.body.bets.length === 1 && put.body.bets[0].legs[0].my_book === true &&
  put.body.bets[0].legs[0].board_line === 25.5 && put.body.bets[0].legs[0].typed_line === 24.5);
check("mybook pushed (name/only/typed legs)",
  put.body.mybook.name === "Hard Rock" && put.body.mybook.only === true &&
  put.body.mybook.legs.p1.line === 24.5);
const resPut = calls.find((c) => c.method === "PUT" && c.url.endsWith("/api/results"));
check("settled results reported from bet log (1-0, +$55 on $25)",
  !!resPut && resPut.body.wins === 1 && resPut.body.losses === 0 &&
  resPut.body.profit === 55 && resPut.body.staked === 25);

// pull (newer server slip): legs/mybook replaced, bet log union-merged
slipResponse = { updated_at: 3000, slip: {
  legs: [{ lg: "nba", id: "p2", side: "under", line: 7.5, my_book: false, board_line: 7.5, typed_line: null }],
  stake: 10,
  bets: [
    { t: 111, stake: 25, dec: 3.2, legs: [
      { lg: "nba", id: "p1", side: "over", line: 24.5, my_book: true, board_line: 25.5, typed_line: 24.5 }] },
    { t: 222, stake: 10, dec: 2.0, legs: [
      { lg: "nba", id: "p2", side: "under", line: 7.5, my_book: false, board_line: 7.5, typed_line: null }] },
  ],
  mybook: { name: "Hard Rock", only: false, legs: { p9: { line: 3.5, odds: -110 } } },
} };
await CowServer.pullSlip();
const bets = JSON.parse(store.get("cow_bets"));
check("pull merges bet log by identity (no dup, other-device bet kept)",
  bets.length === 2 && bets[0].t === 111 && bets[1].t === 222);
check("pull backfills typed_line onto the matched bet",
  bets[0].legs[0].typed_line === 24.5 && bets[0].legs[0].board_line === 25.5);
check("newer pull replaces slip + mybook",
  JSON.parse(store.get("cow_slip"))[0].id === "p2" &&
  JSON.parse(store.get("cow_mybook")).legs.p9.line === 3.5);

// pull (older server slip, e.g. old client payload with no bets/mybook):
// local bet log and typed numbers must survive untouched
const betsBefore = store.get("cow_bets"), mbBefore = store.get("cow_mybook");
slipResponse = { updated_at: 500, slip: { legs: [], stake: 10 } };
await CowServer.pullSlip();
check("old-client payload pull leaves bet log + mybook intact",
  store.get("cow_bets") === betsBefore && store.get("cow_mybook") === mbBefore);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
