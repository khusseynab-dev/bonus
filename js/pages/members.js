import { db, state, h, q, pageHead, loadPeople, memberName, ROLE_LABEL, titleOf, options, modal, toast, errText, isAdmin, canEditEmployees, fmtDate, withBusy, can, PERMS, myPerms, permsReady, loadPresence, isOnline, seenLabel, hasTargetCol, regionMin } from "../core.js";

export async function render(main, params) {
  const L = state.lists;
  const P = await loadPeople(true);
  const tab = params.get("tab") || (P.members.some((m) => m.status === "pending") ? "pending" : "active");
  const linked = new Set(P.members.map((m) => m.employee_id).filter(Boolean));
  const tabs = {
    pending: ["Waiting approval", (m) => m.status === "pending"],
    active: ["Active", (m) => m.status === "active"],
    unlinked: ["Not linked", (m) => !m.employee_id && m.status !== "rejected"],
    closed: ["Rejected / deactivated", (m) => ["rejected", "deactivated"].includes(m.status)],
  };
  const seen = can("see_online") ? await loadPresence() : null;   // null = no switch or SQL v18 not run
  // sort: name A–Z / tree order (top of the MENA Tree first) / job title (order in Settings → Job titles) / last seen
  const sortBy = localStorage.getItem("hive-members-sort") || "name";
  const nm = (m) => memberName(m, P).toLowerCase();
  let treeIdx = {};
  if (sortBy === "tree") {
    const { data: nodes } = await db.from("tree_nodes").select("id,parent_id,employee_id,sort,name");
    const kids = {}; (nodes || []).forEach((n) => (kids[n.parent_id || "root"] ||= []).push(n));
    const ids = new Set((nodes || []).map((n) => n.id));
    (nodes || []).forEach((n) => { if (n.parent_id && !ids.has(n.parent_id)) (kids.root ||= []).push(n); });
    // level by level: heads first, then the people under them
    let level = (kids.root || []), i = 0;
    const order = (a, b) => (a.sort ?? 0) - (b.sort ?? 0) || (a.name || "").localeCompare(b.name || "");
    while (level.length) { level.sort(order); const next = []; for (const n of level) { if (n.employee_id && treeIdx[n.employee_id] == null) treeIdx[n.employee_id] = i++; next.push(...(kids[n.id] || [])); } level = next; }
  }
  const jtSort = (m) => { const t = L.jobTitleById?.[m.title_id]; return t ? t.sort ?? 999 : 9999; };
  const cmp = {
    name: (a, b) => nm(a).localeCompare(nm(b)),
    tree: (a, b) => (treeIdx[a.employee_id] ?? 1e9) - (treeIdx[b.employee_id] ?? 1e9) || nm(a).localeCompare(nm(b)),
    title: (a, b) => jtSort(a) - jtSort(b) || nm(a).localeCompare(nm(b)),
    seen: (a, b) => (seen?.[b.id] || "").localeCompare(seen?.[a.id] || "") || nm(a).localeCompare(nm(b)),
  }[sortBy] || ((a, b) => nm(a).localeCompare(nm(b)));
  const list = P.members.filter(tabs[tab][1]).sort(cmp);
  const statusPill = (s) => `<span class="pill ${s === "active" ? "ok" : s === "pending" ? "warn" : "no"}">${s}</span>`;
  const noAccount = P.employees.filter((e) => !linked.has(e.id) && e.active);

  main.innerHTML = pageHead("Members", "Approve accounts, set job title, group and access", `<div class="row" style="gap:8px"><select id="msort" style="width:auto" title="Sort">${[["name", "Sort: Name A–Z"], ["tree", "Sort: As in the MENA Tree"], ["title", "Sort: Job title"], ...(seen ? [["seen", "Sort: Last seen"]] : [])].map(([v, l]) => `<option value="${v}" ${v === sortBy ? "selected" : ""}>${l}</option>`).join("")}</select><input id="mf" placeholder="Filter…" style="width:220px"></div>`) +
    `<div class="tabs">${Object.entries(tabs).map(([k, [lbl, fn]]) => `<button data-tab="${k}" class="${k === tab ? "on" : ""}">${lbl} (${P.members.filter(fn).length})</button>`).join("")}</div>
    <div class="card"><div class="table-wrap"><table><thead><tr><th>Name</th><th>Mailbox</th><th>Employee link</th><th>Job title</th><th>Access</th><th>Group</th><th>Status</th>${seen ? "<th>Last seen</th>" : ""}<th>Switches</th><th></th></tr></thead><tbody id="mt">
    ${list.map((m) => `<tr data-s="${h((memberName(m, P) + " " + m.email).toLowerCase())}"><td><b>${h(memberName(m, P))}</b></td><td class="muted">${h(m.email)}</td>
      <td>${m.employee_id ? `<span class="pill ok">${h(P.empById[m.employee_id]?.pc_login || "linked")}</span>` : `<span class="pill warn">Not linked</span>`}</td>
      <td>${h(L.jobTitleById?.[m.title_id]?.name || "–")}</td><td class="muted">${h(ROLE_LABEL[m.role] || "–")}</td><td>${h(L.groupById[m.group_id]?.name || "–")}</td><td>${statusPill(m.status)}</td>${seen ? `<td style="white-space:nowrap;font-size:12.5px" class="${isOnline(seen[m.id]) ? "on-dot" : "muted"}" data-sort="${seen[m.id] || ""}">${isOnline(seen[m.id]) ? "● " : ""}${h(seenLabel(seen[m.id]))}</td>` : ""}
      <td class="muted" style="font-size:12.5px">${m.role === "admin" ? "all" : permsReady() ? ((m.perms || []).length ? (m.perms || []).length + " switches" : "–") : [m.can_edit_tree && "🌳", m.can_edit_employees && "🗂"].filter(Boolean).join(" ")}</td>
      <td><button class="btn ${m.status === "pending" ? "" : "plain"} sm" data-edit="${m.id}">${m.status === "pending" ? "Review" : "Edit"}</button></td></tr>`).join("") || `<tr><td colspan="9" class="empty">Nobody here</td></tr>`}
    </tbody></table></div></div>
    ${noAccount.length ? `<div class="card" style="margin-top:16px"><h3>Employees without a Hive account (${noAccount.length})</h3><p class="muted" style="font-size:13px;margin-top:-6px">They link automatically when they sign up with &lt;PC login&gt;@mailbox366.com.</p>
      <div class="row">${noAccount.map((e) => `<span class="pill mute" title="${h(e.mailbox || "")}">${h(e.name_en)}</span>`).join("")}</div></div>` : ""}`;

  main.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => (location.hash = "#/members?tab=" + b.dataset.tab)));
  main.querySelector("#msort").onchange = (e) => { localStorage.setItem("hive-members-sort", e.target.value); render(main, params); };
  main.querySelector("#mf").oninput = (e) => main.querySelectorAll("#mt tr[data-s]").forEach((tr) => tr.classList.toggle("hidden", !tr.dataset.s.includes(e.target.value.toLowerCase())));
  main.querySelectorAll("[data-edit]").forEach((b) => (b.onclick = () => editMember(P.memById[b.dataset.edit], P, () => render(main, params))));
}

