import { db, state, h, $, initials, ROLE_LABEL, titleOf, can, isAdmin, isAccounting, seesActivity, seesAll, isHR, isGroupLead, inTreeDept, canEditTree, canEditEmployees, fillsReports, loadLists, errText } from "./core.js";

const ICON = {
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  tree: '<rect x="9" y="2" width="6" height="5" rx="1"/><rect x="2" y="17" width="6" height="5" rx="1"/><rect x="16" y="17" width="6" height="5" rx="1"/><path d="M12 7v5M5 17v-5h14v5"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  report: '<path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6M9 13h8M9 17h6"/>',
  onb: '<circle cx="12" cy="12" r="9"/><path d="M12 7v10M8.5 9.5c0-1.4 1.6-2.5 3.5-2.5s3.5 1 3.5 2.5-1.6 2-3.5 2.5-3.5 1.1-3.5 2.5 1.6 2.5 3.5 2.5 3.5-1.1 3.5-2.5"/>',
  team: '<circle cx="9" cy="8" r="3.5"/><circle cx="17" cy="9" r="2.5"/><path d="M2 20c0-3.5 3-6 7-6s7 2.5 7 6M15 14.5c3 0 6 1.8 6 5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
  members: '<path d="M16 11l2 2 4-4"/><circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-7 7-7s7 3 7 7"/>',
  hr: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="11" r="2.5"/><path d="M5.5 17c.6-2 2-3 3.5-3s2.9 1 3.5 3M15 9h3M15 13h3"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  agents: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="11" r="2.5"/><path d="M5.5 17c.6-2 2-3 3.5-3s2.9 1 3.5 3M14 9h4M14 12h4M14 15h3"/><path d="M8 2v3M16 2v3"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M8.5 11h7M8.5 14h4"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
};

// route -> { label, icon, show(), load() }
const ROUTES = {
  home:       { label: "Home", icon: "home", show: () => true, load: () => import("./pages/home.js") },
  tree:       { label: "MENA Tree", icon: "tree", show: () => inTreeDept(), load: () => import("./pages/tree.js") },
  "tree-history": { label: "Tree history", icon: "history", show: () => inTreeDept() && can("tree_history"), load: () => import("./pages/treehistory.js"), hidden: true },
  dashboard:  { label: "Dashboard", icon: "chart", show: () => true, load: () => import("./pages/dashboard.js") },
  report:     { label: "Daily report", icon: "report", show: () => true, load: () => import("./pages/report.js") },
  onboarding: { label: "My Onboarding", icon: "onb", show: () => fillsReports(), load: () => import("./pages/onboarding.js") },
  team:       { label: "Team", icon: "team", show: () => isGroupLead() || seesAll(), load: () => import("./pages/team.js") },
  activity:   { label: "Agent activity", icon: "onb", show: () => isAccounting() || seesActivity() || isAdmin(), load: () => import("./pages/activity.js") },
  chats:      { label: "Lead chats", icon: "chat", show: () => !!state.lc, load: () => import("./pages/chats.js") },
  agents:     { label: "Agents", icon: "agents", show: () => fillsReports() || can("see_agents"), load: () => import("./pages/agents.js") },
  news:       { label: "Announcements", icon: "bell", show: () => true, load: () => import("./pages/news.js"), hidden: true },
  search:     { label: "Search", icon: "search", show: () => true, load: () => import("./pages/search.js") },
  account:    { label: "My account", icon: "user", show: () => true, load: () => import("./pages/account.js") },
  sep:        { sep: "Admin", show: () => isAdmin() || isHR() || can("manage_members") || can("grant") || can("settings") },
  hr:         { label: "Employee records", icon: "hr", show: () => isHR(), load: () => import("./pages/hr.js") },
  members:    { label: "Members", icon: "members", show: () => isAdmin() || canEditEmployees() || can("manage_members") || can("grant"), load: () => import("./pages/members.js") },
  settings:   { label: "Settings", icon: "settings", show: () => can("settings"), load: () => import("./pages/settings.js") },
};

const main = $("#main");

