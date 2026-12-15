/* Cow Props server client — accounts, slip sync, shared cards, leaderboard, alerts.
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
      var localAt = 0; try { localAt = +localStorage.getItem(SYNC_KEY) || 0; } catch (e) {}
      if (d.slip && d.updated_at > localAt) {
        try {
          localStorage.setItem("cow_slip", JSON.stringify(d.slip.legs || []));
          if (d.slip.stake) localStorage.setItem("cow_stake", d.slip.stake);
          localStorage.setItem(SYNC_KEY, d.updated_at);
        } catch (e) {}
        if (window.renderSlip) { /* app re-reads on next render; reload keeps it simple and correct */ }
      }
    },
    async pushSlip() {
      if (!token()) return;
      var legs = [], stake = 10;
      try { legs = JSON.parse(localStorage.getItem("cow_slip") || "[]"); stake = +localStorage.getItem("cow_stake") || 10; } catch (e) {}
      var d = await api("/api/slip", { method: "PUT", body: { legs: legs, stake: stake } });
      try { localStorage.setItem(SYNC_KEY, d.updated_at); } catch (e) {}
    },
    async shareCard(title, payload) { return api("/api/cards", { method: "POST", body: { title: title, payload: payload } }); },
    async sharedCards() { return (await api("/api/cards")).cards; },
    async leaderboard() { return (await api("/api/leaderboard")).leaderboard; },
    async reportResults(r) { return api("/api/results", { method: "PUT", body: r }); },
    async alerts(since) { return (await api("/api/alerts?since=" + (since || 0))).alerts; },
  };
  window.CowServer = CowServer;
  if (!BASE) return; // static mode: nothing else runs, app untouched

  // Slip sync: push when the local slip changes (checked on an interval; cheap).
  var lastSlip = null;
  setInterval(function () {
    if (!token()) return;
    var cur = null; try { cur = localStorage.getItem("cow_slip"); } catch (e) {}
    if (cur !== null && cur !== lastSlip) { lastSlip = cur; CowServer.pushSlip().catch(function () {}); }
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