async function editMember(m, P, done) {
  const L = state.lists, admin = isAdmin();
  const locked = !admin && m.role === "admin";                 // only an admin changes an admin account
  const mm = !locked && (admin || can("manage_members"));     // group, department, job title, access level, countries, approve
  const gr = !locked && (admin || can("grant"));               // switches (only the ones I have)
  const ed = !locked && (admin || canEditEmployees() || mm);   // name and employee link
  const dis = admin ? "" : "disabled", disM = mm ? "" : "disabled", disE = ed ? "" : "disabled";
  const mine = new Set(admin ? PERMS.map((p) => p[0]) : myPerms());
  const theirs = new Set(m.perms || []);
  const [countries, hist] = await Promise.all([
    q(db.from("member_countries").select("country_id").eq("member_id", m.id)),
    q(db.from("member_group_history").select("*").eq("member_id", m.id).order("valid_from", { ascending: false })),
  ]);
  const have = new Set(countries.map((c) => c.country_id));
  const linkedElsewhere = new Set(P.members.filter((x) => x.id !== m.id && x.employee_id).map((x) => x.employee_id));
  const guess = P.employees.find((e) => e.pc_login === m.email.split("@")[0].toLowerCase().trim());
  const { el, close } = modal(memberName(m, P), `
    <p class="muted" style="margin-top:-8px">${h(m.email)} · signed up ${fmtDate(m.created_at.slice(0, 10))}</p>
    <div class="form-grid">
      <div class="field"><label>Name</label><input name="full_name" value="${h(m.full_name)}" ${disE}></div>
      <div class="field"><label>Linked employee</label><select name="employee_id" ${disE}><option value="">Not linked</option>
        ${P.employees.filter((e) => !linkedElsewhere.has(e.id)).map((e) => `<option value="${e.id}" ${e.id === m.employee_id ? "selected" : ""}>${h(e.name_en)} (${h(e.pc_login || "no login")})</option>`).join("")}</select>
        ${!m.employee_id && guess ? `<small class="gold-t">Suggested: ${h(guess.name_en)}</small>` : ""}
        ${!m.employee_id && !guess && canEditEmployees() ? `<button type="button" class="btn ghost sm" id="mkEmp" style="margin-top:6px">+ Create employee record</button>` : ""}</div>
      <div class="field"><label>Department</label><select name="department_id" ${disM}>${options(L.departments, m.department_id || L.departments[0]?.id, { empty: "–" })}</select></div>
      ${L.jobTitles ? `<div class="field"><label>Job title (what people see)</label><select name="title_id" ${disM}>${options(L.jobTitles, m.title_id, { empty: "– same as access –" })}</select></div>` : ""}
      <div class="field"><label>Access level (what they can do)</label><select name="role" ${disM}><option value="">–</option>${Object.entries(ROLE_LABEL).filter(([k]) => admin || k !== "admin" || m.role === "admin").map(([k, v]) => `<option value="${k}" ${m.role === k ? "selected" : ""}>${v}</option>`).join("")}</select></div>
      <div class="field"><label>Group</label><select name="group_id" ${disM}>${options(L.groups, m.group_id, { empty: "No group" })}</select></div>
      ${hasTargetCol() ? `<div class="field"><label>Monthly target (onboardings)</label><input type="number" name="monthly_target" min="0" max="10000" step="1" value="${m.monthly_target ?? ""}" placeholder="Region minimum: ${regionMin(m) || "none"}" ${disM}><small class="muted">Empty = region minimum (${regionMin(m) || "none"})</small></div>` : ""}
      <div class="field"><label>Start date</label><input type="date" name="start_date" value="${m.start_date || ""}" ${dis}></div>
      <div class="field"><label>Probation until</label><input type="date" name="probation_end" value="${m.probation_end || ""}" ${dis}></div>
    </div>
    <div class="spread" style="margin:18px 0 8px"><h3 style="margin:0;font-size:13px" class="muted">Countries</h3>
      ${mm ? `<div class="row"><button type="button" class="btn plain sm" data-cty="1">Select all</button><button type="button" class="btn plain sm" data-cty="0">Clear all</button></div>` : ""}</div>
    <div class="row">${L.countries.map((c) => `<label class="check" style="min-width:130px"><input type="checkbox" name="cty" value="${c.id}" ${have.has(c.id) ? "checked" : ""} ${disM}>${h(c.name)}</label>`).join("")}</div>
    ${locked ? `<p class="lock" style="margin-top:14px">🔒 Only an admin can change an admin account.</p>` : ""}
    ${permsReady() ? `<div class="spread" style="margin:18px 0 8px"><h3 style="margin:0;font-size:13px" class="muted">Access switches</h3>${m.role === "admin" ? `<span class="pill gold">Admin: has every switch</span>` : ""}</div>
    ${m.role === "admin" ? (admin ? `<div class="perm-grid"><label class="perm" title="Agent activity results and dashboard"><input type="checkbox" name="perm_aa" ${theirs.has("see_agent_activity") ? "checked" : ""}><span class="sw-track"><span class="sw-knob"></span></span><span><b>See agent activity</b><small>Admins have every other switch. This one is separate: off = Agent activity results are hidden (Settings stay).</small></span></label></div>` : "") : `<div class="perm-grid">${PERMS.map(([k, label, hint]) => { const on = theirs.has(k), canSet = gr && mine.has(k);
      return `<label class="perm ${canSet ? "" : "ro"}" title="${h(canSet ? hint : hint + " · you can't change this one")}"><input type="checkbox" name="perm" value="${k}" ${on ? "checked" : ""} ${canSet ? "" : "disabled"}><span class="sw-track"><span class="sw-knob"></span></span><span><b>${h(label)}</b><small>${h(hint)}</small></span></label>`; }).join("")}</div>
      ${gr && !admin ? `<p class="muted" style="font-size:12px;margin:6px 0 0">You can only turn on or off the switches you have yourself.</p>` : ""}`}`
    : `<h3 style="margin:18px 0 8px;font-size:13px" class="muted">Extra permissions</h3>
    <label class="check"><input type="checkbox" name="can_edit_tree" ${m.can_edit_tree ? "checked" : ""} ${dis}> Tree editor: can edit the MENA Tree</label>
    <label class="check" style="margin-top:6px"><input type="checkbox" name="can_edit_employees" ${m.can_edit_employees ? "checked" : ""} ${dis}> Employee data editor: can edit people's account details and HR data</label>`}
    ${hist.length ? `<h3 style="margin:18px 0 8px;font-size:13px" class="muted">Group history</h3>${hist.map((x) => `<div style="font-size:13px">${h(L.groupById[x.group_id]?.name || "–")} · ${fmtDate(x.valid_from.slice(0, 10))} → ${x.valid_to ? fmtDate(x.valid_to.slice(0, 10)) : "now"}</div>`).join("")}` : ""}
    <div class="msg" id="mm"></div>
    <div class="spread" style="margin-top:18px">
      <div class="row">${m.status === "pending" && mm ? `<button class="btn" data-st="active">Approve</button><button class="btn danger" data-st="rejected">Reject</button>`
        : admin && m.status === "active" ? `<button class="btn danger" data-st="deactivated">Deactivate</button>` : admin ? `<button class="btn ghost" data-st="active">Reactivate</button>` : ""}</div>
      ${locked ? "" : `<button class="btn ${m.status === "pending" ? "plain" : ""}" data-st="">Save</button>`}</div>`);

  // Picking a job title turns on that title's default switches (only the ones you are allowed to set)
  const tsel = el.querySelector("[name=title_id]");
  if (tsel && permsReady()) tsel.addEventListener("change", () => {
    const def = new Set(L.jobTitleById?.[+tsel.value]?.default_perms || []);
    if (!tsel.value) return;
    el.querySelectorAll("[name=perm]:not(:disabled)").forEach((c) => (c.checked = def.has(c.value)));
    toast("Switches set to the defaults of this job title. Change them if needed, then Save.");
  });

  el.querySelectorAll("[data-cty]").forEach((b) => (b.onclick = () => el.querySelectorAll("[name=cty]").forEach((c) => (c.checked = b.dataset.cty === "1"))));
  // Person not in the employee sheet (e.g. a head): create their record, take the Reddy ID from their tree box, link both.
  const mk = el.querySelector("#mkEmp");
  if (mk) mk.onclick = () => withBusy(mk, async () => {
    const msg = el.querySelector("#mm"), name = el.querySelector("[name=full_name]").value.trim() || m.full_name;
    const login = m.email.split("@")[0].toLowerCase().trim();
    const { data: nodes } = await db.from("tree_nodes").select("id,name,title,reddy_id,employee_id").eq("kind", "person").is("employee_id", null).ilike("name", name);
    const node = nodes?.length === 1 ? nodes[0] : null;
    const { data: emp, error } = await db.from("employees").insert({ name_en: name, pc_login: login, reddy_id: node?.reddy_id || null }).select().single();
    if (error) { msg.className = "msg error"; msg.textContent = errText(error); return; }
    if (node?.title) await db.from("employee_hr").insert({ employee_id: emp.id, job_title: node.title });
    const r = await db.from("members").update({ employee_id: emp.id }).eq("id", m.id);
    if (r.error) { msg.className = "msg error"; msg.textContent = errText(r.error); return; }
    if (node) await db.from("tree_nodes").update({ employee_id: emp.id }).eq("id", node.id);
    toast(`Employee record created${node ? " and linked to the tree" : ""} ✓`);
    close(); done();
  });

  el.querySelectorAll("[data-st]").forEach((b) => (b.onclick = () => withBusy(b, async () => {
    const f = (n) => el.querySelector(`[name=${n}]`);
    const upd = {};
    if (ed) Object.assign(upd, { full_name: f("full_name").value.trim(), employee_id: +f("employee_id").value || null });
    if (mm) Object.assign(upd, { department_id: +f("department_id").value || null, role: f("role").value || null, group_id: +f("group_id").value || null });
    if (mm && f("title_id")) upd.title_id = +f("title_id").value || null;
    if (mm && f("monthly_target")) upd.monthly_target = f("monthly_target").value === "" ? null : Math.round(+f("monthly_target").value);
    if (admin) Object.assign(upd, { start_date: f("start_date").value || null, probation_end: f("probation_end").value || null });
    if (admin && f("can_edit_tree")) Object.assign(upd, { can_edit_tree: f("can_edit_tree").checked, can_edit_employees: f("can_edit_employees").checked });
    if (admin && permsReady() && m.role === "admin" && f("perm_aa")) {
      const on = f("perm_aa").checked, had = theirs.has("see_agent_activity");
      if (on !== had) upd.perms = on ? [...theirs, "see_agent_activity"] : [...theirs].filter((k) => k !== "see_agent_activity");
    }
    if (gr && permsReady() && m.role !== "admin") {
      const next = new Set(theirs);
      el.querySelectorAll("[name=perm]:not(:disabled)").forEach((c) => (c.checked ? next.add(c.value) : next.delete(c.value)));
      const arr = PERMS.map((p) => p[0]).filter((k) => next.has(k));
      if (arr.join() !== PERMS.map((p) => p[0]).filter((k) => theirs.has(k)).join() || theirs.size !== arr.length) upd.perms = arr;
    }
    if (b.dataset.st) upd.status = b.dataset.st;
    const msg = el.querySelector("#mm");
    if (upd.status === "active" && (!(upd.role ?? m.role) || !(upd.department_id ?? m.department_id))) { msg.className = "msg error"; msg.textContent = "Choose a department and role before approving."; return; }
    if (Object.keys(upd).length) {
      const { error } = await db.from("members").update(upd).eq("id", m.id);
      if (error) { msg.className = "msg error"; msg.textContent = errText(error); return; }
    }
    if (mm) {
      const want = [...el.querySelectorAll("[name=cty]:checked")].map((c) => +c.value);
      const del = [...have].filter((c) => !want.includes(c)), add = want.filter((c) => !have.has(c));
      if (del.length) await db.from("member_countries").delete().eq("member_id", m.id).in("country_id", del);
      if (add.length) await db.from("member_countries").insert(add.map((c) => ({ member_id: m.id, country_id: c })));
    }
    toast(upd.status === "active" && m.status !== "active" ? "Approved ✓" : "Saved");
    close(); done();
  })));
}
