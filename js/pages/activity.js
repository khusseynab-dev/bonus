// Agent activity: Accounting fills each agent's deposits per period and their status.
// Accountants see only their team's countries; the results and dashboard are for the admin, heads and "See agent activity".
// The database (SQL v24) checks every rule again.
import { db, state, h, q, pageHead, toast, errText, modal, withBusy, exportExcel, fmtNum } from "../core.js";

// statuses come from the admin's list (SQL v25): [key, label, color, active]
let STATUS = [], ST = {};
const setStatuses = (list) => { STATUS = (list || []).map((x) => [x.key, x.label, x.color, x.active]); ST = Object.fromEntries(STATUS.map(([k, l, c]) => [k, { l, c }])); };
const stLabel = (k) => ST[k]?.l || k;
const stOptions = (cur) => STATUS.filter(([k, , , a]) => a || k === cur).map(([k, l]) => `<option value="${k}"${k === cur ? " selected" : ""}>${h(l)}</option>`).join("");
const START = "2026-05-01";   // the first month of Agent activity (history from the old sheet)
const ACTIVE = ["active", "activated", "working"], STOPPED = ["stopped", "stopped_not_showing", "block_admin", "blocked_security"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MON = MONTHS.map((m) => m.slice(0, 3));
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const monthName = (k) => `${MONTHS.at(+k.slice(5, 7) - 1)} ${k.slice(0, 4)}`;
const day = (d) => `${+d.slice(8, 10)} ${MON.at(+d.slice(5, 7) - 1)}`;
const addMonths = (k, n) => { const d = new Date(Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1 + n, 1)); return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); };
const usd = (n) => (n == null ? "–" : "$" + fmtNum(Math.round(n * 100) / 100, 2).replace(/\.00$/, ""));
const num = (n) => (n == null ? "" : String(+n));

function periods(month) {                       // 1-5, 6-10, 11-15, 16-20, 21-25, 26-end
  const y = +month.slice(0, 4), m = +month.slice(5, 7), last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [1, 6, 11, 16, 21, 26].map((s) => ({ start: iso(y, m, s), end: iso(y, m, s === 26 ? last : s + 4), label: `${s}–${s === 26 ? last : s + 4}` }));
}

let A;   // page state
export async function render(main, params, alive) {
  const me = await q(db.rpc("aa_me"));
  setStatuses(me.statuses);
  const today = me.today, thisMonth = today.slice(0, 8) + "01", lastMonth = addMonths(thisMonth, -1);
  A = { me, today, thisMonth, lastMonth, month: params.get("m") || thisMonth, tab: params.get("tab") || (me.viewer ? "dash" : "fill"),
    team: params.get("team") ?? (me.viewer ? "" : String(me.team_id ?? "")), rows: [], search: "", country: "", status: "", sort: "date", period: null, onlyEmpty: false };
  if (me.admin && !me.viewer) A.tab = "teams";
  if (!me.viewer && !me.team_id && !me.admin) {
    main.innerHTML = pageHead("Agent activity", "") + `<div class="card empty">Your accounting team is not set yet. Ask the admin to choose your team.</div>`;
    return;
  }
  A.history = (await q(db.rpc("aa_months"))).map((d) => d.slice(0, 10)).filter((d) => d !== thisMonth && d !== lastMonth);
  const tabs = me.viewer ? [["dash", "Dashboard"], ["fill", "Agents"], ...(me.admin ? [["teams", "Settings"]] : [])] : me.admin ? [["teams", "Settings"]] : [];
  const sub = me.admin && !me.viewer ? `Results are hidden for you: your <b>See agent activity</b> switch is off (Members → your account). You can still manage the Settings.` : me.viewer ? "Filled by Accounting · visible only to the admin, heads and people with “See agent activity”"
    : `You see only <b class="gold-t">${h(me.team)}</b> agents. Each month lists the agents who made their first deposit that month; they appear here by themselves.`;
  main.innerHTML = pageHead("Agent activity", sub) +
    (tabs.length ? `<div class="tabs" id="aaTabs" style="margin-bottom:14px">${tabs.map(([k, l]) => `<button data-t="${k}"${k === A.tab ? ' class="on"' : ""}>${l}</button>`).join("")}</div>` : "") +
    `<div id="aaBody"></div>`;
  main.querySelectorAll("#aaTabs [data-t]").forEach((b) => (b.onclick = () => { A.tab = b.dataset.t; main.querySelectorAll("#aaTabs [data-t]").forEach((x) => x.classList.toggle("on", x === b)); show(main); }));
  await show(main);
}

