import { db, state, h, q, pageHead, initials, tgLink, canEditTree, seesAll, isHR, loadPeople, memberName, modal, toast, errText, withBusy, confirmBox } from "../core.js";

// Role buckets for the counters (from the card title)
const BUCKETS = [
  ["Heads", /head|director|operations manager/i],
  ["Team leads", /team lead|section lead|lead of department/i],
  ["Group leads", /group lead/i],
  ["Sales managers", /sales manager|^senior$/i],
  ["Affiliate managers", /affiliate manager/i],
  ["Account managers", /account manager/i],
  ["Trainees", /trainee|intern/i],
];
const bucketOf = (n) => (n.kind === "team" ? null : (BUCKETS.find(([, re]) => re.test(n.title || "")) || ["Other"])[0]);

let S; // page state

export async function render(main, params) {
  const editor = canEditTree();
  const watch = seesAll() || isHR();
  const [nodes, tgs, P] = await Promise.all([
    q(db.from("tree_nodes").select("*").order("sort").order("name")),
    q(db.from("work_telegrams").select("employee_id,display")),
    watch ? loadPeople(true) : Promise.resolve(null),
  ]);
  const prevCollapsed = S?.collapsed;
  S = { main, nodes, byId: {}, kids: {}, tgBy: {}, P, editor, edit: S?.edit && editor, zoom: S?.zoom || 1, collapsed: prevCollapsed || new Set(), filter: null, params };
  nodes.forEach((n) => (S.byId[n.id] = n));
  nodes.forEach((n) => (S.kids[n.parent_id && S.byId[n.parent_id] ? n.parent_id : "root"] ||= []).push(n));
  tgs.forEach((t) => (S.tgBy[t.employee_id] ||= []).push(t.display));
  if (!prevCollapsed) nodes.forEach((n) => depth(n) >= 2 && S.kids[n.id] && S.collapsed.add(n.id)); // start: top levels open

  // warnings: tree person without a Hive account / active member missing from the tree
  let warn = "";
  if (P) {
    const inTree = new Set(nodes.map((n) => n.employee_id).filter(Boolean));
    const missing = P.members.filter((m) => m.status === "active" && m.department_id && state.lists.departmentById[m.department_id]?.has_tree && (!m.employee_id || !inTree.has(m.employee_id)));
    S.noAccount = new Set(nodes.filter((n) => n.kind === "person" && (!n.employee_id || !P.memByEmp[n.employee_id] || P.memByEmp[n.employee_id].status !== "active")).map((n) => n.id));
    if (missing.length) warn = `<div class="card" style="margin-bottom:14px;border-color:rgba(255,181,71,.4)"><b style="color:var(--warn)">⚠ Active Hive members not in the tree (${missing.length}):</b> ${missing.map((m) => h(memberName(m, P))).join(", ")}</div>`;
  }
  const people = nodes.filter((n) => n.kind === "person");
  const counts = {}; people.forEach((n) => { const b = bucketOf(n); counts[b] = (counts[b] || 0) + 1; });

  main.innerHTML = pageHead("MENA Tree", "Scroll to zoom · drag an empty space to move around · click a Telegram to open it",
    `${editor ? `<button class="btn ${S.edit ? "" : "ghost"} sm" id="editMode">${S.edit ? "✓ Editing" : "✎ Edit tree"}</button><a class="btn plain sm" href="#/tree-history">History</a>` : ""}`) + warn +
    `<div class="tree-tools no-print">
      <input id="ts" placeholder="Search name, role, team or @telegram" style="max-width:320px">
      <button class="btn plain sm" id="zin" title="Zoom in">＋</button><button class="btn plain sm" id="zout" title="Zoom out">－</button>
      <button class="btn plain sm" id="fit">Fit to screen</button><button class="btn plain sm" id="exp">Expand all</button><button class="btn plain sm" id="col">Collapse teams</button>
      <button class="btn plain sm" id="prt">Print / PDF</button>
      ${S.edit ? `<button class="btn sm" id="addRoot">+ Top-level box</button>` : ""}
      ${S.noAccount ? `<label class="switch" title="Highlight people in the tree who have no active Hive account"><input type="checkbox" id="showWarn" role="switch"${S.showWarn ? " checked" : ""}><span class="sw-track"><span class="sw-knob"></span></span><span class="sw-label">Mark people without a Hive account</span><span class="sw-count">${S.noAccount.size}</span></label>` : ""}
    </div>
    <div class="tree-stats no-print"><button class="stat" data-b=""><b>${people.length}</b><small>Total people</small></button>
      ${[...BUCKETS.map((b) => b[0]), "Other"].filter((b) => counts[b]).map((b) => `<button class="stat" data-b="${b}"><b>${counts[b]}</b><small>${b}</small></button>`).join("")}
      <button class="stat" data-b="__teams"><b>${nodes.length - people.length}</b><small>Team boxes</small></button></div>
    <div class="tree-viewport" id="vp"><div class="tree-canvas" id="cv"><div class="tree" id="tr"></div></div></div>`;

  draw();
  bind();
  const focus = params.get("focus");
  if (focus && S.byId[focus]) { S.filter = new Set([focus]); openTo(focus); draw(); scrollToHit(); }
  else if (!S.params.get("keep")) fit();
}

