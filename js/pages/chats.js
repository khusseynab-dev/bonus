// Lead chats (agent chats through the company Telegram bot). Separate add-on.
import { db, state, h, q, toast, errText, pageHead, modal, withBusy, initials, loadPeople, memberName } from "../core.js";
import { lcLevel, lcControl, LEVELS, STEPS, STEP_LABEL, alertsState, pollAlerts, chatSoundOn, setChatSound, pop, loadLc } from "../lc.js";

const me = () => state.member.id;
const ago = (ts) => { const s = Math.max(0, (Date.now() - new Date(ts)) / 1000); return s < 60 ? "now" : s < 3600 ? Math.round(s / 60) + " min" : s < 86400 ? Math.round(s / 3600) + " h" : Math.round(s / 86400) + " d"; };
const dur = (s) => (s == null ? "–" : s < 60 ? Math.round(s) + "s" : s < 3600 ? Math.round(s / 60) + " min" : (s / 3600).toFixed(1) + " h");
const rtc = (s) => (s == null ? "" : s <= 300 ? "lc-good" : s <= 900 ? "lc-mid" : "lc-bad");
const hm = (ts) => new Date(ts).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });
const dayLbl = (ts) => new Date(ts).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "Europe/Moscow" });
const leadName = (l) => [l.first_name, l.last_name ? l.last_name[0] + "." : ""].filter(Boolean).join(" ") || (l.tg_username ? "@" + l.tg_username : "Lead");
const safe = (n) => String(n || "file").replace(/[^\w.\-]+/g, "_").slice(-60);
const fnErr = async (error) => { try { const j = await error.context.json(); return j.error || error.message; } catch { return error.message || String(error); } };

let S = null;   // page state

const FLAGS = { egypt: "🇪🇬", morocco: "🇲🇦", algeria: "🇩🇿", tunisia: "🇹🇳", libya: "🇱🇾", mauritania: "🇲🇷", sudan: "🇸🇩", "saudi arabia": "🇸🇦", ksa: "🇸🇦",
  uae: "🇦🇪", "united arab emirates": "🇦🇪", jordan: "🇯🇴", lebanon: "🇱🇧", iraq: "🇮🇶", syria: "🇸🇾", kuwait: "🇰🇼", qatar: "🇶🇦", bahrain: "🇧🇭", oman: "🇴🇲",
  yemen: "🇾🇪", palestine: "🇵🇸", somalia: "🇸🇴", djibouti: "🇩🇯", comoros: "🇰🇲", turkey: "🇹🇷", iran: "🇮🇷", pakistan: "🇵🇰", india: "🇮🇳", bangladesh: "🇧🇩" };
// agent's Telegram photo (when they allow it), otherwise initials
const av = (l) => `<div class="av"${l.photo_path ? ` data-avatar="${h(l.photo_path)}"` : ""}>${h(initials(leadName(l)))}</div>`;
async function fillAvatars(root) {
  root?.querySelectorAll("[data-avatar]").forEach(async (d) => {
    const url = await mediaUrl(d.dataset.avatar); if (!url || !d.isConnected) return;
    d.innerHTML = `<img src="${url}" alt="">`; d.removeAttribute("data-avatar");
  });
}
const flag = (name) => FLAGS[String(name || "").trim().toLowerCase()] || "";
const countryName = (id) => (id ? state.lists.countryById?.[id]?.name || "" : "");
const countryTag = (id) => (id ? `${flag(countryName(id))} ${countryName(id)}`.trim() : "");

export async function render(main, params, alive) {
  const level = lcLevel();
  if (!level) { main.innerHTML = pageHead("Lead chats") + `<div class="card"><div class="empty">You don't have access to Lead chats.</div></div>`; return; }
  if (level !== "see_all" && !state.lc.chat_name) return chooseName(main, params, alive);

  const tabs = {
    manager: ["inbox", "my"],
    group_lead: ["inbox", "team", "dash", "my"],
    see_all: ["all", "dash"],
    control: ["inbox", "all", "dash", "people", "settings", "bot", "history", "my"],
  }[level];
  const TAB = { inbox: "My chats", team: "Team chats", all: "All chats", dash: "Dashboard", people: "People & access", settings: "Settings", bot: "Bot", history: "History", my: "My settings" };
  let tab = params.get("tab"); if (!tabs.includes(tab)) tab = tabs[0];

  const P = await loadPeople().catch(() => null);
  const plist = level === "manager" ? [] : await q(db.rpc("lc_people_list")).catch(() => []);
  S = { level, tab, alive, P, plist, byMember: Object.fromEntries(plist.map((p) => [p.member_id, p])), cfg: state.lc.cfg || {},
        leads: [], sel: params.get("lead") || null, filter: params.get("step") || "all", search: "", msgs: [], files: [], note: false, panel: false };

  main.innerHTML = pageHead("Lead chats", level === "control" ? "Full control · agents talking to the company bot" : level === "see_all" ? "Read-only · every chat" : level === "group_lead" ? "Your chats and your group's chats" : "Your leads from the company bot",
    `<button class="btn ghost sm" id="lcAlertsBtn">💬 Chat alerts <span class="lc-n${alertsState.unread ? "" : " hidden"}" id="lcAN">${alertsState.unread}</span></button>`) +
    (tabs.length > 1 ? `<div class="tabs" id="lcTabs">${tabs.map((t) => `<button data-t="${t}" class="${t === tab ? "on" : ""}">${TAB[t]}</button>`).join("")}</div>` : "") +
    `<div id="lcBody"></div><div id="lcAlerts" class="lc-alerts hidden"></div>`;
  main.querySelectorAll("#lcTabs button").forEach((b) => (b.onclick = () => (location.hash = `#/chats?tab=${b.dataset.t}`)));
  main.querySelector("#lcAlertsBtn").onclick = () => toggleAlerts(main);
  const onAlerts = () => { const n = main.querySelector("#lcAN"); if (n) { n.textContent = alertsState.unread; n.classList.toggle("hidden", !alertsState.unread); } if (S.panel) drawAlerts(main); };
  window.addEventListener("lc-alerts", onAlerts);

  const body = main.querySelector("#lcBody");
  if (["inbox", "team", "all"].includes(tab)) await chatView(body);
  else if (tab === "dash") await dashboard(body);
  else if (tab === "people") await people(body);
  else if (tab === "settings") settings(body);
  else if (tab === "bot") bot(body);
  else if (tab === "history") await history(body);
  else if (tab === "my") mySettings(body);

  // stop timers when the page changes
  const mine = S;   // this page's own state: a later page must not be switched off by this one
  const stop = setInterval(() => { if (!alive()) { clearInterval(stop); window.removeEventListener("lc-alerts", onAlerts); mine.dead = true; } }, 1000);
}

// ---------- Choose a chat name (once) ----------
function chooseName(main, params, alive) {
  main.innerHTML = pageHead("Lead chats") + `<div class="card gold" style="max-width:560px">
    <h3 style="margin-top:0">Choose your chat name</h3>
    <p class="muted" style="line-height:1.6">Agents will see this name, never your real name. <b>It is permanent</b>: choose carefully. Each name can be used by one person only.</p>
    <div class="field"><label>Chat name</label><input id="lcName" maxlength="24" placeholder="e.g. Sam, Lina, Karim Sales"></div>
    <p class="msg error hidden" id="lcNameErr"></p>
    <button class="btn" id="lcNameOk" style="margin-top:12px">Save my chat name</button></div>`;
  const b = main.querySelector("#lcNameOk"), inp = main.querySelector("#lcName"), err = main.querySelector("#lcNameErr");
  b.onclick = () => withBusy(b, async () => {
    const n = inp.value.trim();
    if (n.length < 2) { err.textContent = "The name must be at least 2 characters."; err.classList.remove("hidden"); return; }
    if (!confirm(`Your chat name will be "${n}" and cannot be changed later. Continue?`)) return;
    const { error } = await db.rpc("lc_set_chat_name", { p_name: n });
    if (error) { err.textContent = errText(error); err.classList.remove("hidden"); return; }
    await loadLc(); toast("Chat name saved"); render(main, params, alive);
  });
}