function logo(cls = "logo") {
  return `<svg class="${cls}" viewBox="0 0 100 100"><defs><linearGradient id="lg2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe27a"/><stop offset=".5" stop-color="#f5b301"/><stop offset="1" stop-color="#b87700"/></linearGradient></defs><polygon points="96,50 73,90 27,90 4,50 27,10 73,10" fill="url(#lg2)"/><g fill="#111"><circle cx="36" cy="38" r="7"/><circle cx="64" cy="38" r="7"/><circle cx="50" cy="50" r="7"/><circle cx="36" cy="62" r="7"/><circle cx="64" cy="62" r="7"/></g></svg>`;
}

function waitPage(status, email) {
  const txt = {
    pending: ["Waiting for approval", "Your email is confirmed. An admin needs to approve your account before you can see Hive. You'll get access as soon as they do. Refresh this page later."],
    rejected: ["Access not approved", "An admin did not approve this account. If you think this is a mistake, contact your team lead."],
    deactivated: ["Account deactivated", "This account no longer has access to Hive. Contact an admin if you need it back."],
    missing: ["Setting up your account", "We couldn't find your Hive membership yet. Refresh in a moment. If this stays, contact an admin."],
  }[status] || ["Waiting for approval", ""];
  $("#side").classList.add("hidden");
  $("#burger").classList.add("hidden");
  main.innerHTML = `<div class="wait card gold">
    ${logo()}
    <h1 style="margin:14px 0 8px">${h(txt[0])}</h1>
    <p class="muted" style="line-height:1.6">${h(txt[1])}</p>
    <p class="muted" style="font-size:13px">Signed in as <b class="gold-t">${h(email)}</b></p>
    <div class="row" style="justify-content:center;margin-top:16px">
      <button class="btn sm" id="reload">Refresh</button>
      <button class="btn ghost sm" id="out2">Sign out</button>
    </div></div>`;
  $("#reload").onclick = () => location.reload();
  $("#out2").onclick = signOut;
}