function depth(n) { let d = 0; while (n.parent_id && S.byId[n.parent_id]) { n = S.byId[n.parent_id]; d++; } return d; }
function openTo(id) { let n = S.byId[id]; while (n?.parent_id) { S.collapsed.delete(n.parent_id); n = S.byId[n.parent_id]; } }

function card(n) {
  const kids = S.kids[n.id] || [];
  const isLead = n.kind === "person" && kids.length > 0;
  const cls = ["pc", n.kind === "team" ? "team" : "", isLead ? "lead" : "", S.filter ? (S.filter.has(n.id) ? "hit" : "dim") : "", S.showWarn && S.noAccount?.has(n.id) ? "warn-card" : ""].join(" ");
  const tg = (S.tgBy[n.employee_id] || []).map(tgLink).join("");
  const body = n.kind === "team"
    ? `<div><b>${h(n.name)}</b>${n.title ? `<small>${h(n.title)}</small>` : ""}<small>${countUnder(n.id)} people</small></div>`
    : `<div class="av">${h(initials(n.name))}</div><div style="min-width:0"><b>${h(n.name)}</b>${n.title ? `<small>${h(n.title)}</small>` : ""}${n.team_label ? `<em>${h(n.team_label)}</em>` : ""}
       ${n.reddy_id ? `<small>Reddy ${h(n.reddy_id)}</small>` : ""}${tg ? `<div style="margin-top:4px">${tg}</div>` : ""}</div>`;
  return `<div class="${cls}" data-id="${n.id}" ${S.edit ? 'draggable="true"' : ""} title="${S.showWarn && S.noAccount?.has(n.id) ? "No active Hive account" : ""}">${body}
    ${S.edit ? `<button class="edit-btn" data-edit="${n.id}" title="Edit">✎</button>` : ""}
    ${kids.length ? `<button class="toggle" data-tog="${n.id}" title="${S.collapsed.has(n.id) ? "Expand" : "Collapse"}">${S.collapsed.has(n.id) ? "+" : "−"}</button>` : ""}</div>`;
}
function countUnder(id) { let c = 0; for (const k of S.kids[id] || []) c += (k.kind === "person" ? 1 : 0) + countUnder(k.id); return c; }
function branch(list) {
  return `<ul>${list.map((n) => `<li>${card(n)}${S.kids[n.id] && !S.collapsed.has(n.id) ? branch(S.kids[n.id]) : ""}</li>`).join("")}</ul>`;
}
function draw() {
  const tr = S.main.querySelector("#tr");
  tr.innerHTML = S.nodes.length ? branch(S.kids.root || []) : `<div class="empty">The tree is empty.${S.editor ? " Turn on Edit and add the first box." : ""}</div>`;
  S.main.querySelector("#cv").style.transform = `scale(${S.zoom})`;
  bindCards();
}
// Zoom; with a point (px inside the viewport) the spot under the mouse stays in place
function setZoom(z, at) {
  const vp = S.main.querySelector("#vp"), old = S.zoom;
  S.zoom = Math.max(0.2, Math.min(2, z));
  S.main.querySelector("#cv").style.transform = `scale(${S.zoom})`;
  const p = at || { x: vp.clientWidth / 2, y: vp.clientHeight / 2 }, k = S.zoom / old;
  vp.scrollLeft = (vp.scrollLeft + p.x) * k - p.x;
  vp.scrollTop = (vp.scrollTop + p.y) * k - p.y;
}
function fit() {
  const vp = S.main.querySelector("#vp"), cv = S.main.querySelector("#cv");
  const w = cv.scrollWidth, hgt = cv.scrollHeight;
  if (!w) return;
  setZoom(Math.max(0.55, Math.min(1, (vp.clientWidth - 10) / w)));
  vp.scrollLeft = 0; vp.scrollTop = 0;
}
function scrollToHit() {
  setTimeout(() => { const el = S.main.querySelector(".pc.hit"); el?.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" }); }, 50);
}

function bind() {
  const $ = (s) => S.main.querySelector(s);
  $("#zin").onclick = () => setZoom(S.zoom + 0.1);
  $("#zout").onclick = () => setZoom(S.zoom - 0.1);
  $("#fit").onclick = fit;
  $("#exp").onclick = () => { S.collapsed.clear(); draw(); };
  $("#col").onclick = () => { S.nodes.forEach((n) => depth(n) >= 1 && S.kids[n.id] && S.collapsed.add(n.id)); draw(); fit(); };
  $("#prt").onclick = () => { const old = new Set(S.collapsed); S.collapsed.clear(); setZoom(1); draw(); setTimeout(() => { window.print(); S.collapsed = old; draw(); }, 100); };
  // Mouse wheel zooms toward the mouse (Shift + wheel scrolls sideways)
  const vp = $("#vp");
  vp.addEventListener("wheel", (e) => {
    if (e.shiftKey) return;
    e.preventDefault();
    const r = vp.getBoundingClientRect(), step = Math.min(0.25, Math.abs(e.deltaY) / 600 || 0.1);
    setZoom(S.zoom * (e.deltaY > 0 ? 1 - step : 1 + step), { x: e.clientX - r.left, y: e.clientY - r.top });
  }, { passive: false });
  // Drag empty space to move the tree
  let pan = null;
  vp.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0 || e.target.closest(".pc, button, a, input, select, textarea")) return;
    pan = { x: e.clientX, y: e.clientY, l: vp.scrollLeft, t: vp.scrollTop, id: e.pointerId };
    vp.setPointerCapture(e.pointerId); vp.classList.add("panning"); e.preventDefault();
  });
  vp.addEventListener("pointermove", (e) => { if (!pan) return; vp.scrollLeft = pan.l - (e.clientX - pan.x); vp.scrollTop = pan.t - (e.clientY - pan.y); });
  const endPan = () => { if (!pan) return; try { vp.releasePointerCapture(pan.id); } catch {} pan = null; vp.classList.remove("panning"); };
  vp.addEventListener("pointerup", endPan); vp.addEventListener("pointercancel", endPan);
  $("#showWarn") && ($("#showWarn").onchange = (e) => { S.showWarn = e.target.checked; draw(); });
  $("#editMode") && ($("#editMode").onclick = () => { S.edit = !S.edit; S.params.set("keep", "1"); render(S.main, S.params); });
  $("#addRoot") && ($("#addRoot").onclick = () => editNode(null, null));
  $("#ts").oninput = (e) => {
    const s = e.target.value.trim().toLowerCase().replace(/^@/, "");
    S.main.querySelectorAll(".stat").forEach((b) => b.classList.remove("on"));
    if (s.length < 2) { S.filter = null; draw(); return; }
    S.filter = new Set(S.nodes.filter((n) => [n.name, n.title, n.team_label, n.reddy_id, ...(S.tgBy[n.employee_id] || [])].join(" ").toLowerCase().includes(s)).map((n) => n.id));
    S.filter.forEach(openTo); draw(); scrollToHit();
  };
  S.main.querySelectorAll(".stat").forEach((b) => (b.onclick = () => {
    const on = !b.classList.contains("on");
    S.main.querySelectorAll(".stat").forEach((x) => x.classList.remove("on"));
    if (!on) { S.filter = null; draw(); return; }
    b.classList.add("on");
    const k = b.dataset.b;
    S.filter = new Set(S.nodes.filter((n) => (k === "" ? n.kind === "person" : k === "__teams" ? n.kind === "team" : bucketOf(n) === k)).map((n) => n.id));
    S.filter.forEach(openTo); draw();
  }));
}