async function show(main) {
  const body = main.querySelector("#aaBody");
  body.innerHTML = `<div class="loading">Loading…</div>`;
  if (A.tab === "teams") return teams(body);
  await loadMonth();
  if (A.tab === "dash") return dash(body);
  fill(body);
}

async function loadMonth() {
  const team = A.team === "" ? null : +A.team;
  A.rows = await q(db.rpc("aa_month", { p_month: A.month, p_team: team }));
}

const canWrite = () => A.me.admin || (!A.me.viewer && (A.month === A.thisMonth || A.month === A.lastMonth));
const openCell = (r, p) => p.end < A.today && p.end >= r.fd_date;        // the period ended, and the agent had come
const total = (r) => Object.values(r.vals || {}).reduce((a, b) => a + +b, 0);
const countryName = (id) => state.lists.countryById?.[id]?.name || "–";
const teamName = (id) => A.me.teams.find((t) => t.id === id)?.name || "No team yet";

function monthBar() {
  const btn = (k, l) => `<button data-m="${k}"${k === A.month ? ' class="on"' : ""}>${l}</button>`;
  const fillTag = A.me.viewer ? "" : " · fill";
  return `<div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:12px"><div class="tabs" id="aaMonths" style="margin:0">
    ${btn(A.thisMonth, monthName(A.thisMonth) + fillTag)}${A.lastMonth >= START ? btn(A.lastMonth, monthName(A.lastMonth) + fillTag) : ""}</div>
    <select id="aaHist" style="width:auto"><option value="">📚 History (read only)…</option>${A.history.map((m) => `<option value="${m}"${m === A.month ? " selected" : ""}>${monthName(m)}</option>`).join("")}</select>
    ${A.me.viewer ? `<select id="aaTeam" style="width:auto"><option value="">All teams</option>${A.me.teams.map((t) => `<option value="${t.id}"${String(t.id) === A.team ? " selected" : ""}>${h(t.name)}</option>`).join("")}<option value="0"${A.team === "0" ? " selected" : ""}>No team yet</option></select>` : ""}</div>`;
}
function wireMonthBar(body, again) {
  body.querySelectorAll("#aaMonths [data-m]").forEach((b) => (b.onclick = async () => { A.month = b.dataset.m; A.period = null; await loadMonth(); again(body); }));
  body.querySelector("#aaHist").onchange = async (e) => { if (!e.target.value) return; A.month = e.target.value; A.period = null; await loadMonth(); again(body); };
  const t = body.querySelector("#aaTeam"); if (t) t.onchange = async () => { A.team = t.value; await loadMonth(); again(body); };
}

