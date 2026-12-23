// Shared helpers for The Hive app pages.
const cfg = window.HIVE_CONFIG || {};
export const db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

export const state = {
  user: null,        // auth user
  member: null,      // members row (+ employee, group)
  lists: {},         // lookup lists
};

// ---------- HTML ----------
export const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const initials = (name) => String(name || "?").replace(/[._]/g, " ").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
export const fmtNum = (n, d = 0) => (n == null || isNaN(n) ? "–" : Number(n).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));
export const fmtUsd = (n) => (n == null || isNaN(n) ? "–" : "$" + fmtNum(n, 0));
export const fmtDate = (d) => { if (!d) return "–"; const [y, m, dd] = String(d).slice(0, 10).split("-"); return `${dd}/${m}/${y}`; };
export const fmtDateTime = (ts) => { const d = new Date(ts); return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()} ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`; };

// Show every date box as dd/mm/yyyy, whatever the browser language.
// The real <input type="date"> stays (hidden behind a calendar button) so pages still read ISO values.
function enhanceDate(inp) {
  if (inp.dataset.dmy) return; inp.dataset.dmy = "1";
  const wrap = document.createElement("span"); wrap.className = "dmy-wrap";
  const txt = document.createElement("input"); txt.type = "text"; txt.placeholder = "dd/mm/yyyy"; txt.inputMode = "numeric"; txt.className = "dmy";
  if (inp.readOnly || inp.disabled) txt.disabled = true;
  const btn = document.createElement("button"); btn.type = "button"; btn.className = "dmy-btn"; btn.textContent = "📅"; btn.title = "Pick a date";
  inp.parentNode.insertBefore(wrap, inp); wrap.append(txt, btn, inp);
  const show = () => (txt.value = inp.value ? fmtDate(inp.value) : "");
  show();
  inp.addEventListener("change", show); inp.addEventListener("input", show);
  btn.onclick = () => { try { inp.showPicker(); } catch { inp.focus(); } };
  txt.addEventListener("change", () => {
    const m = txt.value.trim().match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/);
    if (!txt.value.trim()) inp.value = "";
    else if (m && +m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31) inp.value = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    else { txt.classList.add("bad"); setTimeout(() => txt.classList.remove("bad"), 1500); show(); return; }
    show(); inp.dispatchEvent(new Event("input", { bubbles: true })); inp.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
new MutationObserver(() => document.querySelectorAll('input[type=date]:not([data-dmy])').forEach(enhanceDate)).observe(document.documentElement, { childList: true, subtree: true });
export const monthKey = (d) => String(d).slice(0, 7);
export const monthLabel = (k) => { const [y, m] = k.split("-"); return new Date(+y, +m - 1, 1).toLocaleDateString("en-GB", { month: "short", year: "2-digit" }); };

// Today in Moscow time, matching the database rule
export function today() {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  return p; // YYYY-MM-DD
}
export const addDays = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const monthStart = (iso) => iso.slice(0, 8) + "01";

// ---------- roles ----------
export const ROLE_LABEL = { employee: "Sales manager", group_lead: "Group lead", team_lead: "Team lead", reporter: "Data reporter", head: "Head", admin: "Admin", accounting: "Accounting" };
export const role = () => state.member?.role;
// What people see: the job title if set, else the role name
export const titleOf = (m) => (m && (state.lists.jobTitleById?.[m.title_id]?.name || ROLE_LABEL[m.role])) || "";
export const isAdmin = () => role() === "admin";
export const isAccounting = () => role() === "accounting";
export const seesActivity = () => hasPermSafe("see_agent_activity");   // a switch for everyone, admins included (SQL v27)
// Permission switches (members.perms). Admins have all of them.
export const PERMS = [
  ["see_all", "See all Sales", "All reports, onboardings, Team page, Leads report, Dashboard whole team"],
  ["see_hr", "See HR data", "Personal and HR fields in Employee records"],
  ["edit_employees", "Edit employee records", "Names, Reddy IDs, logins and HR data"],
  ["see_russian", "See Russian name", "The Name (Russian) field"],
  ["edit_tree", "Edit MENA Tree", "Add, move and remove boxes"],
  ["tree_history", "See tree history", "Who changed the tree, and undo"],
  ["manage_members", "Manage members", "Approve or reject new accounts, set group, job title and access level"],
  ["grant", "Give access", "Turn these switches on or off for others (only the ones they have)"],
  ["see_agents", "See agent details", "Agents tab: names, phones, e-mails and locations of everyone's agents"],
  ["edit_own_box", "Edit own tree card", "Change the name, title and Reddy ID on their own MENA Tree card (My account)"],
  ["see_online", "See who's online", "Who has Hive open now, and when each person last had it open"],
  ["daily_summary", "Daily FD summary", "Gets the 11 PM bell message: today's onboardings by group and the month so far"],
  ["announce", "Make announcements", "Send announcements to everyone or to people they tag"],
  ["bt_agents", "Add BT agents", "The “+ BT agent” button in the Daily report"],
  ["delete_records", "Delete records", "The ✕ on onboarding records and agent details"],
  ["edit_reports", "Edit any report", "Other people's reports and past days"],
  ["export", "Export Excel", "Download buttons"],
  ["see_agent_activity", "See agent activity", "Agent activity: the deposits and status filled by Accounting, and its dashboard"],
  ["settings", "Edit Settings", "Countries, sources, methods, groups, Sales scope, job titles"],
];
const hasPermSafe = (p) => Array.isArray(state.member?.perms) && state.member.perms.includes(p);
const hasPermsCol = () => Array.isArray(state.member?.perms);   // false until SQL v8 is run
export const myPerms = () => state.member?.perms || [];
export const hasPerm = (p) => isAdmin() || myPerms().includes(p);
export const seesAll = () => hasPermsCol() ? hasPerm("see_all") : ["team_lead", "reporter", "head", "admin"].includes(role());
export const isHR = () => hasPermsCol() ? hasPerm("see_hr") || hasPerm("edit_employees") : ["head", "admin"].includes(role()) || !!state.member?.can_edit_employees;
export const canEditEmployees = () => hasPermsCol() ? hasPerm("edit_employees") : isAdmin() || !!state.member?.can_edit_employees;
export const canEditTree = () => hasPermsCol() ? hasPerm("edit_tree") : isAdmin() || !!state.member?.can_edit_tree;
export const can = (p) => hasPermsCol() ? hasPerm(p) : isAdmin();   // switches that used to be admin-only
export const seesRussian = () => hasPermsCol() ? hasPerm("see_russian") : isHR();
export const permsReady = hasPermsCol;
export const isGroupLead = () => role() === "group_lead";
export const inTreeDept = () => !!state.member?.department?.has_tree;
export const fillsReports = () => ["employee", "group_lead"].includes(role()) || isAdmin();

// ---------- data ----------
export async function q(promise) {
  const { data, error } = await promise;
  if (error) throw error;
  return data;
}
// Fetch every row (PostgREST returns 1000 at a time). Pages are asked for 4 at a time, in parallel,
// so 9,000 rows take 3 short waits instead of 10. The query must have a stable order.
export async function fetchAll(build, page = 1000, wave = 4) {
  let out = [], from = 0;
  for (;;) {
    const parts = await Promise.all(Array.from({ length: wave }, (_, i) => q(build().range(from + i * page, from + (i + 1) * page - 1))));
    for (const rows of parts) { out = out.concat(rows); if (rows.length < page) return out; }
    from += wave * page;
  }
}

export async function loadLists(force = false) {
  if (state.lists.loaded && !force) return state.lists;
  const [regions, countries, sources, methods, projects, groups, departments] = await Promise.all([
    q(db.from("regions").select("*").order("sort")),
    q(db.from("countries").select("*").order("name")),
    q(db.from("sources").select("*").order("sort")),
    q(db.from("deposit_methods").select("*").order("name")),
    q(db.from("projects").select("*").order("name")),
    q(db.from("groups").select("*").order("name")),
    q(db.from("departments").select("*").order("name")),
  ]);
  const scope = await db.from("scope_names").select("*");   // missing table (SQL v4 not run yet) → switch hidden
  const scopeNames = scope.error ? null : Object.fromEntries(scope.data.map((x) => [x.name, x]));
  const jt = await db.from("job_titles").select("*").order("sort");   // missing table (SQL v7 not run yet) → roles shown instead
  const jobTitles = jt.error ? null : jt.data;
  const by = (arr) => Object.fromEntries(arr.map((x) => [x.id, x]));
  Object.assign(state.lists, {
    loaded: true, regions, countries, sources, methods, projects, groups, departments, scopeNames, jobTitles, jobTitleById: by(jobTitles || []),
    regionById: by(regions), countryById: by(countries), sourceById: by(sources),
    methodById: by(methods), projectById: by(projects), groupById: by(groups), departmentById: by(departments),
  });
  return state.lists;
}

export const options = (arr, selected, { label = "name", empty = "" , activeOnly = true } = {}) =>
  (empty !== null ? `<option value="">${h(empty)}</option>` : "") +
  arr.filter((x) => !activeOnly || x.active !== false || String(x.id) === String(selected))
     .map((x) => `<option value="${x.id}" ${String(x.id) === String(selected) ? "selected" : ""}>${h(x[label])}</option>`).join("");

export function regionOfCountry(countryId) {
  const c = state.lists.countryById?.[countryId];
  return c ? state.lists.regionById[c.region_id] : null;
}

// ---------- UI ----------
export function toast(text, type = "ok") {
  const t = document.createElement("div");
  t.className = "toast " + type;
  t.textContent = text;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), type === "error" ? 6000 : 3000);
}
export function errText(e) {
  const m = (e && (e.message || e.error_description)) || String(e);
  if (/row-level security/i.test(m)) return "You don't have permission to do that.";
  return m;
}
export function modal(title, bodyHtml) {
  const bg = document.createElement("div");
  bg.className = "modal-bg";
  bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><button class="x" aria-label="Close">✕</button><h2>${h(title)}</h2><div class="body">${bodyHtml}</div></div>`;
  const close = () => bg.remove();
  bg.addEventListener("click", (e) => { if (e.target === bg) close(); });
  bg.querySelector(".x").addEventListener("click", close);
  document.body.appendChild(bg);
  return { el: bg.querySelector(".modal"), close };
}
export function confirmBox(text) { return window.confirm(text); }