// ---------- Names ----------
function personLabel(mid, withReal = true) {
  if (!mid) return "nobody";
  if (mid === me()) return (state.lc.chat_name || "You") + " (you)";
  const p = S.byMember[mid];
  const real = p?.full_name || (S.P ? memberName(S.P.memById?.[mid], S.P) : "");
  return p?.chat_name ? (withReal && real ? `${p.chat_name} (${real})` : p.chat_name) : real || "–";
}

// ---------- Alerts panel ----------
function toggleAlerts(main) { S.panel = !S.panel; main.querySelector("#lcAlerts").classList.toggle("hidden", !S.panel); if (S.panel) drawAlerts(main); }
function drawAlerts(main) {
  const box = main.querySelector("#lcAlerts"); if (!box) return;
  const f = S.alertFilter || "all";
  const KIND = { reply: "💬", new_lead: "🆕", comment: "🔒", unanswered: "⚠", given: "↪" };
  const groups = { all: () => true, replies: (a) => a.kind === "reply", new: (a) => ["new_lead", "given"].includes(a.kind), comments: (a) => a.kind === "comment", delays: (a) => a.kind === "unanswered" };
  const list = alertsState.list.filter(groups[f]);
  box.innerHTML = `<div class="spread lc-al-h"><h3 style="margin:0">💬 Chat alerts</h3><div class="row"><button class="btn plain sm" id="lcAllRead">Mark all read</button><button class="btn plain sm" id="lcAlClose">✕</button></div></div>
    <div class="row lc-al-f">${[["all", "All"], ["replies", "Replies"], ["new", "New leads"], ["comments", "Comments"], ["delays", "Delays"]].map(([k, l]) => `<button class="pill ${k === f ? "gold" : "mute"}" data-af="${k}">${l}</button>`).join("")}</div>
    <div class="lc-al-list">${list.length ? list.map((a) => `<div class="lc-al${a.read_at ? "" : " unread"}" data-lead="${a.lead_id || ""}" data-kind="${a.kind}"><span class="ic">${KIND[a.kind] || "💬"}</span><div style="flex:1">${h(a.body)}<div class="muted" style="font-size:11.5px">${ago(a.created_at)} ago</div></div>${a.read_at ? "" : '<span class="dot"></span>'}</div>`).join("") : `<div class="empty">No alerts.</div>`}</div>`;
  box.querySelector("#lcAlClose").onclick = () => toggleAlerts(main);
  box.querySelector("#lcAllRead").onclick = async () => { await db.rpc("lc_alerts_read_all"); await pollAlerts(); };
  box.querySelectorAll("[data-af]").forEach((b) => (b.onclick = () => { S.alertFilter = b.dataset.af; drawAlerts(main); }));
  box.querySelectorAll(".lc-al[data-lead]").forEach((d) => (d.onclick = async () => {
    if (!d.dataset.lead) return;
    const { data: l } = await db.from("lc_leads").select("id,assigned_to").eq("id", d.dataset.lead).maybeSingle();
    const t = l?.assigned_to === me() ? "inbox" : S.level === "group_lead" ? "team" : S.level === "manager" ? "inbox" : "all";
    location.hash = `#/chats?tab=${t}&lead=${d.dataset.lead}&r=${Date.now()}`;
  }));
}

// ---------- Chats (inbox / team / all) ----------
async function loadLeads() {
  let qy = db.from("lc_leads").select("*").order("last_msg_at", { ascending: false }).limit(500);
  if (S.tab === "inbox") qy = qy.eq("assigned_to", me());
  else if (S.tab === "team") qy = qy.neq("assigned_to", me());
  const { data, error } = await qy;
  if (!error) S.leads = data;
}
async function chatView(body) {
  await loadLeads();
  body.innerHTML = `<div class="lc-inbox"><div class="lc-list"><div class="lc-lf"><input id="lcSearch" placeholder="Search name, player ID or words in messages…"><div class="row lc-chips" id="lcChips"></div></div><div id="lcItems"></div></div>
    <div class="lc-conv" id="lcConv"></div><div class="lc-side" id="lcSide"></div></div>`;
  if ((S.tab === "all" && S.level === "control") || S.tab === "team")
    body.querySelector(".lc-lf").insertAdjacentHTML("beforeend", `<button class="btn ghost sm" id="lcBulk" style="margin-top:8px;width:100%">⇄ Transfer chats from one person to another</button>`);
  body.querySelector("#lcBulk")?.addEventListener("click", () => bulkTransfer(body));
  let st = null;
  body.querySelector("#lcSearch").oninput = (e) => {
    S.search = e.target.value.trim().toLowerCase(); drawList(body);
    clearTimeout(st); st = setTimeout(() => searchMessages(body), 350);
  };
  drawList(body);
  if (S.sel) openLead(body, S.sel); else drawEmpty(body);
  const mine = S;
  const tick = async () => {
    if (mine.dead || S !== mine || !body.isConnected) return;
    if (!document.hidden) {
      const before = JSON.stringify(S.leads.map((l) => [l.id, l.last_msg_at, l.unread, l.step, l.assigned_to]));
      await loadLeads();
      if (JSON.stringify(S.leads.map((l) => [l.id, l.last_msg_at, l.unread, l.step, l.assigned_to])) !== before) drawList(body);
      if (S.sel) await refreshMsgs(body);
    }
    setTimeout(tick, 4000);
  };
  setTimeout(tick, 4000);
}
// words inside messages: the database only returns messages of chats this person may see
async function searchMessages(body) {
  const q = S.search, mine = S;
  if (!q || q.length < 2) { S.hits = {}; return; }
  const { data } = await db.from("lc_messages").select("lead_id,body").in("dir", ["in", "out", "note"])
    .ilike("body", `%${q.replace(/[\\%_]/g, (c) => "\\" + c)}%`).order("id", { ascending: false }).limit(1000);
  if (S !== mine || S.search !== q) return;
  const hits = {}, n = {};
  (data || []).forEach((m) => { n[m.lead_id] = (n[m.lead_id] || 0) + 1; if (!hits[m.lead_id]) hits[m.lead_id] = m.body; });
  S.hits = Object.fromEntries(Object.entries(hits).map(([k, v]) => [k, { text: v, n: n[k] }]));
  drawList(body);
}
const snippet = (t, q) => { const i = t.toLowerCase().indexOf(q); return i < 0 ? t : (i > 25 ? "…" : "") + t.slice(Math.max(0, i - 25), i + q.length + 50); };
// highlight the searched words (text is escaped first)
function hl(t) {
  const q = S?.search; if (!q || q.length < 2) return h(t);
  const out = []; let i = 0; const low = String(t).toLowerCase();
  for (let j = low.indexOf(q); j >= 0; j = low.indexOf(q, i)) { out.push(h(t.slice(i, j)), `<mark class="lc-hl">${h(t.slice(j, j + q.length))}</mark>`); i = j + q.length; }
  out.push(h(t.slice(i))); return out.join("");
}
function visibleLeads() {
  const f = S.filter, s = S.search, hits = S.hits || {};
  return S.leads.filter((l) => (f === "all" || (f === "unread" ? l.unread > 0 : f === "waiting" ? !!l.waiting_since : l.step === f))
    && (!s || hits[l.id] || [l.first_name, l.last_name, l.tg_username, l.player_id, S.byMember[l.assigned_to]?.chat_name, countryName(l.country_id)].some((x) => String(x || "").toLowerCase().includes(s))));
}
function drawList(body) {
  const L = S.leads, cnt = (fn) => L.filter(fn).length;
  const chips = [["all", "All", L.length], ["unread", "Unread", cnt((l) => l.unread > 0)], ["waiting", "Waiting", cnt((l) => !!l.waiting_since)], ...STEPS.map(([k, v]) => [k, v, cnt((l) => l.step === k)])].filter((c) => c[2] || c[0] === "all" || c[0] === S.filter);
  body.querySelector("#lcChips").innerHTML = chips.map(([k, v, n]) => `<button class="pill ${k === S.filter ? "gold" : "mute"}" data-f="${k}">${v} ${n}</button>`).join("");
  body.querySelectorAll("[data-f]").forEach((b) => (b.onclick = () => { S.filter = b.dataset.f; drawList(body); }));
  const items = visibleLeads();
  body.querySelector("#lcItems").innerHTML = `<div class="muted lc-sorted">↑ Newest message on top</div>` + (items.length ? items.map((l) => {
    const w = l.waiting_since ? (Date.now() - new Date(l.waiting_since)) / 1000 : null;
    const hit = S.search && S.hits?.[l.id];
    const prev = (l.last_dir === "out" ? "You: " : "") + (l.last_preview || "");
    return `<div class="lc-item${l.id === S.sel ? " on" : ""}${l.unread ? " unread" : ""}" data-id="${l.id}">
      ${av(l)}
      <div class="t"><b>${h(leadName(l))}</b>${l.flag === "flag" ? " 🏳" : l.flag === "good" ? " ⭐" : ""}<div class="m">${hit ? `🔎 ${hl(snippet(hit.text, S.search))}${hit.n > 1 ? ` <span class="muted">(${hit.n})</span>` : ""}` : h(prev)}</div>
        <div class="m s">${l.country_id ? h(countryTag(l.country_id)) + " · " : ""}${S.tab !== "inbox" ? h(personLabel(l.assigned_to, false)) + " · " : ""}<span class="gold-t">${STEP_LABEL[l.step]}</span></div></div>
      <div class="r">${w != null ? `<span class="${rtc(w)}">⏱ ${ago(l.waiting_since)}</span>` : l.last_dir === "out" ? "✓ replied" : ago(l.last_msg_at)}${l.unread && l.assigned_to === me() ? `<div><span class="lc-n">${l.unread}</span></div>` : ""}</div></div>`;
  }).join("") : `<div class="empty">${S.leads.length ? "Nothing matches." : S.tab === "inbox" ? "No leads yet. New leads will appear here with a sound." : "No chats yet."}</div>`);
  body.querySelectorAll(".lc-item").forEach((d) => (d.onclick = () => openLead(body, d.dataset.id)));
  fillAvatars(body.querySelector("#lcItems"));
}
function drawEmpty(body) {
  body.querySelector("#lcConv").innerHTML = `<div class="empty" style="margin:auto">Open a chat on the left</div>`;
  body.querySelector("#lcSide").innerHTML = "";
}