// ---------- the agents table (filling) ----------
function fill(body) {
  const P = periods(A.month), editable = canWrite();
  if (!A.period || !P.some((p) => p.start === A.period)) A.period = ([...P].reverse().find((p) => p.end < A.today) || P[0]).start;
  const sel = P.find((p) => p.start === A.period);
  const inSel = A.rows.filter((r) => openCell(r, sel)), done = inSel.filter((r) => r.vals?.[sel.start] != null).length;
  const hist = A.month !== A.thisMonth && A.month !== A.lastMonth;
  const note = hist ? `<b>${monthName(A.month)}</b> is in History: read only.`
    : sel.end >= A.today ? `<b>${sel.label} ${MON.at(+A.month.slice(5, 7) - 1)}</b> opens to fill on <b>${day(addDay(sel.end))}</b>.`
    : `Period <b>${sel.label} ${MON.at(+A.month.slice(5, 7) - 1)}</b> · ${A.rows.length} agents · <b id="aaDone">${done} filled</b>, <span id="aaLeft">${inSel.length - done} left</span>${editable ? " · saved as you type ✓" : ""}`;
  const window = A.me.viewer || A.lastMonth < START ? "" : `<br><span class="muted">You can fill this month and last month. ${monthName(A.lastMonth)} can be corrected until ${day(addDay(addMonths(A.thisMonth, 1), -1))}; then it moves to History.</span>`;
  body.innerHTML = monthBar() +
    `<div class="tabs" id="aaPer" style="margin-bottom:10px">${P.map((p) => `<button data-p="${p.start}"${p.start === A.period ? ' class="on"' : ""}>${p.end >= A.today ? "⏳ " : ""}${p.label} ${MON.at(+A.month.slice(5, 7) - 1)}</button>`).join("")}</div>
    <div class="aa-note">${note}${window}</div>
    <div class="row" style="gap:8px;flex-wrap:wrap;margin:12px 0">
      <input id="aaQ" placeholder="Search agent ID, name or manager" value="${h(A.search)}" style="width:260px">
      <select id="aaC" style="width:auto"><option value="">All countries</option>${[...new Set(A.rows.map((r) => r.country_id))].map((c) => `<option value="${c}"${String(c) === A.country ? " selected" : ""}>${h(countryName(c))}</option>`).join("")}</select>
      <select id="aaS" style="width:auto"><option value="">All statuses</option>${STATUS.filter(([k, , , a]) => a || A.rows.some((r) => r.status === k)).map(([k, l]) => `<option value="${k}"${k === A.status ? " selected" : ""}>${h(l)}</option>`).join("")}<option value="none"${A.status === "none" ? " selected" : ""}>No status yet</option></select>
      <label class="row" style="gap:6px;margin:0;text-transform:none;letter-spacing:0"><input type="checkbox" id="aaE"${A.onlyEmpty ? " checked" : ""} style="width:16px;height:16px"> Not filled in ${sel.label} (${inSel.length - done})</label>
      <select id="aaSort" style="width:auto">${[["date", "Sort: first deposit date"], ["name", "Sort: agent name"], ["country", "Sort: country"], ["manager", "Sort: sales manager"]].map(([k, l]) => `<option value="${k}"${k === A.sort ? " selected" : ""}>${l}</option>`).join("")}</select>
      <span style="flex:1"></span>
      ${editable && sel.end < A.today ? `<button class="btn ghost sm" id="aaPaste">Paste from Excel</button>` : ""}<button class="btn ghost sm" id="aaExp">Export Excel</button></div>
    <div class="card" style="padding:0"><div class="table-wrap"><table class="aa-t"><thead><tr><th>Agent ID</th><th>Agent</th><th>Country</th><th>Sales manager</th>${A.me.viewer ? "<th>Team</th>" : ""}<th>First deposit</th>
      ${P.map((p) => `<th class="n${p.start === A.period ? " aa-sel" : ""}">${p.label}</th>`).join("")}<th class="n">Month</th><th>Status</th></tr></thead><tbody id="aaRows"></tbody></table></div></div>`;
  const rowsHtml = () => {
    const s = A.search.toLowerCase();
    let L = A.rows.filter((r) => (!s || [r.player_id, r.agent, r.manager].some((x) => String(x || "").toLowerCase().includes(s)))
      && (!A.country || String(r.country_id) === A.country) && (!A.status || (A.status === "none" ? !r.status : r.status === A.status))
      && (!A.onlyEmpty || (openCell(r, sel) && r.vals?.[sel.start] == null)));
    const by = { date: (r) => r.fd_date + r.player_id, name: (r) => (r.agent || "~").toLowerCase(), country: (r) => countryName(r.country_id), manager: (r) => (r.manager || "~").toLowerCase() }[A.sort];
    L = L.sort((a, b) => by(a).localeCompare(by(b)));
    return L.map((r) => `<tr data-p="${h(r.player_id)}"><td>${h(r.player_id)}</td><td>${h(r.agent || "–")}${r.fd_date >= addDay(A.today, -3) ? ` <span class="aa-new">new</span>` : ""}</td><td>${h(countryName(r.country_id))}</td>
      <td>${h(r.manager || "–")}</td>${A.me.viewer ? `<td class="muted">${h(teamName(r.team_id))}</td>` : ""}<td>${day(r.fd_date)}</td>
      ${P.map((p) => { const v = r.vals?.[p.start];
        if (p.end < r.fd_date) return `<td class="n muted">—</td>`;
        if (editable && openCell(r, p)) return `<td class="n${p.start === A.period ? " aa-sel" : ""}"><input class="aa-in" data-per="${p.start}" inputmode="decimal" value="${num(v)}"></td>`;
        return `<td class="n${p.start === A.period ? " aa-sel" : ""}">${v == null ? (p.end >= A.today ? "" : '<span class="muted">·</span>') : fmtNum(+v, 2).replace(/\.00$/, "")}</td>`; }).join("")}
      <td class="n"><b>${fmtNum(total(r), 2).replace(/\.00$/, "")}</b></td>
      <td>${editable ? `<select class="aa-st"><option value="">Choose status</option>${stOptions(r.status)}</select>`
        : r.status ? `<span style="color:${ST[r.status]?.c || "inherit"}">● ${h(stLabel(r.status))}</span>` : '<span class="muted">–</span>'}</td></tr>`).join("")
      || `<tr><td colspan="20" class="empty">${A.rows.length ? "Nothing matches." : "No agents this month yet. They appear here by themselves after their first deposit."}</td></tr>`;
  };
  const tb = body.querySelector("#aaRows");
  const draw = () => { tb.innerHTML = rowsHtml(); wireRows(); };
  const wireRows = () => {
    tb.querySelectorAll(".aa-in").forEach((i) => {
      i.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); const all = [...tb.querySelectorAll(`.aa-in[data-per="${i.dataset.per}"]`)]; all[all.indexOf(i) + 1]?.focus(); } });
      i.addEventListener("change", async () => {
        const r = A.rows.find((x) => x.player_id === i.closest("tr").dataset.p), raw = i.value.trim().replace(",", ".");
        const v = raw === "" ? null : +raw;
        if (raw !== "" && !(v >= 0 && v <= 1e7)) { i.classList.add("bad"); toast("Enter a number, e.g. 49.5"); return; }
        i.classList.remove("bad");
        const { error } = await db.rpc("aa_set", { p_player: r.player_id, p_period: i.dataset.per, p_deposit: v });
        if (error) { toast(errText(error)); i.value = num(r.vals?.[i.dataset.per]); return; }
        r.vals = { ...(r.vals || {}) }; if (v == null) delete r.vals[i.dataset.per]; else r.vals[i.dataset.per] = v;
        i.classList.add("ok"); setTimeout(() => i.classList.remove("ok"), 900);
        i.closest("tr").querySelector("td.n b").textContent = fmtNum(total(r), 2).replace(/\.00$/, "");
        const d = inSel.filter((x) => x.vals?.[sel.start] != null).length;
        if (body.querySelector("#aaDone")) { body.querySelector("#aaDone").textContent = `${d} filled`; body.querySelector("#aaLeft").textContent = `${inSel.length - d} left`; }
      });
    });
    tb.querySelectorAll(".aa-st").forEach((s) => (s.onchange = async () => {
      const r = A.rows.find((x) => x.player_id === s.closest("tr").dataset.p);
      const { error } = await db.rpc("aa_set_status", { p_player: r.player_id, p_status: s.value || null });
      if (error) { toast(errText(error)); s.value = r.status || ""; return; }
      r.status = s.value || null; toast("Status saved ✓");
    }));
  };
  draw();
  wireMonthBar(body, fill);
  body.querySelectorAll("#aaPer [data-p]").forEach((b) => (b.onclick = () => { A.period = b.dataset.p; fill(body); }));
  body.querySelector("#aaQ").oninput = (e) => { A.search = e.target.value; draw(); };
  body.querySelector("#aaC").onchange = (e) => { A.country = e.target.value; draw(); };
  body.querySelector("#aaS").onchange = (e) => { A.status = e.target.value; draw(); };
  body.querySelector("#aaE").onchange = (e) => { A.onlyEmpty = e.target.checked; draw(); };
  body.querySelector("#aaSort").onchange = (e) => { A.sort = e.target.value; draw(); };
  body.querySelector("#aaExp").onclick = () => exportExcel(`hive-agent-activity-${A.month.slice(0, 7)}.xlsx`, { [monthName(A.month)]: A.rows.map((r) => ({
    "Agent ID": r.player_id, Agent: r.agent || "", Country: countryName(r.country_id), "Sales manager": r.manager || "", ...(A.me.viewer ? { Team: teamName(r.team_id) } : {}),
    "First deposit": r.fd_date, ...Object.fromEntries(P.map((p) => [p.label, r.vals?.[p.start] ?? ""])), Month: total(r), Status: r.status ? stLabel(r.status) : "" })) });
  body.querySelector("#aaPaste")?.addEventListener("click", () => paste(body, sel));
}
function addDay(d, n = 1) { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }

// paste "Agent ID <tab> deposit [<tab> status]" lines from Excel into the chosen period
function paste(body, sel) {
  const { el, close } = modal(`Paste deposits · ${sel.label} ${MON.at(+A.month.slice(5, 7) - 1)}`, `<p class="muted" style="margin-top:0">Copy two columns from Excel: <b>Agent ID</b> and <b>deposit</b> (a third column with the status is optional) and paste them here.</p>
    <textarea id="aaP" rows="10" placeholder="1391095881\t50\n1391478833\t0\tActive"></textarea><div id="aaPv" class="muted" style="margin-top:8px"></div>
    <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" id="aaPGo" disabled>Save</button></div>`);
  const ta = el.querySelector("#aaP"), pv = el.querySelector("#aaPv"), go = el.querySelector("#aaPGo");
  let items = [];
  const norm = (t) => String(t || "").toLowerCase().replace(/[^a-z]/g, "");
  const ALIAS = { notvervideo: "no_video", novideo: "no_video", notonreddy: "not_on_reddy", working: "working", workingatleastthelastdays: "working" };
  const stOf = (t) => { const v = norm(t); if (!v) return undefined;
    return STATUS.find(([k, l, , a]) => a && (norm(l) === v || norm(k) === v))?.[0] ?? ALIAS[v] ?? null; };
  ta.oninput = () => {
    const bad = [];
    items = ta.value.split(/\r?\n/).map((l) => l.split(/\t|;|,(?=\s*\d)/).map((x) => x.trim())).filter((c) => c[0]).map((c) => {
      const pid = c[0].replace(/\D/g, ""), r = A.rows.find((x) => x.player_id === pid), dep = c[1] === undefined || c[1] === "" ? null : +String(c[1]).replace(/[$\s]/g, "").replace(",", ".");
      const st = stOf(c[2]);
      if (!r) bad.push(`${pid || c[0]}: not in this list`); else if (!openCell(r, sel)) bad.push(`${pid}: came after this period`);
      else if (dep != null && !(dep >= 0)) bad.push(`${pid}: “${c[1]}” is not a number`); else if (st === null) bad.push(`${pid}: status “${c[2]}” unknown`);
      else return { r, dep, st };
      return null;
    }).filter(Boolean);
    pv.innerHTML = `${items.length} rows ready${bad.length ? ` · <span class="msg warn">${bad.length} skipped: ${h(bad.slice(0, 5).join(" · "))}${bad.length > 5 ? " …" : ""}</span>` : ""}`;
    go.disabled = !items.length; go.textContent = items.length ? `Save ${items.length}` : "Save";
  };
  go.onclick = () => withBusy(go, async () => {
    let n = 0; const errs = [];
    for (const it of items) {
      pv.textContent = `Saving ${n + errs.length + 1} of ${items.length}…`;
      const a = await db.rpc("aa_set", { p_player: it.r.player_id, p_period: sel.start, p_deposit: it.dep });
      if (a.error) { errs.push(`${it.r.player_id}: ${errText(a.error)}`); continue; }
      if (it.st) { const b = await db.rpc("aa_set_status", { p_player: it.r.player_id, p_status: it.st }); if (b.error) errs.push(`${it.r.player_id}: ${errText(b.error)}`); }
      n++;
    }
    close(); toast(errs.length ? `${n} saved · ${errs.length} not saved: ${errs[0]}` : `${n} saved ✓`);
    await loadMonth(); fill(body);
  });
}

