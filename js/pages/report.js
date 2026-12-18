import { leadsGrid, wireLeadsGrid, readLeads, oldNotes, isSalesRole, reportBody } from "../leads.js";
import { db, state, h, q, today, fmtDate, fmtUsd, options, pageHead, toast, errText, isAdmin, loadPeople, memberName, modal, withBusy, confirmBox } from "../core.js";

let ctx;

export async function render(main, params) {
  const L = state.lists, me = state.member;
  const date = (isAdmin() && params.get("date")) || today();
  const memberId = (isAdmin() && params.get("member")) || me.id;
  const P = isAdmin() ? await loadPeople() : null;
  const target = memberId === me.id ? me : P.memById[memberId];
  const editable = isAdmin() || date === today();
  const sales = isSalesRole(target?.role);

  const [report] = await q(db.from("daily_reports").select("*").eq("member_id", memberId).eq("report_date", date));
  const onbs = report ? await q(db.from("onboardings").select("*").eq("report_id", report.id).order("id")) : [];
  const past = await q(db.from("daily_reports").select("id,report_date,submitted_at").eq("member_id", memberId).order("report_date", { ascending: false }).limit(31));
  ctx = { date, memberId, target, report, removed: [], editable, sales };

  const adminBar = isAdmin() ? `<div class="card" style="margin-bottom:16px"><div class="filters" style="margin:0">
      <div class="field"><label>Person</label><select id="rpMember">${P.members.filter((x) => x.status === "active").map((x) => `<option value="${x.id}" ${x.id === memberId ? "selected" : ""}>${h(memberName(x, P))}</option>`).join("")}</select></div>
      <div class="field"><label>Date</label><input type="date" id="rpDate" value="${date}" max="${today()}"></div>
      <button class="btn plain sm" id="rpGo">Open</button><span class="muted" style="font-size:12.5px">Admin: you can open and edit any person's report for any day.</span></div></div>` : "";

  main.innerHTML = pageHead("Daily report", `${h(fmtDate(date))}${target && target.id !== me.id ? " · " + h(target.full_name || target.email) : ""} · one report per day`,
    report?.submitted_at ? `<span class="pill ok">✓ Submitted ${new Date(report.submitted_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span>` : `<span class="pill warn">Not submitted yet</span>`) +
    adminBar +
    (!editable ? `<div class="card" style="margin-bottom:16px"><span class="lock">🔒 This day is closed. Only an admin can change it.</span></div>` : "") +
    `<div class="grid g2" style="grid-template-columns:1.6fr 1fr">
      ${sales ? `<div class="card gold">
        <h3>Leads today</h3>
        ${leadsGrid(report, editable)}
        <div class="field" style="margin-top:14px"><label>Comment</label><textarea id="comment" rows="3" maxlength="5000" placeholder="Anything to add (optional)" ${editable ? "" : "readonly"}>${h(report?.comment || "")}</textarea></div>
        ${oldNotes(report) ? `<details style="margin-top:10px"><summary class="muted" style="cursor:pointer;font-size:12.5px">Notes written in the earlier format</summary>${oldNotes(report)}</details>` : ""}
      </div>` : `<div class="card gold">
        <h3>What I did today</h3>
        <div class="field"><textarea id="did" rows="5" maxlength="5000" placeholder="Calls, chats, meetings, follow-ups…" ${editable ? "" : "readonly"}>${h(report?.did_today || "")}</textarea></div>
        <div class="form-grid" style="grid-template-columns:1fr 1fr;margin-top:14px">
          <div class="field"><label>Problems faced</label><textarea id="faced" rows="4" maxlength="5000" ${editable ? "" : "readonly"}>${h(report?.problems_faced || "")}</textarea></div>
          <div class="field"><label>Problems solved</label><textarea id="solved" rows="4" maxlength="5000" ${editable ? "" : "readonly"}>${h(report?.problems_solved || "")}</textarea></div>
        </div>
      </div>`}
      <div class="card"><h3>Past reports</h3>
        ${past.length ? `<div class="team-list">${past.map((r) => `<a href="#" data-past="${r.id}" class="spread" style="color:inherit;text-decoration:none;padding:6px 4px;border-bottom:1px solid #1c1c1c">
          <span>${h(fmtDate(r.report_date))}</span><span class="pill ${r.submitted_at ? "ok" : "mute"}">${r.submitted_at ? "✓" : "draft"}</span></a>`).join("")}</div>` : `<div class="empty">No reports yet</div>`}
      </div>
    </div>
    <div class="card" style="margin-top:16px">
      <div class="spread"><h3 style="margin:0">Onboardings today (first deposits)</h3>${editable ? `<button class="btn ghost sm" id="addRow">+ Add onboarding</button>` : ""}</div>
      <div class="table-wrap" style="margin-top:12px"><table class="onb-table"><thead><tr>
        <th>Player ID</th><th>Country</th><th>Project</th><th>Source</th><th>FD method</th><th>Amount</th><th>FD USD</th><th>TG / WhatsApp</th><th></th></tr></thead>
        <tbody id="rows"></tbody></table></div>
      <div id="onbEmpty" class="empty">No onboardings added.${editable ? " Click “+ Add onboarding”." : ""}</div>
    </div>
    ${editable ? `<div class="row" style="margin-top:16px;justify-content:flex-end"><span class="msg" id="msg"></span><button class="btn" id="save">${report?.submitted_at ? "Save changes" : "Submit report"}</button></div>` : ""}`;

  if (sales) wireLeadsGrid(main);
  onbs.forEach((o) => addRow(o));
  syncEmpty();

  main.querySelector("#addRow")?.addEventListener("click", () => { addRow(); syncEmpty(); main.querySelector("#rows tr:last-child input")?.focus(); });
  main.querySelector("#save")?.addEventListener("click", (e) => withBusy(e.target, save));
  main.querySelector("#rpGo")?.addEventListener("click", () => { location.hash = `#/report?member=${main.querySelector("#rpMember").value}&date=${main.querySelector("#rpDate").value}`; });
  main.querySelectorAll("[data-past]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); showPast(+a.dataset.past); }));

  function syncEmpty() { main.querySelector("#onbEmpty").classList.toggle("hidden", main.querySelectorAll("#rows tr").length > 0); }

  function addRow(o = {}) {
    const ro = editable ? "" : "disabled";
    const tr = document.createElement("tr");
    if (o.id) tr.dataset.id = o.id;
    tr.innerHTML = `
      <td style="min-width:130px"><input name="player_id" inputmode="numeric" value="${h(o.player_id || "")}" placeholder="e.g. 123456789" ${ro}><div class="msg warn" style="font-size:12px;margin-top:4px"></div></td>
      <td style="min-width:130px"><select name="country_id" ${ro}>${options(L.countries, o.country_id, { empty: "Country" })}</select></td>
      <td style="min-width:110px"><select name="project_id" ${ro}>${options(L.projects, o.project_id, { empty: "Project" })}</select></td>
      <td style="min-width:120px"><select name="source_id" ${ro}>${options(L.sources, o.source_id, { empty: "Source" })}</select></td>
      <td style="min-width:140px"><select name="method_id" ${ro}>${options(L.methods, o.method_id, { empty: "Method" })}</select></td>
      <td style="min-width:100px"><input name="amount" value="${h(o.amount || "")}" placeholder="100 / 5000 EGP" maxlength="40" ${ro}></td>
      <td style="min-width:90px"><input name="fd_usd" type="number" min="0" step="0.01" value="${o.fd_usd ?? ""}" placeholder="USD" ${ro}></td>
      <td style="min-width:150px"><input name="contact" value="${h(o.contact || "")}" placeholder="@user or +20…" maxlength="80" ${ro}><div class="msg warn" style="font-size:12px;margin-top:4px"></div></td>
      <td>${editable ? `<button class="btn danger sm" title="Remove">✕</button>` : ""}</td>`;
    main.querySelector("#rows").appendChild(tr);
    tr.querySelector(".btn.danger")?.addEventListener("click", () => {
      if (tr.dataset.id) { if (!confirmBox("Remove this onboarding?")) return; ctx.removed.push(+tr.dataset.id); }
      tr.remove(); syncEmpty();
    });
    const pid = tr.querySelector('[name=player_id]'), contact = tr.querySelector('[name=contact]');
    const check = async () => {
      const [pm, cm] = tr.querySelectorAll(".msg.warn");
      pm.textContent = ""; cm.textContent = "";
      const p = pid.value.trim();
      if (p && !/^[0-9]{5,15}$/.test(p)) { pm.textContent = "Player ID: 5–15 digits"; return; }
      const dupHere = [...main.querySelectorAll('#rows [name=player_id]')].filter((x) => x !== pid && x.value.trim() === p && p);
      if (dupHere.length) { pm.textContent = "Entered twice in this report"; return; }
      if (!p && !contact.value.trim()) return;
      const { data } = await db.rpc("check_onboarding", { p_player_id: p, p_contact: contact.value.trim() });
      if (!data) return;
      if (data.player_exists && !tr.dataset.id) pm.textContent = "Already in Hive";
      if (data.contact_other_player) cm.textContent = `Same contact has Player ID ${data.contact_other_player.player_id} (${data.contact_other_player.by || "?"}, ${data.contact_other_player.fd_date})`;
    };
    pid.addEventListener("change", check); contact.addEventListener("change", check);
  }
}

async function save() {
  const main = document.querySelector("#main"), msg = main.querySelector("#msg");
  msg.className = "msg"; msg.textContent = "";
  // validate rows
  const rows = [...main.querySelectorAll("#rows tr")].map((tr) => {
    const v = (n) => tr.querySelector(`[name=${n}]`).value.trim();
    return { tr, id: tr.dataset.id ? +tr.dataset.id : null, player_id: v("player_id"), country_id: +v("country_id") || null, project_id: +v("project_id") || null, source_id: +v("source_id") || null, method_id: +v("method_id") || null, amount: v("amount") || null, fd_usd: v("fd_usd") === "" ? null : +v("fd_usd"), contact: v("contact") || null };
  });
  const ids = new Set();
  for (const r of rows) {
    const bad = !/^[0-9]{5,15}$/.test(r.player_id) ? "Player ID must be 5–15 digits" : !r.country_id ? "Choose a country" : !r.project_id ? "Choose a project" : !r.source_id ? "Choose a source" : !r.method_id ? "Choose the FD method" : r.fd_usd == null || r.fd_usd < 0 || r.fd_usd > 1e6 ? "Enter FD in USD" : ids.has(r.player_id) ? "Same Player ID twice" : null;
    ids.add(r.player_id);
    if (bad) { msg.className = "msg error"; msg.textContent = `Row ${rows.indexOf(r) + 1}: ${bad}`; r.tr.querySelector("input,select").focus(); return; }
  }
  let body;
  if (ctx.sales) body = { comment: main.querySelector("#comment").value.trim(), ...readLeads(main) };
  else {
    const did = main.querySelector("#did").value.trim();
    if (!did) { msg.className = "msg error"; msg.textContent = "Write what you did today."; return; }
    body = { did_today: did, problems_faced: main.querySelector("#faced").value.trim(), problems_solved: main.querySelector("#solved").value.trim() };
  }
  try {
    const payload = { member_id: ctx.memberId, report_date: ctx.date, ...body, submitted_at: ctx.report?.submitted_at || new Date().toISOString(), updated_at: new Date().toISOString() };
    let report;
    const res = ctx.report
      ? await db.from("daily_reports").update(payload).eq("id", ctx.report.id).select().single()
      : await db.from("daily_reports").insert(payload).select().single();
    if (res.error) throw res.error;
    report = res.data;
    if (!report) throw new Error("Could not save the report");
    ctx.report = report;
    for (const id of ctx.removed) { const { error } = await db.from("onboardings").delete().eq("id", id); if (error) throw error; }
    ctx.removed = [];
    const empId = ctx.target?.employee_id ?? null;
    for (const r of rows) {
      const rec = { fd_date: ctx.date, report_id: report.id, player_id: r.player_id, country_id: r.country_id, project_id: r.project_id, source_id: r.source_id, method_id: r.method_id, amount: r.amount, fd_usd: r.fd_usd, contact: r.contact };
      if (r.id) { const { error } = await db.from("onboardings").update(rec).eq("id", r.id); if (error) throw error; }
      else {
        if (isAdmin()) Object.assign(rec, { member_id: ctx.memberId, employee_id: empId });
        const { data, error } = await db.from("onboardings").insert(rec).select("id").single();
        if (error) { r.tr.querySelector(".msg.warn").textContent = errText(error); throw error; }
        r.tr.dataset.id = data.id;
      }
    }
    msg.className = "msg ok"; msg.textContent = "Saved ✓";
    toast("Report saved");
    main.querySelector("#save").textContent = "Save changes";
  } catch (e) {
    msg.className = "msg error"; msg.textContent = errText(e);
  }
}

async function showPast(id) {
  const [r] = await q(db.from("daily_reports").select("*").eq("id", id));
  const onbs = await q(db.from("onboardings").select("*").eq("report_id", id));
  const L = state.lists;
  const block = (t, v) => `<h3 style="margin:14px 0 6px;font-size:13px" class="muted">${t}</h3><div style="white-space:pre-wrap;line-height:1.55">${h(v || "–")}</div>`;
  const { el } = modal(`Report · ${fmtDate(r.report_date)}`, reportBody(r, ctx.target?.role) +
    `<h3 style="margin:18px 0 6px;font-size:13px" class="muted">Onboardings (${onbs.length})</h3>` +
    (onbs.length ? `<div class="table-wrap"><table><thead><tr><th>Player ID</th><th>Country</th><th>Project</th><th>Source</th><th class="n">FD USD</th></tr></thead><tbody>${onbs.map((o) => `<tr><td>${h(o.player_id)}</td><td>${h(L.countryById[o.country_id]?.name || "")}</td><td>${h(L.projectById[o.project_id]?.name || "")}</td><td>${h(L.sourceById[o.source_id]?.name || "")}</td><td class="n">${fmtUsd(o.fd_usd)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="muted">None</div>`) +
    (r.report_date === today() || isAdmin() ? `<div class="row" style="margin-top:16px"><a class="btn sm" href="#/report${isAdmin() ? `?member=${r.member_id}&date=${r.report_date}` : ""}">Edit</a></div>` : `<p class="lock" style="margin-top:14px">🔒 Closed. Only an admin can change past days.</p>`));
  el.querySelector("a.btn")?.addEventListener("click", () => document.querySelector(".modal-bg")?.remove());
}