const lead = () => S.leads.find((l) => l.id === S.sel);
const isMine = (l) => l?.assigned_to === me();
const canManage = (l) => S.level === "control" || (S.level === "group_lead" && !isMine(l));   // group-lead scope is enforced by the database
const canStep = (l) => isMine(l) || canManage(l);

async function openLead(body, id) {
  S.sel = id; S.msgs = []; S.files = []; S.note = false;
  let l = lead();
  if (!l) { const { data } = await db.from("lc_leads").select("*").eq("id", id).maybeSingle(); if (!data) return drawEmpty(body); S.leads.unshift(data); l = data; }
  drawList(body);
  body.querySelector("#lcConv").innerHTML = `<div class="lc-ch"></div><div class="lc-msgs" id="lcMsgs"></div><div id="lcReply"></div>`;
  await refreshMsgs(body, true);
  drawSide(body); drawReply(body); drawHead(body);
  if (isMine(l) && (l.unread || alertsState.list.some((a) => a.lead_id === id && !a.read_at))) {
    await db.rpc("lc_mark_read", { p_lead: id }); l.unread = 0; drawList(body); pollAlerts();
  }
}
function drawHead(body) {
  const l = lead(); if (!l) return;
  const w = l.waiting_since ? (Date.now() - new Date(l.waiting_since)) / 1000 : null;
  body.querySelector(".lc-ch").innerHTML = `${av(l)}<div style="flex:1;min-width:0"><b>${h(leadName(l))}</b>
    <div class="muted" style="font-size:12px">${l.tg_username ? "@" + h(l.tg_username) + " · " : ""}${l.source ? (l.personal ? "personal link" : "link " + h(l.source)) + " · " : ""}with ${h(personLabel(l.assigned_to))}</div></div>
    ${w != null ? `<span class="pill ${w > 900 ? "no" : "warn"}">⏱ waiting ${ago(l.waiting_since)}</span>` : ""}${S.level === "see_all" ? `<span class="pill mute">👁 Read-only</span>` : ""}`;
  fillAvatars(body.querySelector(".lc-ch"));
}
async function refreshMsgs(body, first = false) {
  const last = S.msgs.length ? S.msgs[S.msgs.length - 1].id : 0;
  const { data, error } = await db.from("lc_messages").select("*").eq("lead_id", S.sel).gt("id", last).order("id").limit(1000);
  if (error || !data.length) { if (first) drawMsgs(body, true); return; }
  S.msgs.push(...data);
  if (!first && data.some((m) => m.dir === "in") && isMine(lead())) db.rpc("lc_mark_read", { p_lead: S.sel }).then(() => pollAlerts());
  drawMsgs(body, first);
}
const media = {};
async function mediaUrl(path) {
  if (!media[path]) media[path] = db.storage.from("lc-media").download(path).then(({ data }) => (data ? URL.createObjectURL(data) : null));
  return media[path];
}
function drawMsgs(body, first = false) {
  const box = body.querySelector("#lcMsgs"); if (!box) return;
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  let lastDay = "";
  box.innerHTML = S.msgs.map((m) => {
    const d = dayLbl(m.created_at), sep = d !== lastDay ? `<div class="lc-day">${d}</div>` : ""; lastDay = d;
    if (m.dir === "sys") return sep + `<div class="lc-m sys">${hm(m.created_at)} · ${h(m.body)}</div>`;
    if (m.dir === "note") return sep + `<div class="lc-m note">🔒 Internal comment · ${h(personLabel(m.author, false))} · ${hm(m.created_at)}<br>${hl(m.body)}<span class="muted"> — the agent never sees this</span></div>`;
    const att = m.media_path ? `<div class="lc-att" data-path="${h(m.media_path)}" data-kind="${m.kind}" data-name="${h(m.media_name || "")}">${m.kind === "photo" ? "🖼 Loading photo…" : m.kind === "voice" ? "🎤 Voice message" : "📄 " + h(m.media_name || "File")}</div>` : "";
    const who = m.dir === "out" ? (m.author ? h(personLabel(m.author, false)) : "Bot (automatic)") : "";
    return sep + `<div class="lc-m ${m.dir}">${att}${m.body ? `<div class="tx">${hl(m.body)}</div>` : ""}<span class="tm">${hm(m.created_at)}${who ? " · " + who : ""}${m.reply_secs != null ? ` · <span class="${rtc(m.reply_secs)}">reply ${dur(m.reply_secs)}</span>` : ""}</span></div>`;
  }).join("") || `<div class="empty">No messages yet.</div>`;
  box.querySelectorAll(".lc-att[data-path]").forEach(async (a) => {
    const url = await mediaUrl(a.dataset.path); if (!url) { a.textContent = "File not available"; return; }
    const k = a.dataset.kind;
    a.innerHTML = k === "photo" || k === "sticker" ? `<img src="${url}" alt="">` : ["voice", "audio"].includes(k) ? `<audio controls src="${url}"></audio>` : k === "video" ? `<video controls src="${url}"></video>` : `<a href="${url}" download="${h(a.dataset.name || "file")}">📄 ${h(a.dataset.name || "File")} · download</a>`;
    const stick = !box.querySelector(".lc-hl") && (first || atBottom);   // photos load later: stay at the newest message
    a.querySelectorAll("img,audio,video").forEach((x) => x.addEventListener(x.tagName === "IMG" ? "load" : "loadedmetadata", () => { if (stick) box.scrollTop = box.scrollHeight; }, { once: true }));
    const img = a.querySelector("img"); if (img) img.onclick = () => modal("Photo", `<img src="${url}" style="max-width:100%;border-radius:10px">`);
  });
  const mark = first && box.querySelector(".lc-hl");
  if (mark) mark.scrollIntoView({ block: "center" });   // opened from a search: go to the first match
  else if (first || atBottom) box.scrollTop = box.scrollHeight;   // a chat opens at its newest message
}