// ---------- dashboard (admin, heads, "See agent activity") ----------
function dash(body) {
  const P = periods(A.month), R = A.rows;
  const sum = (rs, p) => rs.reduce((a, r) => a + (+r.vals?.[p.start] || 0), 0);
  const filled = (p) => R.some((r) => r.vals?.[p.start] != null);
  const lastP = [...P].reverse().find(filled);
  const zero = lastP ? R.filter((r) => openCell(r, lastP) && r.vals?.[lastP.start] != null && +r.vals[lastP.start] === 0).length : 0;
  const month = R.reduce((a, r) => a + total(r), 0), cnt = (k) => R.filter((r) => r.status === k).length;
  const act = R.filter((r) => ACTIVE.includes(r.status)).length;
  const maxP = Math.max(1, ...P.map((p) => sum(R, p)));
  const group = (key) => Object.values(R.reduce((m, r) => { const k = key(r) || "–"; (m[k] ||= { k, rs: [] }).rs.push(r); return m; }, {})).sort((a, b) => b.rs.reduce((s, r) => s + total(r), 0) - a.rs.reduce((s, r) => s + total(r), 0));
  const tbl = (title, key) => `<div class="card" style="margin-top:14px"><h3 style="margin:0 0 10px">${title}</h3><div class="table-wrap"><table><thead><tr><th>${title.replace("By ", "")}</th><th class="n">Agents</th><th class="n">Active</th><th class="n">Stopped</th><th class="n">Deposits this month</th>${lastP ? `<th class="n">0 in ${lastP.label}</th>` : ""}</tr></thead><tbody>
    ${group(key).map((g) => `<tr><td>${h(g.k)}</td><td class="n">${g.rs.length}</td><td class="n">${g.rs.filter((r) => ACTIVE.includes(r.status)).length}</td><td class="n">${g.rs.filter((r) => STOPPED.includes(r.status)).length}</td><td class="n gold-t">${usd(g.rs.reduce((s, r) => s + total(r), 0))}</td>${lastP ? `<td class="n">${g.rs.filter((r) => openCell(r, lastP) && r.vals?.[lastP.start] != null && +r.vals[lastP.start] === 0).length}</td>` : ""}</tr>`).join("") || `<tr><td colspan="6" class="empty">No agents.</td></tr>`}</tbody></table></div></div>`;
  body.innerHTML = monthBar() + `<div class="aa-kpis">
      <div class="kpi"><span>Agents this month</span><b>${R.length}</b></div><div class="kpi"><span>Deposits this month</span><b class="gold-t">${usd(month)}</b></div>
      <div class="kpi"><span>Active, Activated, Working</span><b>${act}${R.length ? ` · ${Math.round(act * 100 / R.length)}%` : ""}</b></div>
      <div class="kpi"><span>Stopped or blocked</span><b>${R.filter((r) => STOPPED.includes(r.status)).length}</b></div><div class="kpi"><span>0 deposits ${lastP ? "in " + lastP.label : "last period"}</span><b class="${zero ? "aa-red" : ""}">${zero}</b></div></div>
    <div class="aa-grid"><div class="card"><h3 style="margin:0 0 10px">Deposits per period</h3><table><tbody>${P.map((p) => `<tr><td style="width:90px">${p.label} ${MON.at(+A.month.slice(5, 7) - 1)}</td>
        ${filled(p) ? `<td style="width:60%"><div class="aa-bar" style="width:${Math.max(2, sum(R, p) * 100 / maxP)}%"></div></td><td class="n">${usd(sum(R, p))}</td>` : `<td colspan="2" class="muted">${p.end >= A.today ? "not ended yet" : "not filled yet"}</td>`}</tr>`).join("")}</tbody></table></div>
      <div class="card"><h3 style="margin:0 0 10px">Status of agents</h3><table><tbody>${STATUS.filter(([k, , , a]) => a || cnt(k)).map(([k, l, c]) => `<tr><td style="color:${c}">● ${h(l)}</td><td class="n">${cnt(k)}</td></tr>`).join("")}<tr><td class="muted">● No status yet</td><td class="n">${R.filter((r) => !r.status).length}</td></tr></tbody></table></div></div>
    ${tbl("By sales manager", (r) => r.manager)}${A.team === "" ? tbl("By accounting team", (r) => teamName(r.team_id)) : ""}`;
  wireMonthBar(body, dash);
}

