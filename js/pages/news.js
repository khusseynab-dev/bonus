import { db, state, h, q, toast, errText, can, isAdmin, pageHead, modal, withBusy } from "../core.js";

const when = (ts) => new Date(ts).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export async function render(main) {
  const me = state.member, L = state.lists;
  const res = await db.from("announcements").select("*").order("created_at", { ascending: false }).limit(200);
  if (res.error) { main.innerHTML = pageHead("Announcements", "") + `<div class="card"><div class="empty">Announcements are not switched on yet.</div></div>`; return; }
  const anns = res.data;
  const reads = new Set((await q(db.from("announcement_reads").select("announcement_id").eq("member_id", me.id))).map((r) => r.announcement_id));
  const mine = anns.filter((a) => a.author === me.id).map((a) => a.id);
  const targets = mine.length ? await q(db.from("announcement_targets").select("announcement_id").in("announcement_id", mine)) : [];
  const tCount = {}; targets.forEach((t) => (tCount[t.announcement_id] = (tCount[t.announcement_id] || 0) + 1));
  const unread = anns.filter((a) => a.author !== me.id && !reads.has(a.id));

  const S = await import("../sound.js");
  main.innerHTML = pageHead("Announcements", "Messages sent to you, newest first", `<div class="row" style="gap:8px"><button class="btn ghost sm" id="sndBtn" title="Sound when a new message arrives (this browser)">${S.soundOn() ? "🔔 Sound on" : "🔕 Sound off"}</button>${can("announce") ? `<button class="btn sm" id="newAnn">+ New announcement</button>` : ""}</div>`) +
    `<div class="card">${anns.length ? anns.map((a) => {
      const own = a.author === me.id, isNew = !own && !reads.has(a.id);
      return `<div class="ann${isNew ? " unread" : ""}${a.important ? " imp" : ""}" data-id="${a.id}">
        <div class="spread"><h3>${a.important ? "📣 " : ""}${h(a.title)}</h3><div class="row">${isNew ? `<span class="pill gold">New</span>` : ""}${a.important ? `<span class="pill warn">Important</span>` : ""}</div></div>
        <div class="muted" style="font-size:12.5px">${own ? "You" : h(a.author_name || "")} · ${when(a.created_at)}${own ? ` · sent to ${a.audience === "all" ? "everyone" : `${tCount[a.id] || 0} ${tCount[a.id] === 1 ? "person" : "people"}`}` : ""}</div>
        ${a.body ? `<div class="body">${h(a.body)}</div>` : ""}
        ${own || isAdmin() ? `<div class="row" style="margin-top:10px">${own || isAdmin() ? `<button class="btn plain sm" data-readers="${a.id}">Who has read it</button>` : ""}<button class="btn danger sm" data-del="${a.id}">Delete</button></div>` : ""}
      </div>`;
    }).join("") : `<div class="empty">No announcements yet.</div>`}</div>`;

  // opening the page marks everything as read
  if (unread.length) {
    await db.from("announcement_reads").insert(unread.map((a) => ({ announcement_id: a.id })));
    window.dispatchEvent(new Event("hive-news"));
  }

  main.querySelector("#sndBtn").onclick = (e) => { const on = !S.soundOn(); S.setSound(on); e.target.textContent = on ? "🔔 Sound on" : "🔕 Sound off"; if (on) S.chime(); };
  main.querySelector("#newAnn")?.addEventListener("click", () => compose(main));
  main.querySelectorAll("[data-readers]").forEach((b) => b.addEventListener("click", async () => {
    const rows = await q(db.rpc("announcement_readers", { p_id: +b.dataset.readers }));
    const done = rows.filter((r) => r.read_at);
    modal("Who has read it", `<p class="muted" style="margin-top:0">Read by ${done.length} of ${rows.length}</p>
      <div class="table-wrap"><table><thead><tr><th>Person</th><th>Read</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${h(r.name)}</td><td>${r.read_at ? `<span class="pill ok">✓ ${when(r.read_at)}</span>` : `<span class="pill mute">not yet</span>`}</td></tr>`).join("")}</tbody></table></div>`);
  }));
  main.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
    if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "Yes, delete it for everyone"; return; }
    const { error } = await db.from("announcements").delete().eq("id", +b.dataset.del);
    if (error) { toast(errText(error)); return; }
    toast("Announcement deleted"); render(main);
  }));
}

async function compose(main) {
  const L = state.lists;
  const people = await q(db.rpc("announce_people"));
  const others = people.filter((p) => p.id !== state.member.id);
  const picked = new Set();
  const groups = L.groups.filter((g) => others.some((p) => p.group_id === g.id));
  const depts = L.departments.filter((d) => others.some((p) => p.department_id === d.id));
  const { el, close } = modal("New announcement", `
    <div class="field"><label>Title</label><input id="anT" maxlength="200" placeholder="e.g. New bonus rules from 1 January"></div>
    <div class="field" style="margin-top:10px"><label>Message</label><textarea id="anB" rows="6" maxlength="5000" placeholder="Write the announcement…"></textarea></div>
    <label class="switch" style="margin-top:12px"><input type="checkbox" id="anI"><span class="sw-track"><span class="sw-knob"></span></span>Important (opens by itself for the people who receive it)</label>
    <div class="field" style="margin-top:14px"><label>Send to</label>
      <div class="tabs" id="anTo"><button type="button" data-to="people" class="on">Tagged people</button><button type="button" data-to="all">Everyone</button></div></div>
    <div id="anPick" style="margin-top:10px">
      <div id="anChips"></div>
      ${groups.length || depts.length ? `<div class="muted" style="font-size:12px;margin:4px 0">Tag a whole team:</div><div class="row" style="flex-wrap:wrap;gap:6px">${groups.map((g) => `<button type="button" class="btn plain sm" data-g="${g.id}">+ ${h(g.name)}</button>`).join("")}${depts.map((d) => `<button type="button" class="btn plain sm" data-d="${d.id}">+ ${h(d.name)} (department)</button>`).join("")}</div>` : ""}
      <input id="anQ" placeholder="Search a name to tag…" style="margin-top:10px">
      <div class="pick-list" id="anList"></div>
    </div>
    <div class="row" style="margin-top:16px;justify-content:flex-end"><span class="msg" id="anMsg"></span><button class="btn" id="anSend">Send</button></div>`);
  let to = "people";
  const drawChips = () => {
    el.querySelector("#anChips").innerHTML = picked.size ? [...picked].map((id) => { const p = others.find((x) => x.id === id); return `<span class="chip">${h(p?.name || "?")}<button type="button" data-un="${id}" aria-label="Remove">✕</button></span>`; }).join("") + `<button type="button" class="btn plain sm" id="anClear">Clear all</button>` : `<span class="muted" style="font-size:12.5px">Nobody tagged yet</span>`;
    el.querySelectorAll("[data-un]").forEach((b) => (b.onclick = () => { picked.delete(b.dataset.un); drawChips(); drawList(); }));
    el.querySelector("#anClear")?.addEventListener("click", () => { picked.clear(); drawChips(); drawList(); });
  };
  const drawList = () => {
    const qy = el.querySelector("#anQ").value.trim().toLowerCase();
    const list = others.filter((p) => !qy || p.name.toLowerCase().includes(qy));
    el.querySelector("#anList").innerHTML = list.map((p) => `<label><input type="checkbox" value="${p.id}" ${picked.has(p.id) ? "checked" : ""}> ${h(p.name)}<span class="muted" style="font-size:12px">${h([L.groupById[p.group_id]?.name, L.departmentById[p.department_id]?.name].filter(Boolean).join(" · "))}</span></label>`).join("") || `<div class="muted" style="padding:6px 0">No one found</div>`;
  };
  el.querySelector("#anList").addEventListener("change", (e) => { const c = e.target; c.checked ? picked.add(c.value) : picked.delete(c.value); drawChips(); });
  el.querySelector("#anQ").addEventListener("input", drawList);
  el.querySelectorAll("[data-g]").forEach((b) => (b.onclick = () => { others.filter((p) => p.group_id === +b.dataset.g).forEach((p) => picked.add(p.id)); drawChips(); drawList(); }));
  el.querySelectorAll("[data-d]").forEach((b) => (b.onclick = () => { others.filter((p) => p.department_id === +b.dataset.d).forEach((p) => picked.add(p.id)); drawChips(); drawList(); }));
  el.querySelectorAll("#anTo button").forEach((b) => (b.onclick = () => {
    to = b.dataset.to; el.querySelectorAll("#anTo button").forEach((x) => x.classList.toggle("on", x === b));
    el.querySelector("#anPick").classList.toggle("hidden", to === "all");
  }));
  drawChips(); drawList();
  el.querySelector("#anSend").addEventListener("click", (e) => withBusy(e.target, async () => {
    const m = el.querySelector("#anMsg"), title = el.querySelector("#anT").value.trim(), body = el.querySelector("#anB").value.trim();
    m.className = "msg error";
    if (!title) { m.textContent = "Write a title"; return; }
    if (to === "people" && !picked.size) { m.textContent = "Tag at least one person, or choose Everyone"; return; }
    const { data, error } = await db.from("announcements").insert({ title, body, audience: to, important: el.querySelector("#anI").checked }).select("id").single();
    if (error) { m.textContent = errText(error); return; }
    if (to === "people") {
      const { error: e2 } = await db.from("announcement_targets").insert([...picked].map((id) => ({ announcement_id: data.id, member_id: id })));
      if (e2) { await db.from("announcements").delete().eq("id", data.id); m.textContent = errText(e2); return; }
    }
    close(); toast(to === "all" ? "Sent to everyone" : `Sent to ${picked.size} ${picked.size === 1 ? "person" : "people"}`); render(main);
  }));
}
