/* Cow Props server client — accounts, slip + bet-log sync, shared cards, leaderboard, alerts.
   The bet log (cow_bets) and typed my-book numbers (cow_mybook) ride inside the
   slip payload JSON ({legs,stake,bets,mybook}); every synced leg carries
   my_book/board_line/typed_line/typed_odds explicitly, so a number typed at
   your book is never confused with the board line on another device.
   Graceful fallback: with no COW_API_BASE (or server unreachable) this is a no-op
   and the static app behaves exactly as before. */
(function () {
  var BASE = (window.COW_API_BASE || "").replace(/\/$/, "");
  var TOKEN_KEY = "cow_server_token", USER_KEY = "cow_server_user", SYNC_KEY = "cow_slip_synced";
  function token() { try { return localStorage.getItem(TOKEN_KEY); } catch (e) { return null; } }
  function username() { try { return localStorage.getItem(USER_KEY); } catch (e) { return null; } }

  async function api(path, opts) {
    if (!BASE) throw new Error("server not configured");
    opts = opts || {};
    var headers = { "Content-Type": "application/json" };
    if (token()) headers.Authorization = "Bearer " + token();
    var res = await fetch(BASE + path, {
      method: opts.method || "GET", headers: headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
    var data = null; try { data = await res.json(); } catch (e) {}
    if (!res.ok) throw new Error((data && data.error) || ("server " + res.status));
    return data;
  }


  function readJSON(key, fallback) {
    try { var v = JSON.parse(localStorage.getItem(key) || "null"); return v == null ? fallback : v; }
    catch (e) { return fallback; }
  }
  function mybook() {
    var o = readJSON("cow_mybook", {});
    return { name: o.name || "Hard Rock", only: !!o.only, legs: o.legs || {} };
  }
  function boardLine(leg) {
    try {
      var props = ((window.PROP_DATA || {}).lg || {})[leg.lg].props || [];
      for (var i = 0; i < props.length; i++) if (props[i].id === leg.id) return props[i].line;
    } catch (e) {}
    return leg.board_line != null ? leg.board_line : null;
  }
  // Stamp a slip/bet leg with where its number came from. leg.line itself is
  // never changed: typed_line is your book's number, board_line the posted one.
  function enrichLeg(leg, mb) {
    var out = {}, k;
    for (k in leg) out[k] = leg[k];
    var typed = mb.legs[leg.id];
    var hasTyped = !!(typed && typed.line != null);
    out.my_book = leg.my_book === true || hasTyped;
    out.typed_line = hasTyped ? +typed.line
      : leg.typed_line != null ? leg.typed_line
      : out.my_book && leg.line != null ? leg.line : null;
    out.typed_odds = typed && typed.odds != null ? +typed.odds
      : leg.typed_odds != null ? leg.typed_odds : null;
    var bl = boardLine(leg);
    out.board_line = bl != null ? bl : (!out.my_book && leg.line != null ? leg.line : null);
    return out;
  }
  function enrichBets(bets, mb) {
    return (Array.isArray(bets) ? bets : []).map(function (b) {
      return { t: b.t, stake: b.stake, dec: b.dec,
               legs: (b.legs || []).map(function (l) { return enrichLeg(l, mb); }) };
    });
  }
  function betKey(b) {
    return [b.t, b.stake, b.dec].join("|") + "|" +
      (b.legs || []).map(function (l) { return [l.lg, l.id, l.side, l.line].join(":"); }).join(",");
  }
  // Union by bet identity (remote fields win on a match, so my_book/board_line
  // backfill onto bets logged before this sync existed); nothing is dropped.
  function mergeBets(local, remote) {
    var byKey = {}, order = [];
    (local || []).concat(remote || []).forEach(function (b) {
      if (!b || !Array.isArray(b.legs)) return;
      var k = betKey(b);
      if (!(k in byKey)) order.push(k);
      byKey[k] = byKey[k] ? Object.assign({}, byKey[k], b) : b;
    });
    return order.map(function (k) { return byKey[k]; })
      .sort(function (a, b) { return (a.t || 0) - (b.t || 0); });
  }
  // Settled summary for the friends leaderboard, graded by the app itself
  // (gradeBet in app.js, final box scores only). Null when nothing is settled
  // or grading is unavailable, so we never report zeros over real results.
  function settledResults(bets) {
    if (typeof gradeBet !== "function" || !bets.length) return null;
    var wins = 0, losses = 0, pushes = 0, profit = 0, staked = 0;
    bets.forEach(function (b) {
      var r; try { r = gradeBet(b); } catch (e) { return; }
      if (r.st === "win") { wins++; profit += r.profit; staked += b.stake; }
      else if (r.st === "loss") { losses++; profit += r.profit; staked += b.stake; }
      else if (r.st === "void") pushes++;
    });
    if (!wins && !losses && !pushes) return null;
    return { wins: wins, losses: losses, pushes: pushes,
             profit: Math.round(profit * 100) / 100, staked: staked };
  }

  var CowServer = {
    enabled: !!BASE,
    username: username,
    async register(u, p) { return api("/api/register", { method: "POST", body: { username: u, password: p } }); },
    async login(u, p) {
      var d = await api("/api/login", { method: "POST", body: { username: u, password: p } });
      try { localStorage.setItem(TOKEN_KEY, d.token); localStorage.setItem(USER_KEY, d.username); } catch (e) {}
      await CowServer.pullSlip();
      return d;
    },
    logout() { try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); } catch (e) {} renderAccount(); },
    async pullSlip() {
      if (!token()) return;
      var d = await api("/api/slip");
      if (!d.slip) return;
      var localAt = 0; try { localAt = +localStorage.getItem(SYNC_KEY) || 0; } catch (e) {}
      var newer = d.updated_at > localAt;
      try {
        // Bet log always merges (union), even when the slip itself is not
        // newer, so bets logged on another device are never lost or reverted.
        if (Array.isArray(d.slip.bets)) {
          var merged = mergeBets(readJSON("cow_bets", []), d.slip.bets);
          localStorage.setItem("cow_bets", JSON.stringify(merged));
        }
        if (newer) {
          localStorage.setItem("cow_slip", JSON.stringify(d.slip.legs || []));
          if (d.slip.stake) localStorage.setItem("cow_stake", d.slip.stake);
          if (d.slip.mybook) localStorage.setItem("cow_mybook", JSON.stringify(d.slip.mybook));
          localStorage.setItem(SYNC_KEY, d.updated_at);
        } else if (d.slip.mybook) {
          // Slip not newer: keep local typed numbers, fill in any we lack.
          var local = mybook(), remote = d.slip.mybook, changed = false;
          Object.keys(remote.legs || {}).forEach(function (id) {
            if (!local.legs[id]) { local.legs[id] = remote.legs[id]; changed = true; }
          });
          if (changed) localStorage.setItem("cow_mybook", JSON.stringify(local));
        }
      } catch (e) {}
      // In-memory SLIP/BETS/MB refresh on next page load (existing behaviour).
    },
    async pushSlip() {
      if (!token()) return;
      var mb = mybook();
      var legs = readJSON("cow_slip", []).map(function (l) { return enrichLeg(l, mb); });
      var stake = 10; try { stake = +localStorage.getItem("cow_stake") || 10; } catch (e) {}
      var bets = enrichBets(readJSON("cow_bets", []), mb);
      var payload = { legs: legs, stake: stake, bets: bets, mybook: mb };
      // Stay under the server cap: trim the oldest bets from the SYNC COPY
      // only (local log is untouched) rather than failing the whole push.
      while (bets.length && JSON.stringify(payload).length > 58000) {
        bets = bets.slice(Math.ceil(bets.length / 10));
        payload.bets = bets;
      }
      var d = await api("/api/slip", { method: "PUT", body: payload });
      try { localStorage.setItem(SYNC_KEY, d.updated_at); } catch (e) {}
      var agg = settledResults(readJSON("cow_bets", []));
      if (agg) await CowServer.reportResults(agg).catch(function () {});
    },
    async shareCard(title, payload) { return api("/api/cards", { method: "POST", body: { title: title, payload: payload } }); },
    async sharedCards() { return (await api("/api/cards")).cards; },
    async leaderboard() { return (await api("/api/leaderboard")).leaderboard; },
    // r: {wins,losses,pushes,profit,staked} and optionally bets/mybook, which
    // the server stores in the slip JSON. With no r, derive from the bet log.
    async reportResults(r) {
      if (!r) r = settledResults(readJSON("cow_bets", []));
      if (!r) return null;
      return api("/api/results", { method: "PUT", body: r });
    },
    async alerts(since) { return (await api("/api/alerts?since=" + (since || 0))).alerts; },
  };
  window.CowServer = CowServer;
  if (!BASE) return; // static mode: nothing else runs, app untouched

  // Sync: push when the slip, bet log or typed my-book numbers change
  // (checked on an interval; cheap). Snapshot starts at the current state so
  // a fresh page load never pushes stale local data over a newer server slip
  // before the initial pull lands.
  function syncSnapshot() {
    try {
      return [localStorage.getItem("cow_slip"), localStorage.getItem("cow_bets"),
              localStorage.getItem("cow_mybook"), localStorage.getItem("cow_stake")].join("\n");
    } catch (e) { return null; }
  }
  var lastSync = syncSnapshot();
  setInterval(function () {
    if (!token()) return;
    var cur = syncSnapshot();
    if (cur !== null && cur !== lastSync) { lastSync = cur; CowServer.pushSlip().catch(function () {}); }
  }, 5000);
  CowServer.pullSlip().catch(function () {});

  // Minimal account panel appended to the slip drawer.
  function renderAccount() {
    var host = document.getElementById("slipwrap") || document.body;
    var old = document.getElementById("cow-account"); if (old) old.remove();
    var box = document.createElement("div");
    box.id = "cow-account";
    box.style.cssText = "padding:12px;border-top:1px solid rgba(255,255,255,.12);font-size:14px";
    if (username()) {
      box.innerHTML = "<b>" + username() + "</b> · slip syncing <button id='cow-logout' class='chip'>Log out</button>" +
        "<div id='cow-board' style='margin-top:8px'></div>";
      host.appendChild(box);
      box.querySelector("#cow-logout").onclick = function () { CowServer.logout(); };
      CowServer.leaderboard().then(function (rows) {
        var el = document.getElementById("cow-board"); if (!el) return;
        el.innerHTML = "<b>Friends leaderboard</b>" + (rows.length
          ? rows.map(function (r, i) { return "<div>" + (i + 1) + ". " + r.username + " · " + r.wins + "-" + r.losses + " · " + (r.profit >= 0 ? "+" : "−") + "$" + Math.abs(r.profit).toFixed(2) + "</div>"; }).join("")
          : "<div>No settled results yet.</div>");
      }).catch(function () {});
    } else {
      box.innerHTML = "<b>Friends account</b><div style='display:flex;gap:6px;margin-top:8px;flex-wrap:wrap'>" +
        "<input id='cow-user' placeholder='username' autocomplete='username' style='flex:1;min-width:110px'>" +
        "<input id='cow-pass' type='password' placeholder='password / PIN' autocomplete='current-password' style='flex:1;min-width:110px'>" +
        "<button id='cow-login' class='chip on'>Log in</button><button id='cow-register' class='chip'>Create</button></div>" +
        "<div id='cow-acct-msg' style='margin-top:6px;opacity:.8'></div>";
      host.appendChild(box);
      var msg = function (t) { box.querySelector("#cow-acct-msg").textContent = t; };
      var creds = function () { return [box.querySelector("#cow-user").value.trim(), box.querySelector("#cow-pass").value]; };
      box.querySelector("#cow-login").onclick = function () { var c = creds(); CowServer.login(c[0], c[1]).then(renderAccount).catch(function (e) { msg(e.message); }); };
      box.querySelector("#cow-register").onclick = function () {
        var c = creds();
        CowServer.register(c[0], c[1]).then(function () { return CowServer.login(c[0], c[1]); })
          .then(renderAccount).catch(function (e) { msg(e.message); });
      };
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", renderAccount);
  else renderAccount();
})();