// Light / dark mode, remembered in this browser
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem("hive-theme", t);
  const b = document.getElementById("themeBtn");
  if (b) { b.textContent = t === "light" ? "🌙" : "☀"; b.title = t === "light" ? "Dark mode" : "Light mode"; }
}
setTheme(document.documentElement.dataset.theme || "dark");
document.getElementById("themeBtn")?.addEventListener("click", () => setTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light"));

async function signOut() {
  await db.auth.signOut();
  location.href = "index.html";
}

// Accounting sees only Agent activity, the MENA Tree and their own account
const allowed = (k) => !isAccounting() || ["activity", "tree", "account"].includes(k);
function buildNav() {
  const nav = $("#nav");
  nav.innerHTML = Object.entries(ROUTES).filter(([k, r]) => !r.hidden && allowed(k) && r.show()).map(([k, r]) =>
    r.sep ? `<div class="sep">${h(r.sep)}</div>` :
    k === "chats" ? `<a href="#/chats" data-r="chats"${state.lc?.level === "control" ? ' target="_blank" title="Opens Lead chats control in a new tab"' : ""}><svg viewBox="0 0 24 24">${ICON[r.icon]}</svg>${h(r.label)}<span class="lc-n hidden" id="lcN"></span></a>` :
    `<a href="#/${k}" data-r="${k}"><svg viewBox="0 0 24 24">${ICON[r.icon]}</svg>${h(r.label)}</a>`).join("");
  const m = state.member;
  const name = m.employee?.name_en || m.full_name || m.email;
  $("#meName").textContent = name;
  $("#meRole").textContent = [titleOf(m) || "Member", m.group?.name].filter(Boolean).join(" · ");
  $("#meAv").textContent = initials(name);
}

let current = 0;
async function route() {
  if (!state.member) return;
  document.body.classList.remove("nav-open");
  const [path, qs] = location.hash.replace(/^#\/?/, "").split("?");
  const home = isAccounting() ? "activity" : "home";
  let key = path || home;
  if (!ROUTES[key] || ROUTES[key].sep || !allowed(key) || !ROUTES[key].show()) key = home;
  document.querySelectorAll("#nav a").forEach((a) => a.classList.toggle("on", a.dataset.r === key || (key === "tree-history" && a.dataset.r === "tree")));
  const token = ++current;
  main.innerHTML = `<div class="loading">Loading…</div>`;
  main.scrollTop = 0;
  try {
    const mod = await ROUTES[key].load();
    if (token !== current) return;
    await mod.render(main, new URLSearchParams(qs || ""), () => token === current);
  } catch (e) {
    console.error(e);
    if (token === current) main.innerHTML = `<div class="card"><h3>Something went wrong</h3><p class="msg error">${h(errText(e))}</p></div>`;
  }
}

async function loadMember(uid) {
  const { data, error } = await db.from("members")
    .select("*, employee:employees!members_employee_id_fkey(*), group:groups!members_group_id_fkey(*), department:departments(*)")
    .eq("id", uid).maybeSingle();
  if (error) throw error;
  return data;
}

async function start() {
  if (!window.HIVE_CONFIG?.SUPABASE_URL) { main.innerHTML = `<div class="card">config.js is missing.</div>`; return; }
  const { data: { session } } = await db.auth.getSession();
  if (!session) { location.href = "index.html"; return; }
  state.user = session.user;
  let m;
  try { m = await loadMember(session.user.id); } catch (e) { main.innerHTML = `<div class="card"><p class="msg error">${h(errText(e))}</p></div>`; return; }
  if (!m) return waitPage("missing", session.user.email);
  if (m.status !== "active") return waitPage(m.status, session.user.email);
  state.member = m;
  await loadLists();
  const LC = await import("./lc.js").catch(() => null);   // Lead chats add-on (removable)
  if (LC) await LC.loadLc();
  $("#side").classList.remove("hidden");
  buildNav();
  await import("./xmas.js").then((x) => x.loadXmas()).catch(() => {});   // seasonal look (removable)
  route();
  LC?.startLc();
  checkNews(true);
  setInterval(() => checkNews(false), 60000);
  // "Hive is open" signal for Online now / Last seen (only while the tab is visible)
  const ping = () => { if (!document.hidden) db.rpc("hive_ping").then(() => {}, () => {}); };
  ping(); setInterval(ping, 120000);
  document.addEventListener("visibilitychange", ping);
}

// Bell: unread announcements; an important unread one opens by itself once
let newsShown = new Set();
async function checkNews(first) {
  const { data: anns, error } = await db.from("announcements").select("id,title,body,important,author,author_name,created_at").order("created_at", { ascending: false }).limit(100);
  if (error) return;   // table missing until SQL v13 is run
  const { data: reads } = await db.from("announcement_reads").select("announcement_id").eq("member_id", state.member.id);
  const read = new Set((reads || []).map((r) => r.announcement_id));
  const unread = anns.filter((a) => a.author !== state.member.id && !read.has(a.id));
  const n = $("#bellN"), b = $("#burger");
  n.textContent = unread.length > 9 ? "9+" : unread.length; n.classList.toggle("hidden", !unread.length);
  b.classList.toggle("has-news", unread.length > 0);
  import("./sound.js").then((s) => s.ringFor(unread)).catch(() => {});   // 🔔 sound for new messages
  const imp = unread.find((a) => a.important && !newsShown.has(a.id));
  if (imp && !location.hash.startsWith("#/news")) {
    newsShown.add(imp.id);
    const { modal } = await import("./core.js");
    const { el, close } = modal("📣 " + imp.title, `<p class="muted" style="margin-top:0">${h(imp.author_name || "")} · ${new Date(imp.created_at).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}</p>
      <div style="white-space:pre-wrap;line-height:1.55">${h(imp.body)}</div><div class="row" style="margin-top:16px;justify-content:flex-end"><a class="btn plain sm" href="#/news">All announcements</a><button class="btn" id="annOk">Got it</button></div>`);
    const done = async () => { await db.from("announcement_reads").insert({ announcement_id: imp.id }); close(); checkNews(false); };
    el.querySelector("#annOk").onclick = done; el.querySelector("a.btn").onclick = () => close();
  }
}
window.addEventListener("hive-news", () => checkNews(false));

window.addEventListener("hashchange", route);
$("#signOut").onclick = signOut;
$("#burger").onclick = () => document.body.classList.add("nav-open");
$("#closeNav").onclick = () => document.body.classList.remove("nav-open");
db.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT") location.href = "index.html"; });
start();

export function refreshMember() { return loadMember(state.user.id).then((m) => { state.member = m; buildNav(); }); }