function drawSide(body) {
  const l = lead(), side = body.querySelector("#lcSide"); if (!l) return;
  const st = canStep(l);
  side.innerHTML = `${l.photo_path ? `<div class="lc-bigav" data-avatar="${h(l.photo_path)}"></div>` : ""}<h3 style="margin:0">${h(leadName(l))}</h3><div class="muted" style="font-size:12.5px">${l.tg_username ? "@" + h(l.tg_username) + " · " : ""}Telegram</div>
    <h4>Step</h4><div class="lc-steps">${STEPS.map(([k, v], i) => { const cur = STEPS.findIndex((s) => s[0] === l.step); return `<button ${st ? "" : "disabled"} data-step="${k}" class="${k === l.step ? "cur" : k !== "lost" && i < cur && l.step !== "lost" ? "done" : ""}${k === "lost" ? " lost" : ""}">${k === l.step ? "● " : k !== "lost" && i < cur && l.step !== "lost" ? "✓ " : k === "lost" ? "✕ " : ""}${v}</button>`; }).join("")}</div>
    <h4>Details</h4><div class="lc-kv"><span>With</span><span>${h(personLabel(l.assigned_to))}</span><span>Came</span><span>${dayLbl(l.created_at)} ${hm(l.created_at)}</span>
      <span>Country</span><span>${h(countryTag(l.country_id) || "–")}</span><span>Source</span><span>${l.personal ? "Personal link" : h(l.source || "Bot")}</span><span>First reply</span><span class="${rtc(l.first_reply_secs)}">${dur(l.first_reply_secs)}</span><span>Language</span><span>${h(l.lang || "–")}</span></div>
    <h4>Player ID & note</h4>${st ? `<input id="lcPid" placeholder="Player ID (when registered)" value="${h(l.player_id || "")}"><textarea id="lcNote" rows="3" placeholder="Note" style="margin-top:6px">${h(l.note || "")}</textarea><button class="btn ghost sm" id="lcSaveLead" style="margin-top:6px">Save</button>`
      : `<div class="lc-kv"><span>Player ID</span><span>${h(l.player_id || "–")}</span><span>Note</span><span>${h(l.note || "–")}</span></div>`}
    ${canManage(l) ? `<h4>Actions</h4><div class="lc-act"><select id="lcGiveTo"><option value="">Give to another…</option>${giveTargets(l).map((p) => `<option value="${p.member_id}">${h(p.chat_name)} (${h(p.full_name || "")})</option>`).join("")}</select>
      ${state.lc.chat_name ? `<button class="btn sm" id="lcTake">✋ Take over chat</button>` : ""}
      <div class="row"><button class="btn ghost sm" data-flag="${l.flag === "flag" ? "" : "flag"}">${l.flag === "flag" ? "Remove flag" : "🏳 Flag"}</button><button class="btn ghost sm" data-flag="${l.flag === "good" ? "" : "good"}">${l.flag === "good" ? "Remove ⭐" : "⭐ Good example"}</button></div></div>` : ""}`;
  fillAvatars(side);
  side.querySelector(".lc-bigav")?.addEventListener("click", async () => { const u = await mediaUrl(l.photo_path); if (u) modal(leadName(l), `<img src="${u}" style="max-width:100%;border-radius:12px">`); });
  side.querySelectorAll("[data-step]").forEach((b) => (b.onclick = async () => {
    const { error } = await db.rpc("lc_set_step", { p_lead: l.id, p_step: b.dataset.step });
    if (error) return toast(errText(error), "error");
    l.step = b.dataset.step; drawSide(body); drawList(body);
  }));
  side.querySelector("#lcSaveLead")?.addEventListener("click", async (e) => withBusy(e.target, async () => {
    const { error } = await db.rpc("lc_update_lead", { p_lead: l.id, p_player_id: side.querySelector("#lcPid").value, p_note: side.querySelector("#lcNote").value });
    if (error) return toast(errText(error), "error");
    l.player_id = side.querySelector("#lcPid").value.trim() || null; l.note = side.querySelector("#lcNote").value.trim() || null; toast("Saved");
  }));
  const give = async (to) => {
    const { error } = await db.rpc("lc_give", { p_lead: l.id, p_to: to });
    if (error) return toast(errText(error), "error");
    l.assigned_to = to; l.unread = 0; toast(to === me() ? "The chat is yours now" : "Chat given"); await refreshMsgs(body); drawSide(body); drawReply(body); drawHead(body); drawList(body);
  };
  side.querySelector("#lcGiveTo")?.addEventListener("change", (e) => { if (e.target.value && confirm(`Give this chat to ${e.target.selectedOptions[0].text}?`)) give(e.target.value); else e.target.value = ""; });
  side.querySelector("#lcTake")?.addEventListener("click", () => { if (confirm("Take over this chat? It will move to you and you will answer the agent.")) give(me()); });
  side.querySelectorAll("[data-flag]").forEach((b) => (b.onclick = async () => {
    const { error } = await db.rpc("lc_set_flag", { p_lead: l.id, p_flag: b.dataset.flag || null });
    if (error) return toast(errText(error), "error");
    l.flag = b.dataset.flag || null; drawSide(body); drawList(body);
  }));
}
// move many chats at once: all of one person's chats, the ones that came between two dates, or the ones ticked
function bulkTransfer(body) {
  const ppl = S.plist.filter((p) => p.chat_name && p.level).sort((a, b) => a.chat_name.localeCompare(b.chat_name));
  const opt = (p) => `<option value="${p.member_id}">${h(p.chat_name)} (${h(p.full_name || "")})</option>`;
  const { el, close } = modal("Transfer chats", `<p class="muted" style="margin-top:0">The chats move to the new person with their whole history. The agents notice nothing; the next reply comes from the new chat name.</p>
    <div class="form-grid"><div class="field"><label>From</label><select id="bkFrom"><option value="">Choose…</option>${S.level === "control" ? `<option value="none">Not given out</option>` : ""}${ppl.map(opt).join("")}</select></div>
      <div class="field"><label>To</label><select id="bkTo"><option value="">Choose…</option>${ppl.map(opt).join("")}</select></div></div>
    <div class="row" style="gap:8px;margin-top:10px;align-items:flex-end;flex-wrap:wrap"><div class="field" style="margin:0"><label>Came from</label><input type="date" id="bkD1"></div>
      <div class="field" style="margin:0"><label>To</label><input type="date" id="bkD2"></div>
      <button class="btn ghost sm" id="bkAll">All dates</button><button class="btn ghost sm" id="bkToday">Today</button><button class="btn ghost sm" id="bkMonth">This month</button></div>
    <div id="bkList" style="margin-top:12px;max-height:320px;overflow:auto"></div>
    <div class="row" style="margin-top:14px;justify-content:flex-end;gap:10px"><span class="msg" id="bkMsg"></span><button class="btn" id="bkGo" disabled>Transfer</button></div>`);
  el.style.maxWidth = "760px";
  const $ = (x) => el.querySelector(x), msk = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow" }).format(new Date(d));
  let leads = [];
  const ticked = () => [...el.querySelectorAll("[data-bk]:checked")].map((x) => x.dataset.bk);
  const sync = () => {
    const n = ticked().length, to = $("#bkTo").value;
    $("#bkGo").disabled = !n || !to || to === $("#bkFrom").value;
    $("#bkGo").textContent = n ? `Transfer ${n} chat${n > 1 ? "s" : ""}` : "Transfer";
  };
  const draw = () => {
    const d1 = $("#bkD1").value, d2 = $("#bkD2").value;
    const inRange = (l) => (!d1 || msk(l.created_at) >= d1) && (!d2 || msk(l.created_at) <= d2);
    $("#bkList").innerHTML = !$("#bkFrom").value ? `<div class="muted">Choose who the chats are with now.</div>` : leads.length ? `<label class="row" style="gap:8px;margin:0 0 6px"><input type="checkbox" id="bkAllBox"> <b>Select all shown</b></label>
      <table class="lc-bk"><thead><tr><th></th><th>Agent</th><th>Came</th><th>Last message</th><th>Step</th></tr></thead><tbody>${leads.filter(inRange).map((l) => `<tr>
        <td><input type="checkbox" data-bk="${l.id}" checked></td><td>${h(leadName(l))}${l.country_id ? ` <span class="muted">${h(countryTag(l.country_id))}</span>` : ""}</td>
        <td>${h(fmtDay(l.created_at))}</td><td>${h(l.last_msg_at ? fmtDay(l.last_msg_at) : "–")}</td><td>${STEP_LABEL[l.step]}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">No chats came in these dates.</td></tr>`}</tbody></table>` : `<div class="muted">No chats.</div>`;
    const all = $("#bkAllBox"); if (all) { all.checked = true; all.onchange = () => { el.querySelectorAll("[data-bk]").forEach((x) => (x.checked = all.checked)); sync(); }; }
    el.querySelectorAll("[data-bk]").forEach((x) => (x.onchange = sync));
    sync();
  };
  $("#bkFrom").onchange = async () => {
    const f = $("#bkFrom").value; leads = [];
    if (f) {
      let qy = db.from("lc_leads").select("id,first_name,last_name,tg_username,country_id,created_at,last_msg_at,step").order("created_at", { ascending: false }).limit(5000);
      qy = f === "none" ? qy.is("assigned_to", null) : qy.eq("assigned_to", f);
      leads = (await qy).data || [];
    }
    draw();
  };
  const today = msk(new Date());
  const range = (a, b) => { for (const [i, v] of [["#bkD1", a], ["#bkD2", b]]) { $(i).value = v; $(i).dispatchEvent(new Event("input")); } draw(); };
  $("#bkAll").onclick = () => range("", ""); $("#bkToday").onclick = () => range(today, today); $("#bkMonth").onclick = () => range(today.slice(0, 8) + "01", today);
  $("#bkD1").onchange = draw; $("#bkD2").onchange = draw; $("#bkTo").onchange = sync;
  $("#bkGo").onclick = () => withBusy($("#bkGo"), async () => {
    const ids = ticked(), to = $("#bkTo").value, name = $("#bkTo").selectedOptions[0].text;
    if (!confirm(`Transfer ${ids.length} chat${ids.length > 1 ? "s" : ""} to ${name}?`)) return;
    let ok = 0; const bad = [];
    for (const id of ids) {
      $("#bkMsg").textContent = `Moving ${ok + bad.length + 1} of ${ids.length}…`;
      const { error } = await db.rpc("lc_give", { p_lead: id, p_to: to });
      if (error) bad.push(errText(error)); else ok++;
    }
    close();
    toast(bad.length ? `${ok} moved · ${bad.length} not moved: ${bad[0]}` : `${ok} chat${ok > 1 ? "s" : ""} moved to ${name}`, bad.length ? "error" : undefined);
    await loadLeads(); drawList(body); if (S.sel) openLead(body, S.sel);
  });
  draw();
}
const fmtDay = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Moscow" });