function bindCards() {
  S.main.querySelectorAll("[data-tog]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const id = b.dataset.tog; S.collapsed.has(id) ? S.collapsed.delete(id) : S.collapsed.add(id); draw(); }));
  if (!S.edit) return;
  S.main.querySelectorAll("[data-edit]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); editNode(S.byId[b.dataset.edit]); }));
  // drag and drop: drop a card on another card to move it (with its team) under that card
  S.main.querySelectorAll(".pc[draggable]").forEach((el) => {
    el.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", el.dataset.id); e.dataTransfer.effectAllowed = "move"; });
    el.addEventListener("dragover", (e) => { e.preventDefault(); el.classList.add("drop"); });
    el.addEventListener("dragleave", () => el.classList.remove("drop"));
    el.addEventListener("drop", async (e) => {
      e.preventDefault(); el.classList.remove("drop");
      const id = e.dataTransfer.getData("text/plain"), to = el.dataset.id;
      if (!id || id === to) return;
      if (isUnder(to, id)) return toast("Can't move a box under its own team", "error");
      const n = S.byId[id];
      if (!confirmBox(`Move ${n.name}${S.kids[id] ? " and their team" : ""} under ${S.byId[to].name}?`)) return;
      await save(id, { parent_id: to });
    });
  });
}
function isUnder(id, ancestor) { let n = S.byId[id]; while (n) { if (n.id === ancestor) return true; n = S.byId[n.parent_id]; } return false; }

async function save(id, patch) {
  const { error } = id ? await db.from("tree_nodes").update(patch).eq("id", id) : await db.from("tree_nodes").insert(patch);
  if (error) { toast(errText(error), "error"); return false; }
  toast("Saved"); S.params.set("keep", "1"); await render(S.main, S.params); return true;
}

async function editNode(n, parentId) {
  const isNew = !n || !!n._new;
  n ||= { kind: "person", name: "", title: "", team_label: "", reddy_id: "", parent_id: parentId ?? null, employee_id: null };
  let emps = [];
  if (S.P) emps = S.P.employees;
  // places it can move to (not itself or anything under it)
  const dests = S.nodes.filter((x) => isNew || !isUnder(x.id, n.id)).map((x) => ({ id: x.id, label: pathName(x) })).sort((a, b) => a.label.localeCompare(b.label));
  const { el, close } = modal(isNew ? "Add to the tree" : n.name, `
    <div class="form-grid">
      <div class="field"><label>Type</label><select name="kind"><option value="person" ${n.kind === "person" ? "selected" : ""}>Person</option><option value="team" ${n.kind === "team" ? "selected" : ""}>Team box</option></select></div>
      <div class="field"><label>Name</label><input name="name" value="${h(n.name)}" maxlength="100"></div>
      <div class="field"><label>Role / title</label><input name="title" value="${h(n.title)}" maxlength="120"></div>
      <div class="field"><label>Team</label><input name="team_label" value="${h(n.team_label)}" maxlength="100"></div>
      <div class="field"><label>Reddy ID</label><input name="reddy_id" value="${h(n.reddy_id || "")}" maxlength="40"></div>
      ${emps.length ? `<div class="field"><label>Employee (for Telegram)</label><select name="employee_id"><option value="">–</option>${emps.map((e) => `<option value="${e.id}" ${e.id === n.employee_id ? "selected" : ""}>${h(e.name_en)}</option>`).join("")}</select></div>` : ""}
      <div class="field wide"><label>Reports to (move to)</label><select name="parent_id"><option value="">— Top level —</option>${dests.map((d) => `<option value="${d.id}" ${d.id === n.parent_id ? "selected" : ""}>${h(d.label)}</option>`).join("")}</select>
        ${!isNew && S.kids[n.id] ? `<small class="muted">Their whole team (${countUnder(n.id)} people) moves with them.</small>` : ""}</div>
    </div>
    <div class="spread" style="margin-top:18px">
      <div class="row">${isNew ? "" : `<button class="btn ghost sm" data-a="child">+ Person under</button><button class="btn ghost sm" data-a="team">+ Team box under</button><button class="btn danger sm" data-a="del">Delete</button>`}</div>
      <button class="btn" data-a="save">${isNew ? "Add" : "Save"}</button></div>`);
  el.querySelectorAll("[data-a]").forEach((b) => (b.onclick = () => withBusy(b, async () => {
    const a = b.dataset.a;
    if (a === "child" || a === "team") { close(); return editNode({ kind: a === "team" ? "team" : "person", name: "", title: "", team_label: a === "child" ? (n.kind === "team" ? n.name : n.team_label) : "", reddy_id: "", parent_id: n.id, employee_id: null, _new: true }); }
    if (a === "del") {
      const c = countUnder(n.id);
      if (!confirmBox(S.kids[n.id] ? `Delete ${n.name} AND everything under it (${c} people)? An admin can undo this from History.` : `Delete ${n.name}?`)) return;
      const { error } = await db.from("tree_nodes").delete().eq("id", n.id);
      if (error) return toast(errText(error), "error");
      close(); S.params.set("keep", "1"); return render(S.main, S.params);
    }
    const f = (k) => el.querySelector(`[name=${k}]`)?.value.trim();
    const rec = { kind: f("kind"), name: f("name"), title: f("title") || "", team_label: f("team_label") || "", reddy_id: f("reddy_id") || null, parent_id: f("parent_id") || null };
    if (el.querySelector("[name=employee_id]")) rec.employee_id = +f("employee_id") || null;
    if (!rec.name) return toast("Name is required", "error");
    if (await save(isNew ? null : n.id, rec)) close();
  })));
}
function pathName(x) { const p = []; let n = x; while (n && p.length < 4) { p.unshift(n.name); n = S.byId[n.parent_id]; } return p.join(" › "); }