export const loading = (txt = "Loading…") => `<div class="loading">${h(txt)}</div>`;

export function pageHead(title, sub = "", actions = "") {
  return `<div class="top"><div><h1>${h(title)}</h1>${sub ? `<p>${sub}</p>` : ""}</div><div class="row no-print">${actions}</div></div>`;
}

export async function withBusy(btn, fn) {
  btn.disabled = true;
  try { return await fn(); } finally { btn.disabled = false; }
}

// ---------- Excel export (SheetJS, loaded on demand) ----------
let xlsxPromise;
function loadXlsx() {
  xlsxPromise ||= new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
    s.onload = () => res(window.XLSX);
    s.onerror = rej;
    document.head.appendChild(s);
  });
  return xlsxPromise;
}
export async function exportExcel(filename, sheets) {
  try {
    const XLSX = await loadXlsx();
    const wb = XLSX.utils.book_new();
    for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), name.slice(0, 31));
    XLSX.writeFile(wb, filename);
  } catch (e) {
    // fallback: CSV of the first sheet
    const rows = Object.values(sheets)[0] || [];
    const cols = Object.keys(rows[0] || {});
    const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => `"${String(r[c] ?? "").replace(/"/g, '""')}"`).join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" }));
    a.download = filename.replace(/\.xlsx$/, ".csv");
    a.click();
  }
}