function giveTargets(l) {   // control: anyone in Lead chats; group lead: the list is already only their group (the database checks it again)
  return S.plist.filter((p) => p.chat_name && p.level && p.member_id !== l.assigned_to).sort((a, b) => a.chat_name.localeCompare(b.chat_name));
}

// ---------- Reply box: text, photos, files, voice; paste, drag & drop ----------
function drawReply(body) {
  const l = lead(), box = body.querySelector("#lcReply"); if (!l || !box) return;
  const mine = isMine(l), mng = canManage(l);
  if (!mine && !mng) { box.innerHTML = S.level === "see_all" ? `<div class="lc-ro">👁 Read-only · you can read this chat but not write</div>` : ""; return; }
  const noteOnly = !mine;
  const quick = (S.cfg.quick || []).filter((x) => x && x.t);
  box.innerHTML = `${mine && quick.length ? `<div class="lc-quick">${quick.map((x, i) => `<button class="pill mute" data-q="${i}">${h(x.t)}</button>`).join("")}</div>` : ""}
    <div class="lc-files" id="lcFiles"></div>
    <div class="lc-reply${noteOnly || S.note ? " note" : ""}" id="lcDrop">
      ${mine ? `<button class="btn ghost sm" id="lcAttach" title="Photo or file">📎</button><button class="btn ghost sm" id="lcRec" title="Record a voice message">🎤</button>` : ""}
      <textarea id="lcText" rows="1" placeholder="${noteOnly || S.note ? "Internal comment (the agent never sees this)…" : `Write to the agent… (sent as “${h(state.lc.chat_name)}”) · paste or drop photos here`}"></textarea>
      ${mine && mng ? `<label class="lc-notesw" title="Internal comment instead of a message"><input type="checkbox" id="lcNoteSw"${S.note ? " checked" : ""}> 🔒</label>` : ""}
      <button class="btn sm" id="lcSend">${noteOnly || S.note ? "Add comment" : "Send"}</button>
      <input type="file" id="lcFile" multiple hidden></div>`;
  const ta = box.querySelector("#lcText");
  ta.oninput = () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 160) + "px"; };
  ta.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); box.querySelector("#lcSend").click(); } };
  box.querySelectorAll("[data-q]").forEach((b) => (b.onclick = () => { ta.value = (ta.value ? ta.value + "\n" : "") + quick[+b.dataset.q].x; ta.oninput(); ta.focus(); }));
  box.querySelector("#lcNoteSw")?.addEventListener("change", (e) => { S.note = e.target.checked; drawReply(body); });
  if (mine && !S.note) {
    const fi = box.querySelector("#lcFile");
    box.querySelector("#lcAttach").onclick = () => fi.click();
    fi.onchange = () => { addFiles(body, [...fi.files]); fi.value = ""; };
    ta.addEventListener("paste", (e) => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); addFiles(body, fs); } });
    const drop = body.querySelector(".lc-conv");
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("drag"); };
    drop.ondragleave = (e) => { if (!drop.contains(e.relatedTarget)) drop.classList.remove("drag"); };
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("drag"); addFiles(body, [...(e.dataTransfer?.files || [])]); };
    box.querySelector("#lcRec").onclick = () => record(body);
  }
  drawFiles(body);
  box.querySelector("#lcSend").onclick = (e) => withBusy(e.target, async () => {
    const text = ta.value.trim();
    if (noteOnly || S.note) {
      if (!text) return;
      const { error } = await db.rpc("lc_add_note", { p_lead: l.id, p_body: text });
      if (error) return toast(errText(error), "error");
      ta.value = ""; await refreshMsgs(body); return;
    }
    if (!text && !S.files.length) return;
    try {
      const files = [];
      for (const [i, f] of S.files.entries()) {
        const path = `${l.id}/${Date.now()}-${i}-${safe(f.name)}`;
        const { error } = await db.storage.from("lc-media").upload(path, f.blob, { contentType: f.mime, upsert: false });
        if (error) throw error;
        files.push({ path, name: f.name, mime: f.mime, kind: f.kind });
      }
      const { error } = await db.functions.invoke("lead-bot/send", { body: { lead_id: l.id, text, files } });
      if (error) throw new Error(await fnErr(error));
      ta.value = ""; ta.oninput(); S.files = []; drawFiles(body);
      l.waiting_since = null; l.unread = 0; if (l.step === "new") l.step = "contacted";
      await refreshMsgs(body); drawHead(body); drawSide(body); drawList(body);
    } catch (err) { toast("Not sent: " + errText(err), "error"); }
  });
}
const kindOf = (mime, voice) => (voice ? "voice" : /^image\/(jpeg|png|webp)$/.test(mime) ? "photo" : /^video\//.test(mime) ? "video" : /^audio\//.test(mime) ? "audio" : "document");
async function shrink(file) {   // photos: max 1600 px, JPEG, so storage lasts longer
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 300 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const b = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
    return b && b.size < file.size ? new File([b], (file.name || "photo").replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch { return file; }
}
async function addFiles(body, list) {
  for (const f0 of list.slice(0, 10 - S.files.length)) {
    if (f0.size > 45 * 1024 * 1024) { toast(`${f0.name} is too large (max 45 MB)`, "error"); continue; }
    const f = await shrink(f0), mime = f.type || "application/octet-stream";
    S.files.push({ blob: f, name: f.name || (mime.startsWith("image/") ? "screenshot.jpg" : "file"), mime, kind: kindOf(mime), url: mime.startsWith("image/") ? URL.createObjectURL(f) : null });
  }
  drawFiles(body);
}
function drawFiles(body) {
  const box = body.querySelector("#lcFiles"); if (!box) return;
  box.innerHTML = S.files.map((f, i) => `<div class="lc-file">${f.url ? `<img src="${f.url}">` : `<span>${f.kind === "voice" ? "🎤" : "📄"}</span>`}<small>${h(f.kind === "voice" ? "Voice message " + (f.secs || "") + "s" : f.name)}</small><button data-rm="${i}" title="Remove">✕</button></div>`).join("");
  box.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = () => { S.files.splice(+b.dataset.rm, 1); drawFiles(body); }));
}
let recLib = null;
async function record(body) {
  const btn = body.querySelector("#lcRec");
  if (S.rec) { S.rec.stop(); return; }
  try {
    recLib ||= new Promise((res, rej) => { const s = document.createElement("script"); s.src = "js/vendor/opus/recorder.min.js"; s.onload = () => res(window.Recorder); s.onerror = rej; document.head.appendChild(s); });
    const Recorder = await recLib;
    if (!Recorder?.isRecordingSupported()) return toast("Voice recording is not supported in this browser", "error");
    const rec = new Recorder({ encoderPath: "js/vendor/opus/encoderWorker.min.js", encoderApplication: 2048, numberOfChannels: 1 });
    const t0 = Date.now();
    rec.ondataavailable = (arr) => {
      const secs = Math.round((Date.now() - t0) / 1000);
      S.files.push({ blob: new Blob([arr], { type: "audio/ogg" }), name: `voice-${Date.now()}.ogg`, mime: "audio/ogg", kind: "voice", secs });
      drawFiles(body);
    };
    rec.onstop = () => { S.rec = null; clearInterval(S.recT); btn.textContent = "🎤"; btn.classList.remove("rec"); };
    await rec.start();
    S.rec = rec; btn.classList.add("rec");
    S.recT = setInterval(() => (btn.textContent = `■ ${Math.round((Date.now() - t0) / 1000)}s`), 500);
  } catch (e) { S.rec = null; toast("Microphone not available: " + errText(e), "error"); }
}