// ---------- accounting teams (admin) ----------
async function teams(body) {
  const S = await q(db.rpc("aa_setup")), T = A.me.teams;
  const opts = (sel, none) => `<option value="">${none}</option>${T.map((t) => `<option value="${t.id}"${t.id === sel ? " selected" : ""}>${h(t.name)}</option>`).join("")}`;
  body.innerHTML = `<div class="card"><h3 style="margin:0 0 6px">Statuses</h3><p class="muted" style="margin:0 0 10px;font-size:13px">The statuses accountants choose from. Rename one by editing its name. A removed status that agents already have is only hidden: their results keep it.</p>
    <table><tbody id="aaStl"></tbody></table>
    <div class="row" style="gap:8px;margin-top:10px"><input id="aaStNew" placeholder="New status, e.g. On hold" style="width:260px"><input type="color" id="aaStCol" value="#9a9a9a" style="width:44px;padding:2px"><button class="btn sm" id="aaStAdd">+ Add status</button></div></div>
    <div class="card" style="margin-top:14px"><h3 style="margin:0 0 6px">Accountants</h3><p class="muted" style="margin:0 0 10px;font-size:13px">People with the <b>Accounting</b> access level (set in Members). Choose the team each one fills.</p>
    ${S.accountants.length ? `<table><tbody>${S.accountants.map((a) => `<tr><td>${h(a.name || a.email)}</td><td class="muted">${h(a.email)}</td><td><select data-acc="${a.id}">${opts(a.team_id, "Choose team…")}</select></td></tr>`).join("")}</tbody></table>`
      : `<div class="muted">Nobody has the Accounting access level yet. Approve their account in Members and choose “Accounting” as the access level.</div>`}</div>
    <div class="card" style="margin-top:14px"><h3 style="margin:0 0 6px">Which accounting team fills each country</h3><p class="muted" style="margin:0 0 10px;font-size:13px">Countries follow their region at the start. Agents from a country with no team are seen only by you, under “No team yet”.</p>
    <table><thead><tr><th>Country</th><th>Hive region</th><th>Accounting team</th></tr></thead><tbody>${S.countries.map((c) => `<tr><td>${h(c.name)}</td><td class="muted">${h(c.region || "–")}</td><td><select data-ctry="${c.id}"${c.team_id ? "" : ' class="aa-none"'}>${opts(c.team_id, "Not chosen yet")}</select></td></tr>`).join("")}</tbody></table></div>`;
  const reloadSt = async () => { A.me = await q(db.rpc("aa_me")); setStatuses(A.me.statuses); drawSt(); };
  const drawSt = () => {
    const tb = body.querySelector("#aaStl");
    tb.innerHTML = STATUS.map(([k, l, c, a], i) => `<tr data-k="${k}"${a ? "" : ' style="opacity:.5"'}><td style="width:40px"><input type="color" class="aa-sc" value="${c}" style="width:36px;padding:2px"></td>
      <td><input class="aa-sl" value="${h(l)}" style="width:300px"></td><td class="muted">${a ? "" : "hidden"}</td>
      <td style="text-align:right;white-space:nowrap">${i ? '<button class="btn ghost sm aa-up" title="Move up">↑</button> ' : ""}${a ? '<button class="btn ghost sm aa-rm">Remove</button>' : '<button class="btn ghost sm aa-back">Show again</button>'}</td></tr>`).join("");
    const save = async (tr, extra = {}) => { const k = tr.dataset.k, i = STATUS.findIndex((x) => x[0] === k);
      const { error } = await db.rpc("aa_save_status", { p_key: k, p_label: tr.querySelector(".aa-sl").value, p_color: tr.querySelector(".aa-sc").value, p_sort: extra.sort ?? i + 1 });
      if (error) toast(errText(error)); else { toast("Saved ✓"); await reloadSt(); } };
    tb.querySelectorAll("tr").forEach((tr) => {
      tr.querySelector(".aa-sl").onchange = () => save(tr);
      tr.querySelector(".aa-sc").onchange = () => save(tr);
      tr.querySelector(".aa-back")?.addEventListener("click", () => save(tr));
      tr.querySelector(".aa-rm")?.addEventListener("click", async () => {
        const { data, error } = await db.rpc("aa_remove_status", { p_key: tr.dataset.k });
        if (error) return toast(errText(error));
        toast(data === "hidden" ? "Hidden: agents who have it keep it ✓" : "Removed ✓"); await reloadSt(); });
      tr.querySelector(".aa-up")?.addEventListener("click", async () => {   // swap with the one above
        const i = STATUS.findIndex((x) => x[0] === tr.dataset.k), up = tb.children[i - 1];
        for (const [row, sort] of [[tr, i], [up, i + 1]]) { const { error } = await db.rpc("aa_save_status", { p_key: row.dataset.k, p_label: row.querySelector(".aa-sl").value, p_color: row.querySelector(".aa-sc").value, p_sort: sort }); if (error) return toast(errText(error)); }
        await reloadSt(); });
    });
  };
  drawSt();
  body.querySelector("#aaStAdd").onclick = async () => {
    const n = body.querySelector("#aaStNew"); if (!n.value.trim()) return toast("Write the status name");
    const { error } = await db.rpc("aa_save_status", { p_key: null, p_label: n.value, p_color: body.querySelector("#aaStCol").value, p_sort: null });
    if (error) return toast(errText(error)); n.value = ""; toast("Added ✓"); await reloadSt(); };
  body.querySelectorAll("[data-acc]").forEach((s) => (s.onchange = async () => {
    const { error } = await db.rpc("aa_set_accountant", { p_member: s.dataset.acc, p_team: +s.value || null });
    toast(error ? errText(error) : "Saved ✓");
  }));
  body.querySelectorAll("[data-ctry]").forEach((s) => (s.onchange = async () => {
    const { error } = await db.rpc("aa_set_country_team", { p_country: +s.dataset.ctry, p_team: +s.value || null });
    if (error) return toast(errText(error));
    s.classList.toggle("aa-none", !s.value); toast("Saved ✓");
  }));
}