// ---------- TG ----------
export function normTg(v) {
  const m = String(v || "").trim().match(/^(?:https?:\/\/)?(?:www\.)?(?:t\.me\/|telegram\.me\/|@)?([A-Za-z0-9_]{4,32})\/?$/);
  return m && /[A-Za-z]/.test(m[1]) ? m[1] : null;
}
export const tgLink = (display) => {
  const u = normTg(display);
  return u ? `<a class="tg" href="https://t.me/${h(u)}" target="_blank" rel="noopener">✈ @${h(u)}</a>` : "";
};

// ---------- tiny SVG charts ----------
export function barChart(items, { height = 200, color = "url(#hiveGold)", valueFmt = fmtNum, maxBars = 40 } = {}) {
  items = items.slice(-maxBars);
  if (!items.length) return `<div class="empty">No data for these filters</div>`;
  const W = Math.max(items.length * 46, 300), H = height, pad = 26;
  const max = Math.max(...items.map((i) => i.value), 1);
  const bw = Math.min(34, (W - 30) / items.length - 8);
  const bars = items.map((it, i) => {
    const x = 30 + i * ((W - 30) / items.length) + 4;
    const bh = ((H - pad - 22) * it.value) / max;
    const y = H - pad - bh;
    return `<rect x="${x}" y="${y}" width="${bw}" height="${Math.max(bh, 0)}" rx="5" fill="${color}"><title>${h(it.label)}: ${h(valueFmt(it.value))}</title></rect>
      <text class="val" x="${x + bw / 2}" y="${y - 5}" text-anchor="middle">${h(valueFmt(it.value))}</text>
      <text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${h(it.label)}</text>`;
  }).join("");
  return `<div class="table-wrap"><svg class="chart" viewBox="0 0 ${W} ${H}" style="min-width:${W}px;height:${H}px">
    <defs><linearGradient id="hiveGold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd54a"/><stop offset="1" stop-color="#c88a00"/></linearGradient></defs>
    <line x1="26" x2="${W}" y1="${H - pad}" y2="${H - pad}" stroke="#262626"/>${bars}</svg></div>`;
}
export const SERIES = ["#f5b301", "#8fc9ff", "#7bd88f", "#ff8f6b", "#c39bff", "#9b9b9b"];
// Data before this day comes from the hand-copied "Информация по Sales Team" file and is not verified.
export const VERIFIED_FROM = "2026-06-01";
export const isUnverified = (date) => !!date && date < VERIFIED_FROM;
export const UNVERIFIED_NOTE = `<div class="muted" style="font-size:12px;margin-top:6px">Faded bars (up to May 2026): historical – not verified.</div>`;
export function stackedChart(keys, series, { height = 220, faded = () => false } = {}) {
  // keys: x labels; series: [{name, values:[]}]
  if (!keys.length) return `<div class="empty">No data for these filters</div>`;
  const W = Math.max(keys.length * 46, 300), H = height, pad = 26;
  const totals = keys.map((_, i) => series.reduce((s, se) => s + (se.values[i] || 0), 0));
  const max = Math.max(...totals, 1);
  const step = (W - 30) / keys.length, bw = Math.min(34, step - 8);
  let out = "";
  keys.forEach((k, i) => {
    let y = H - pad; const x = 30 + i * step + 4;
    series.forEach((se, si) => {
      const v = se.values[i] || 0; if (!v) return;
      const bh = ((H - pad - 22) * v) / max; y -= bh;
      out += `<rect x="${x}" y="${y}" width="${bw}" height="${bh}" fill="${SERIES[si % SERIES.length]}"${faded(i) ? ' opacity="0.35"' : ""}><title>${h(k)} · ${h(se.name)}: ${v}${faded(i) ? " (historical – not verified)" : ""}</title></rect>`;
    });
    out += `<text class="val" x="${x + bw / 2}" y="${y - 5}" text-anchor="middle">${totals[i]}</text><text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${h(k)}</text>`;
  });
  const anyFaded = keys.some((_, i) => faded(i));
  const legend = `<div class="legend">${series.map((se, i) => `<span><i style="background:${SERIES[i % SERIES.length]}"></i>${h(se.name)}</span>`).join("")}</div>${anyFaded ? UNVERIFIED_NOTE : ""}`;
  return `<div class="table-wrap"><svg class="chart" viewBox="0 0 ${W} ${H}" style="min-width:${W}px;height:${H}px"><line x1="26" x2="${W}" y1="${H - pad}" y2="${H - pad}" stroke="#262626"/>${out}</svg></div>${legend}`;
}
export function hbars(items, { valueFmt = fmtNum, limit = 15 } = {}) {
  if (!items.length) return `<div class="empty">No data for these filters</div>`;
  const max = Math.max(...items.map((i) => i.value), 1);
  return `<div class="hbar">${items.slice(0, limit).map((i) => `<span title="${h(i.label)}">${h(i.label)}</span><span class="t"><i style="width:${(100 * i.value) / max}%"></i></span><span class="n">${h(valueFmt(i.value))}</span>`).join("")}</div>`;
}
export function groupCount(rows, keyFn, valFn = () => 1) {
  const m = new Map();
  for (const r of rows) { const k = keyFn(r); if (k == null) continue; m.set(k, (m.get(k) || 0) + valFn(r)); }
  return [...m.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
}

// ---------- people + onboardings shared by several pages ----------
let peopleCache;
// Employees and members this user is allowed to see (RLS decides)
export async function loadPeople(force = false) {
  if (peopleCache && !force) return peopleCache;
  const [employees, members] = await Promise.all([
    fetchAll(() => db.from("employees").select("id,name_en,reddy_id,pc_login,mailbox,active").order("name_en").order("id")),
    fetchAll(() => db.from("members").select("id,email,full_name,status,role,group_id,employee_id,department_id,start_date,probation_end,can_edit_tree,can_edit_employees,created_at" + (state.lists.jobTitles ? ",title_id" : "") + (hasPermsCol() ? ",perms" : "") + (hasTargetCol() ? ",monthly_target" : "")).order("full_name").order("id")),
  ]);
  const empById = Object.fromEntries(employees.map((e) => [e.id, e]));
  const memById = Object.fromEntries(members.map((m) => [m.id, m]));
  const memByEmp = Object.fromEntries(members.filter((m) => m.employee_id).map((m) => [m.employee_id, m]));
  peopleCache = { employees, members, empById, memById, memByEmp };
  return peopleCache;
}
export const memberName = (m, P) => (m && ((m.employee_id && P?.empById[m.employee_id]?.name_en) || m.full_name || m.email)) || "–";

export const ONB_FIELDS = "id,fd_date,player_id,member_id,employee_id,report_id,country_id,project_id,source_id,method_id,amount,fd_usd,contact,is_historical,sm_raw,country_raw,source_raw,method_raw,team_raw,created_by,created_at";
// All onboardings are kept for 5 minutes while moving between pages; saving or deleting clears it.
let onbCache = null;
export const dropOnbCache = () => { onbCache = null; };
export async function loadOnboardings({ from, to, extra } = {}) {
  if (!extra && onbCache && Date.now() - onbCache.at < 5 * 60 * 1000) {
    const all = onbCache.rows;
    return from || to ? all.filter((o) => (!from || o.fd_date >= from) && (!to || o.fd_date <= to)) : all.slice();
  }
  const rows = await fetchAll(() => {
    let qy = db.from("onboardings").select(ONB_FIELDS);
    if (from) qy = qy.gte("fd_date", from);
    if (to) qy = qy.lte("fd_date", to);
    if (extra) qy = extra(qy);
    return qy.order("fd_date", { ascending: false }).order("id", { ascending: false });
  });
  if (!from && !to && !extra) onbCache = { at: Date.now(), rows };
  return rows.slice();
}
// "Sales team only": the person is marked Sales in Settings → Sales scope (until their end date, if any)
// and the country is not a whole-department-only country. Names not in the list count as Sales
// only when they are linked to a Hive employee.
export function inSalesTeam(o, v) {
  const S = state.lists.scopeNames;
  if (!S) return true;
  if (state.lists.countryById[o.country_id]?.whole_dept_only) return false;
  const r = S[v.who];
  if (!r) return !!o.employee_id;
  return r.in_sales && (!r.sales_until || o.fd_date <= r.sales_until);
}
// Display helpers for one onboarding row
export function onbView(o, P) {
  const L = state.lists;
  const mem = (o.member_id && P?.memById[o.member_id]) || (o.employee_id && P?.memByEmp[o.employee_id]) || null;
  const who = (o.employee_id && P?.empById[o.employee_id]?.name_en) || (mem && memberName(mem, P)) || o.sm_raw || "–";
  const country = L.countryById[o.country_id];
  const region = country ? L.regionById[country.region_id]?.name : null;
  const group = mem?.group_id ? L.groupById[mem.group_id]?.name : null;
  const source = L.sourceById[o.source_id];
  return {
    who, mem,
    country: country?.name || o.country_raw || "–",
    region: region || "Others",
    group: group || o.team_raw || "–",
    source: source?.name || o.source_raw || "–",
    counts: source ? source.counts_as_onboarding !== false : true,
    project: L.projectById[o.project_id]?.name || "–",
    method: L.methodById[o.method_id]?.name || o.method_raw || "–",
  };
}

// ---------- who has Hive open (SQL v18) ----------
export const ONLINE_MIN = 3;   // seen in the last 3 minutes = online now
export async function loadPresence() {
  const { data, error } = await db.rpc("presence_list");
  if (error) return null;      // SQL v18 not run yet
  const out = {}; (data || []).forEach((r) => (out[r.member_id] = r.last_seen)); return out;
}
export const isOnline = (ts) => !!ts && Date.now() - new Date(ts).getTime() < ONLINE_MIN * 60000;
export function seenLabel(ts) {
  if (!ts) return "Never";
  if (isOnline(ts)) return "Online now";
  const d = new Date(ts), mins = Math.round((Date.now() - d) / 60000);
  if (mins < 60) return mins + " min ago";
  if (mins < 24 * 60 && d.getDate() === new Date().getDate()) return "Today " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "Yesterday " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return d.toLocaleDateString("en-GB") + " " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

// ---------- monthly onboarding targets (app_settings "target:YYYY-MM") ----------
export async function loadTargets() {
  const { data, error } = await db.from("app_settings").select("key,value").like("key", "target:%");
  if (error) return {};
  const out = {}; (data || []).forEach((r) => (out[r.key.slice(7)] = +r.value || 0)); return out;
}
export async function saveTarget(month, value) {
  const key = "target:" + month;
  const { error } = value ? await db.from("app_settings").upsert({ key, value: String(value), updated_at: new Date().toISOString() })
                          : await db.from("app_settings").delete().eq("key", key);
  if (error) throw error;
}

// ---------- personal monthly target (SQL v20) ----------
export const hasTargetCol = () => !!state.member && "monthly_target" in state.member;
// the person's own number if set, else their group's region minimum
export function regionMin(m) { const L = state.lists, g = m?.group_id ? L.groupById[m.group_id] : null; return (g?.region_id && L.regionById[g.region_id]?.monthly_minimum) || 0; }
export function targetOf(m) { return m?.monthly_target != null ? m.monthly_target : regionMin(m); }
// done / on track / behind, compared with how far into the month `date` is
export function paceOf(cnt, target, date) {
  if (!target) return null;
  const d = new Date(date + "T00:00:00"), days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const isNow = date.slice(0, 7) === today().slice(0, 7);
  const expected = isNow ? (target * d.getDate()) / days : target;
  const left = Math.max(0, target - cnt), daysLeft = isNow ? days - d.getDate() + 1 : 0;
  const status = cnt >= target ? "done" : cnt >= Math.floor(expected) ? "ok" : "behind";
  return { status, expected: Math.round(expected), left, daysLeft };
}
export function targetBar(cnt, target, date) {
  const p = paceOf(cnt, target, date);
  if (!p) return `<b>${cnt}</b>`;
  const label = p.status === "done" ? "Reached ✓" : p.status === "ok" ? `On track · ${p.left} to go` : `Behind · should be ~${p.expected}`;
  return `<div class="tbar ${p.status}" title="Target ${target}${p.daysLeft ? ` · ${p.daysLeft} days left` : ""}"><div class="tbar-top"><b>${cnt}</b><span class="muted"> / ${target}</span><span class="tbar-l">${label}</span></div><div class="bar"><i style="width:${Math.min(100, (100 * cnt) / target)}%"></i></div></div>`;
}