// ---------- Dashboard ----------
async function dashboard(body) {
  const { data: leads } = await db.from("lc_leads").select("*").limit(10000);
  const groups = state.lists.groups || [];
  const now = new Date(), mStart = new Date(now.getFullYear(), now.getMonth(), 1), dStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const ranges = { today: [dStart, null], month: [mStart, null], last: [new Date(now.getFullYear(), now.getMonth() - 1, 1), mStart], all: [new Date(2000, 0, 1), null] };
  const draw = () => {
    const [from, to] = ranges[S.range || "month"], g = S.group || "", ct = S.country || "";
    const groupOf = (mid) => S.byMember[mid]?.group_id ?? S.P?.memById?.[mid]?.group_id;
    const inC = (l) => !ct || (ct === "none" ? !l.country_id : String(l.country_id) === ct);
    const L = (leads || []).filter((l) => new Date(l.created_at) >= from && (!to || new Date(l.created_at) < to) && (!g || String(groupOf(l.assigned_to)) === g) && inC(l));
    const waitingNow = (leads || []).filter((l) => l.waiting_since && (!g || String(groupOf(l.assigned_to)) === g) && inC(l));
    const cIds = [...new Set((leads || []).map((l) => l.country_id).filter(Boolean))];
    const fr = L.filter((l) => l.first_reply_secs != null), avg = fr.length ? fr.reduce((s, l) => s + l.first_reply_secs, 0) / fr.length : null;
    const onTime = fr.length ? Math.round((100 * fr.filter((l) => l.first_reply_secs <= 300).length) / fr.length) : null;
    const fd = L.filter((l) => l.step === "first_deposit").length;
    const lim = (S.cfg.alert_min || 15) * 60;
    const people = {}; L.forEach((l) => { const k = l.assigned_to || "none"; (people[k] ||= []).push(l); });
    body.innerHTML = `<div class="row" style="gap:8px;margin-bottom:14px"><select id="dRange" style="width:auto">${[["today", "Today"], ["month", "This month"], ["last", "Last month"], ["all", "All time"]].map(([k, v]) => `<option value="${k}"${k === (S.range || "month") ? " selected" : ""}>${v}</option>`).join("")}</select>
      ${cIds.length ? `<select id="dCountry" style="width:auto"><option value="">All countries</option>${cIds.map((id) => `<option value="${id}"${String(id) === ct ? " selected" : ""}>${h(countryTag(id))}</option>`).join("")}<option value="none"${ct === "none" ? " selected" : ""}>No country</option></select>` : ""}
      ${S.level !== "group_lead" ? `<select id="dGroup" style="width:auto"><option value="">All groups</option>${groups.map((x) => `<option value="${x.id}"${String(x.id) === g ? " selected" : ""}>${h(x.name)}</option>`).join("")}</select>` : ""}</div>
    <div class="grid g4" style="margin-bottom:16px">
      <div class="card gold kpi"><div class="lbl">New leads</div><div class="val">${L.length}</div><div class="sub">${L.filter((l) => l.personal).length} via personal links</div></div>
      <div class="card kpi"><div class="lbl">First reply · average</div><div class="val ${rtc(avg)}">${dur(avg)}</div><div class="sub">${onTime != null ? onTime + "% under 5 min · " : ""}working time only</div></div>
      <div class="card kpi"><div class="lbl">Waiting for a reply now</div><div class="val ${waitingNow.length ? "lc-bad" : ""}">${waitingNow.length}</div><div class="sub">${waitingNow.filter((l) => (Date.now() - new Date(l.waiting_since)) / 1000 > lim).length} waiting over ${lim / 60} min</div></div>
      <div class="card kpi"><div class="lbl">Chat → first deposit</div><div class="val">${L.length ? ((100 * fd) / L.length).toFixed(1) + "%" : "–"}</div><div class="sub">${fd} leads made a first deposit</div></div></div>
    <div class="card" style="margin-bottom:16px"><div class="spread"><h3 style="margin:0">Steps · click one to see those chats</h3></div>
      <div class="lc-funnel">${STEPS.map(([k, v]) => { const n = L.filter((l) => l.step === k).length; return `<button class="lc-stage ${k}" data-st="${k}"><div class="l">${v}</div><div class="n">${n}</div><div class="bar"><i style="width:${L.length ? (100 * n) / L.length : 0}%"></i></div><div class="p">${L.length ? Math.round((100 * n) / L.length) : 0}%</div></button>`; }).join("")}</div></div>
    <div class="card"><div class="spread"><h3 style="margin:0">Per person</h3><span class="muted" style="font-size:12.5px">First reply = working minutes from the agent's first message to the first answer</span></div>
      <div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>Person</th><th class="n">Leads</th><th class="n">First reply · avg</th><th class="n">Open</th><th class="n">Waiting now</th><th class="n">Registered</th><th class="n">First deposits</th><th class="n">Conversion</th></tr></thead><tbody>
      ${Object.entries(people).sort((a, b) => b[1].length - a[1].length).map(([mid, ls]) => { const f = ls.filter((l) => l.first_reply_secs != null), a = f.length ? f.reduce((s, l) => s + l.first_reply_secs, 0) / f.length : null, d = ls.filter((l) => l.step === "first_deposit").length;
        return `<tr><td><b>${mid === "none" ? "Not given out" : h(personLabel(mid))}</b></td><td class="n">${ls.length}</td><td class="n"><b class="${rtc(a)}">${dur(a)}</b></td><td class="n">${ls.filter((l) => !["first_deposit", "lost"].includes(l.step)).length}</td><td class="n">${waitingNow.filter((l) => (l.assigned_to || "none") === mid).length || "–"}</td><td class="n">${ls.filter((l) => ["registered", "first_deposit"].includes(l.step)).length}</td><td class="n"><b>${d}</b></td><td class="n">${Math.round((100 * d) / ls.length)}%</td></tr>`; }).join("") || `<tr><td colspan="8" class="empty">No leads in this period.</td></tr>`}
      </tbody></table></div></div>`;
    body.querySelector("#dRange").onchange = (e) => { S.range = e.target.value; draw(); };
    body.querySelector("#dGroup")?.addEventListener("change", (e) => { S.group = e.target.value; draw(); });
    body.querySelector("#dCountry")?.addEventListener("change", (e) => { S.country = e.target.value; draw(); });
    const chatTab = S.level === "group_lead" ? "team" : "all";
    body.querySelectorAll("[data-st]").forEach((b) => (b.onclick = () => (location.hash = `#/chats?tab=${chatTab}&step=${b.dataset.st}`)));
  };
  draw();
}

// ---------- People & access (control) ----------
async function people(body) {
  const P = S.P || (await loadPeople());
  const today = await q(db.rpc("lc_workday_today")).catch(() => []);
  const started = Object.fromEntries(today.map((w) => [w.member_id, w]));
  const rows = S.plist.slice().sort((a, b) => (a.full_name || "").localeCompare(b.full_name || ""));
  const inList = new Set(rows.map((r) => r.member_id));
  const others = (P.members || []).filter((m) => m.status === "active" && !inList.has(m.id)).sort((a, b) => memberName(a, P).localeCompare(memberName(b, P)));
  const next = rows.filter((r) => r.receives && r.chat_name).sort((a, b) => (a.last_given_at || "") < (b.last_given_at || "") ? -1 : 1)[0];
  const bot = S.cfg.bot_username;
  body.innerHTML = `<div class="card" style="margin-bottom:16px"><h3 style="margin-top:0">Give access</h3><div class="row" style="gap:8px;flex-wrap:wrap">
      <select id="pAdd" style="min-width:260px"><option value="">Choose a person…</option>${others.map((m) => `<option value="${m.id}">${h(memberName(m, P))}</option>`).join("")}</select>
      <select id="pLvl" style="width:auto">${Object.entries(LEVELS).reverse().map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select>
      <label class="switch"><input type="checkbox" id="pRcv" checked><span class="sw-track"><span class="sw-knob"></span></span>Receives leads</label>
      <button class="btn sm" id="pAddBtn">Give access</button></div>
      <p class="muted" style="font-size:12.5px;margin-bottom:0">New leads go in equal turns to everyone with <b>Receives leads</b> on, online or not. ${next ? `Next in turn: <b>${h(next.chat_name)}</b>.` : ""} Personal links don't use a turn.</p></div>
    <div class="card"><div class="table-wrap"><table><thead><tr><th>Person</th><th>Chat name</th><th>Access</th><th>Receives leads</th><th class="n">Leads today</th><th class="n">This month</th><th>Started today</th><th>Telegram nudges</th><th>Personal link</th></tr></thead><tbody>
    ${rows.map((r) => { const w = started[r.member_id]; return `<tr data-m="${r.member_id}"><td><b>${h(r.full_name || r.email)}</b></td>
      <td>${r.chat_name ? h(r.chat_name) : `<span class="muted">not chosen yet</span>`} <button class="btn plain sm" data-rn>Rename</button></td>
      <td><select data-lvl style="width:auto">${Object.entries(LEVELS).map(([k, v]) => `<option value="${k}"${k === r.level ? " selected" : ""}>${v}</option>`).join("")}<option value="">✕ Remove access</option></select></td>
      <td><label class="switch"><input type="checkbox" data-rcv${r.receives ? " checked" : ""}><span class="sw-track"><span class="sw-knob"></span></span>${r.receives ? "On" : "Off"}</label></td>
      <td class="n">${r.given_today}</td><td class="n">${r.given_month}</td>
      <td>${w ? `${hm(w.first_open)}${w.late ? ` <span class="pill warn">late</span>` : ""}` : `<span class="muted">not yet</span>`}</td>
      <td>${r.tg_linked ? `<span class="pill ok">✓ linked</span>` : `<span class="muted">–</span>`}</td>
      <td>${bot && r.chat_name ? `<button class="btn plain sm" data-copy="https://t.me/${h(bot)}?start=${h(r.ref_code)}">Copy link</button>` : "–"}</td></tr>`; }).join("") || `<tr><td colspan="9" class="empty">Nobody has access yet.</td></tr>`}</tbody></table></div></div>`;
  const save = async (mid, lvl, rcv, name) => {
    const { error } = await db.rpc("lc_set_person", { p_member: mid, p_level: lvl || null, p_receives: !!rcv, p_chat_name: name || null });
    if (error) { toast(errText(error), "error"); return false; }
    toast("Saved"); S.plist = await q(db.rpc("lc_people_list")); S.byMember = Object.fromEntries(S.plist.map((p) => [p.member_id, p])); people(body); return true;
  };
  body.querySelector("#pAddBtn").onclick = () => { const m = body.querySelector("#pAdd").value; if (!m) return toast("Choose a person", "error"); save(m, body.querySelector("#pLvl").value, body.querySelector("#pRcv").checked); };
  body.querySelectorAll("tr[data-m]").forEach((tr) => {
    const mid = tr.dataset.m, r = S.byMember[mid];
    tr.querySelector("[data-lvl]").onchange = (e) => { if (!e.target.value && !confirm("Remove this person's Lead chats access? Their chat name stays reserved.")) { e.target.value = r.level; return; } save(mid, e.target.value, e.target.value ? r.receives : false); };
    tr.querySelector("[data-rcv]").onchange = (e) => save(mid, r.level, e.target.checked);
    tr.querySelector("[data-rn]").onclick = () => { const n = prompt("New chat name (agents will see it):", r.chat_name || ""); if (n && n.trim()) save(mid, r.level, r.receives, n.trim()); };
    tr.querySelector("[data-copy]")?.addEventListener("click", (e) => { navigator.clipboard.writeText(e.target.dataset.copy); toast("Link copied"); });
  });
}

// ---------- Settings (control) ----------
function settings(body) {
  const c = S.cfg, days = c.days || [1, 2, 3, 4, 5, 6, 7];
  const D = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  body.innerHTML = `<div class="card" style="max-width:820px"><h3 style="margin-top:0">Working time (Moscow)</h3>
    <p class="muted" style="font-size:13px;line-height:1.6">Each person's day starts when they first open Hive between the two start times (earlier counts from the first time; not opened by the second time = starts there anyway and shows as late). Reply time and delay alerts only count working time.</p>
    <div class="form-grid"><div class="field"><label>Day can start from</label><input type="time" id="sFrom" value="${h(c.start_from || "09:00")}"></div>
      <div class="field"><label>Latest start (late after)</label><input type="time" id="sBy" value="${h(c.start_by || "12:00")}"></div>
      <div class="field"><label>Day ends at</label><input type="time" id="sEnd" value="${h(c.end || "18:00")}"></div>
      <div class="field"><label>Delay alert after (working minutes)</label><input type="number" min="1" max="600" id="sAl" value="${h(c.alert_min ?? 15)}"></div></div>
    <div class="field" style="margin-top:10px"><label>Working days</label><div class="row" style="gap:6px">${D.map((d, i) => `<label class="switch"><input type="checkbox" data-day="${i + 1}"${days.includes(i + 1) ? " checked" : ""}><span class="sw-track"><span class="sw-knob"></span></span>${d}</label>`).join("")}</div></div>
    <h3>Bot messages</h3>
    <div class="field"><label>Welcome (when an agent presses Start)</label><textarea id="sWel" rows="3">${h(c.welcome || "")}</textarea></div>
    <div class="field" style="margin-top:10px"><label>Automatic answer outside working time ({name} = the person's chat name)</label><textarea id="sAway" rows="3">${h(c.away || "")}</textarea></div>
    <h3>Country question</h3>
    <p class="muted" style="font-size:13px;line-height:1.6">Tick the countries the bot shows as buttons after <b>Start</b>. The lead goes in equal turns to the people who handle that country (<b>Members → Countries</b>); if nobody does, or the agent picks “Other”, to everyone in turn. With no country ticked, the bot doesn't ask. You can change the button text.</p>
    <div class="lc-ctry">${(state.lists.countries || []).filter((x) => x.active !== false).map((x) => { const cur = (c.countries || []).find((y) => y.id === x.id);
      return `<label class="lc-ctry-row"><input type="checkbox" data-cid="${x.id}"${cur ? " checked" : ""}><input data-clabel="${x.id}" value="${h(cur?.label || `${flag(x.name)} ${x.name}`.trim())}" maxlength="40"></label>`; }).join("")}</div>
    <div class="form-grid" style="margin-top:10px"><div class="field"><label>Question</label><input id="sCq" value="${h(c.country_q || "Which country are you from? 👇")}"></div>
      <div class="field"><label>“Other” button</label><input id="sCo" value="${h(c.other_label || "🌍 Other")}" maxlength="40"></div></div>
    <div class="field" style="margin-top:10px"><label>After the agent chooses ({name} = the person's chat name)</label><input id="sCa" value="${h(c.after_country || "Thank you! {name} will answer you shortly 🙏")}"></div>
    <h3>Quick replies</h3><p class="muted" style="font-size:13px">One per line: <b>Button | text</b>. Example: <i>🔗 Registration link | Register here: https://…</i></p>
    <textarea id="sQuick" rows="6">${h((c.quick || []).map((x) => `${x.t} | ${x.x}`).join("\n"))}</textarea>
    <button class="btn" id="sSave" style="margin-top:14px">Save settings</button></div>`;
  body.querySelector("#sSave").onclick = (e) => withBusy(e.target, async () => {
    const quick = body.querySelector("#sQuick").value.split("\n").map((l) => l.split("|")).filter((p) => p.length >= 2 && p[0].trim()).map((p) => ({ t: p[0].trim().slice(0, 40), x: p.slice(1).join("|").trim() }));
    const cfg = { start_from: body.querySelector("#sFrom").value, start_by: body.querySelector("#sBy").value, end: body.querySelector("#sEnd").value,
      alert_min: Math.max(1, +body.querySelector("#sAl").value || 15), days: [...body.querySelectorAll("[data-day]:checked")].map((x) => +x.dataset.day),
      welcome: body.querySelector("#sWel").value.trim(), away: body.querySelector("#sAway").value.trim(), quick,
      countries: [...body.querySelectorAll("[data-cid]:checked")].map((x) => ({ id: +x.dataset.cid, label: body.querySelector(`[data-clabel="${x.dataset.cid}"]`).value.trim().slice(0, 40) || countryName(+x.dataset.cid) })),
      country_q: body.querySelector("#sCq").value.trim(), other_label: body.querySelector("#sCo").value.trim() || "🌍 Other", after_country: body.querySelector("#sCa").value.trim() };
    if (!(cfg.start_from < cfg.start_by && cfg.start_by < cfg.end)) return toast("Times must be in order: start from < latest start < end", "error");
    const { error } = await db.rpc("lc_save_settings", { p_cfg: cfg });
    if (error) return toast(errText(error), "error");
    await loadLc(); S.cfg = state.lc.cfg; toast("Settings saved");
  });
}

// ---------- Bot (control) ----------
function bot(body) {
  const u = S.cfg.bot_username;
  body.innerHTML = `<div class="card" style="max-width:820px"><h3 style="margin-top:0">Company bot ${u ? `<span class="pill ok">✓ connected · @${h(u)}</span>` : `<span class="pill warn">not connected yet</span>`}</h3>
    ${u ? `<p>Public link for banners and ads: <b class="gold-t">https://t.me/${h(u)}</b> <button class="btn plain sm" id="bCopy">Copy</button></p>` : ""}
    <ol class="lc-steps-help"><li>In Telegram, open <b>@BotFather</b> → <b>/newbot</b> → choose the name and username. BotFather gives a <b>token</b>. Don't paste it anywhere else.</li>
      <li>Supabase → <b>Edge Functions → Secrets</b>: add <b>TG_BOT_TOKEN</b> (the token) and <b>TG_WEBHOOK_SECRET</b> (any long random text).</li>
      <li>Supabase → <b>Edge Functions</b>: deploy the <b>lead-bot</b> function (Claude gives you the code), with <b>Verify JWT off</b>.</li>
      <li>Press <b>Connect bot</b> below. Hive tells Telegram to send the bot's messages to Hive.</li></ol>
    <button class="btn" id="bConnect">${u ? "Reconnect bot" : "Connect bot"}</button>
    <p class="muted" style="font-size:12.5px;margin-bottom:0">To stop the bot completely, delete the lead-bot function in Supabase, or revoke the token in @BotFather. Hive keeps working.</p></div>`;
  body.querySelector("#bCopy")?.addEventListener("click", () => { navigator.clipboard.writeText(`https://t.me/${u}`); toast("Link copied"); });
  body.querySelector("#bConnect").onclick = (e) => withBusy(e.target, async () => {
    const { data, error } = await db.functions.invoke("lead-bot/setup", { body: {} });
    if (error) return toast("Not connected: " + (await fnErr(error)), "error");
    await loadLc(); S.cfg = state.lc.cfg; toast(`Connected to @${data.bot}`); bot(body);
  });
}

// ---------- History (control) ----------
async function history(body) {
  const ev = await q(db.from("lc_events").select("*").order("at", { ascending: false }).limit(300));
  const ids = [...new Set(ev.map((e) => e.lead_id).filter(Boolean))];
  const ls = ids.length ? await q(db.from("lc_leads").select("id,first_name,last_name,tg_username").in("id", ids)) : [];
  const lb = Object.fromEntries(ls.map((l) => [l.id, leadName(l)]));
  const LBL = { new_lead: "New lead given out", given_out: "Waiting lead given out", give: "Chat given", take_over: "Took over chat", step: "Step changed", flag: "Flag", person: "Access changed", access_removed: "Access removed", settings: "Settings changed", chat_name: "Chat name chosen" };
  const det = (e) => { const d = e.details || {};
    if (e.action === "step") return `${STEP_LABEL[d.from] || d.from} → ${STEP_LABEL[d.to] || d.to}`;
    if (e.action === "person") return [d.old_level !== d.level ? `${LEVELS[d.old_level] || "no access"} → ${LEVELS[d.level]}` : "", d.old_receives !== d.receives ? `leads ${d.receives ? "on" : "off"}` : "", d.name && d.name !== d.old_name ? `name “${d.name}”` : ""].filter(Boolean).join(" · ");
    if (e.action === "give") return `from ${personLabel(d.from)}`;
    if (e.action === "chat_name") return `“${d.name}”`;
    if (e.action === "flag") return d.flag === "good" ? "⭐ good example" : d.flag ? "🏳 flagged" : "removed";
    if (e.action === "new_lead") return d.personal ? "personal link" : d.source ? "link " + d.source : "";
    return ""; };
  body.innerHTML = `<div class="card"><div class="table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Lead</th><th>Person</th><th>Details</th></tr></thead><tbody>
    ${ev.map((e) => `<tr><td>${dayLbl(e.at)} ${hm(e.at)}</td><td>${e.actor ? h(personLabel(e.actor)) : "Bot"}</td><td>${LBL[e.action] || h(e.action)}</td><td>${e.lead_id ? h(lb[e.lead_id] || "–") : ""}</td><td>${e.member_id ? h(personLabel(e.member_id)) : ""}</td><td class="muted">${h(det(e))}</td></tr>`).join("") || `<tr><td colspan="6" class="empty">Nothing yet.</td></tr>`}</tbody></table></div></div>`;
}

// ---------- My settings ----------
function mySettings(body) {
  const lc = state.lc, u = lc.cfg?.bot_username;
  body.innerHTML = `<div class="card" style="max-width:720px">
    <h3 style="margin-top:0">Your chat name: <span class="gold-t">${h(lc.chat_name || "–")}</span></h3><p class="muted" style="font-size:13px;margin-top:-4px">Agents see this name, never your real name. It is permanent.</p>
    <h3>Telegram nudges ${lc.tg_linked ? `<span class="pill ok">✓ linked</span>` : ""}</h3>
    <p class="muted" style="font-size:13px;line-height:1.6">When an agent writes to you and Hive is not open, the bot sends a short message to <b>your own Telegram</b> (never the agent's text). It is not sent while Hive is open.</p>
    ${u ? `<a class="btn sm" href="https://t.me/${h(u)}?start=hive_${h(lc.link_token)}" target="_blank" rel="noopener">${lc.tg_linked ? "Link again" : "Link my Telegram"}</a> <span class="muted" style="font-size:12.5px">Opens Telegram; press <b>Start</b>.</span>` : `<p class="muted">The bot is not connected yet.</p>`}
    ${u && lc.receives ? `<h3>Your personal link</h3><p class="muted" style="font-size:13px">Agents who come through this link always go to you.</p><p><b class="gold-t">https://t.me/${h(u)}?start=${h(lc.ref_code)}</b> <button class="btn plain sm" id="myCopy">Copy</button></p>` : ""}
    <h3>Chat sound</h3><button class="btn ghost sm" id="mySnd">${chatSoundOn() ? "🔊 Chat sound on" : "🔇 Chat sound off"}</button>
    <span class="muted" style="font-size:12.5px">Separate from the 🔔 announcements sound. This browser only.</span></div>`;
  body.querySelector("#myCopy")?.addEventListener("click", () => { navigator.clipboard.writeText(`https://t.me/${u}?start=${lc.ref_code}`); toast("Link copied"); });
  body.querySelector("#mySnd").onclick = (e) => { const on = !chatSoundOn(); setChatSound(on); e.target.textContent = on ? "🔊 Chat sound on" : "🔇 Chat sound off"; if (on) pop(); };
}
