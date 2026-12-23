import { parseForms, matchList, matchMethod, sameManager, contactOf, AGENT_FIELDS } from "../agentform.js";
import { leadsGrid, wireLeadsGrid, readLeads, oldNotes, isSalesRole, reportBody } from "../leads.js";
import { dropOnbCache, db, state, h, q, today, fmtDate, fmtUsd, options, pageHead, toast, errText, isAdmin, can, loadPeople, memberName, modal, withBusy, confirmBox } from "../core.js";

let ctx;

export async function render(main, params) {
  const L = state.lists, me = state.member;
  const boss = can("edit_reports");   // may open and edit anyone's report for any day
  const date = (boss && params.get("date")) || today();
  const memberId = (boss && params.get("member")) || me.id;
  const P = boss ? await loadPeople() : null;
  const target = memberId === me.id ? me : P.memById[memberId];
  const editable = boss || date === today();
  const sales = isSalesRole(target?.role);

  const [report] = await q(db.from("daily_reports").select("*").eq("member_id", memberId).eq("report_date", date));
  const onbs = report ? await q(db.from("onboardings").select("*").eq("report_id", report.id).order("id")) : [];
  const past = await q(db.from("daily_reports").select("id,report_date,submitted_at").eq("member_id", memberId).order("report_date", { ascending: false }).limit(31));
  const btOk = can("bt_agents");
  const btRows = await q(db.from("agents").select("*").eq("kind", "bt").eq("member_id", memberId).eq("agent_date", date).order("created_at")).catch(() => []);
  const favs = btOk ? new Set((await q(db.from("bt_favorites").select("employee_id")).catch(() => [])).map((f) => f.employee_id)) : new Set();
  const PE = btOk || btRows.length ? (P || await loadPeople()) : null;
  ctx = { date, memberId, target, report, removed: [], btRemoved: [], editable, sales };

  const adminBar = boss ? `<div class="card" style="margin-bottom:16px"><div class="filters" style="margin:0">
      <div class="field"><label>Person</label><select id="rpMember">${P.members.filter((x) => x.status === "active").map((x) => `<option value="${x.id}" ${x.id === memberId ? "selected" : ""}>${h(memberName(x, P))}</option>`).join("")}</select></div>
      <div class="field"><label>Date</label><input type="date" id="rpDate" value="${date}" max="${today()}"></div>
      <button class="btn plain sm" id="rpGo">Open</button><span class="muted" style="font-size:12.5px">You can open and edit any person's report for any day.</span></div></div>` : "";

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
      <div class="spread"><h3 style="margin:0">Onboardings today (first deposits)</h3>${editable ? `<div class="row">${btOk ? `<button class="btn ghost sm" id="addBt" title="Add a BT agent">+ BT agent</button>` : ""}<button class="btn ghost sm" id="pasteForm" title="Paste the onboarding form from the Reddy chat">+ Add onboarding</button></div>` : ""}</div>
      <div class="table-wrap" style="margin-top:12px"><table class="onb-table"><thead><tr>
        <th>Player ID</th><th>Country</th><th>Project</th><th>Source</th><th>FD method</th><th>FD USD</th><th>TG / WhatsApp</th><th></th></tr></thead>
        <tbody id="rows"></tbody></table></div>
      <div id="onbEmptyMarker"></div><div id="onbEmpty" class="empty">No onboardings added.${editable ? " Click “+ Add onboarding” and paste the form from the Reddy chat." : ""}</div>
    </div>
    <div class="card${btRows.length || btOk ? "" : " hidden"}" id="btCard" style="margin-top:16px">
      <h3 style="margin:0">BT agents today</h3>
      <div class="table-wrap" style="margin-top:12px"><table class="onb-table bt-table"><thead><tr>
        <th></th><th>Player ID</th><th>Source (lead from)</th><th>Full name</th><th>Country</th><th>E-mail</th><th>Phone</th><th>Document no.</th><th>Method</th><th>Wallet</th></tr></thead>
        <tbody id="btRows"></tbody></table></div>
      <div id="btEmpty" class="empty">No BT agents added.${editable && btOk ? " Click “+ BT agent”." : ""}</div>
    </div>
    ${editable ? `<div class="row" style="margin-top:16px;justify-content:flex-end"><span class="msg" id="msg"></span><button class="btn" id="save">${report?.submitted_at ? "Save changes" : "Submit report"}</button></div>` : ""}`;

  if (sales) wireLeadsGrid(main);
  onbs.forEach((o) => addRow(o));
  syncEmpty();
  btRows.forEach((a) => addBt(a)); syncBt();
  main.querySelector("#addBt")?.addEventListener("click", () => { addBt(); syncBt(); main.querySelector("#btRows tr:last-child input")?.focus(); });

  main.querySelector("#pasteForm")?.addEventListener("click", pasteForms);
  main.querySelector("#save")?.addEventListener("click", (e) => withBusy(e.target, save));
  main.querySelector("#rpGo")?.addEventListener("click", () => { location.hash = `#/report?member=${main.querySelector("#rpMember").value}&date=${main.querySelector("#rpDate").value}`; });
  main.querySelectorAll("[data-past]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); showPast(+a.dataset.past); }));

  async function pasteForms() {
    const PP = P || await loadPeople(), emp = target?.employee_id ? PP.empById[target.employee_id] : null;
    const who = { full_name: target?.full_name, email: target?.email, emp_name: emp?.name_en, reddy_login: [emp?.pc_login, emp?.mailbox].filter(Boolean).join(" ") };
    const { el, close } = modal("Add onboarding", `<p class="muted" style="margin-top:0">Copy the whole form from the Reddy chat and paste it here. <b>Add to report</b> saves it at once.</p>
      <textarea id="pf" rows="10" placeholder="Project:Melbet\nSource:Cold Lead\nPlayer's Account ID:…\nFD method:Bank transfer (BT)"></textarea>
      <div id="pfPrev" style="margin-top:12px"></div>
      <div class="row" style="margin-top:14px;justify-content:flex-end;align-items:center;gap:10px"><span class="msg" id="pfMsg"></span><button class="btn" id="pfAdd" disabled>Add to report</button></div>`);
    el.style.maxWidth = "1000px";
    const ta = el.querySelector("#pf"), prev = el.querySelector("#pfPrev"), add = el.querySelector("#pfAdd"), pmsg = el.querySelector("#pfMsg");
    let forms = [];
    const pick = {};                                  // what is chosen per Player ID (kept while the text changes)
    const okUsd = (v) => v !== "" && v != null && +v > 0 && +v <= 1e6;
    const FIELDS = [["country_id", "Country", L.countries], ["project_id", "Project", L.projects], ["source_id", "Source", L.sources], ["method_id", "FD method", L.methods]];
    const missing = (x) => { const c = pick[x.f.player_id] || {}; return [...FIELDS.filter(([k]) => !c[k]).map(([, n]) => n), ...(okUsd(c.fd_usd) ? [] : ["FD USD"])]; };
    const check = () => {
      const ok = forms.filter((x) => x.f.player_id);
      add.disabled = !ok.length || ok.some((x) => missing(x).length);
      add.textContent = ok.length > 1 ? `Add ${ok.length} onboardings` : "Add to report";
    };
    const read = () => {
      forms = parseForms(ta.value).map((f) => {
        const country = matchList(L.countries, f.country), project = matchList(L.projects, f.project), source = matchList(L.sources, f.source), method = matchMethod(L.methods, f.fd_method);
        const warn = [];
        if (!/^[0-9]{5,15}$/.test(f.player_id || "")) warn.push("No valid Player ID");
        if (f.country && !country) warn.push(`Country “${f.country}” is not in the list`);
        if (f.project && !project) warn.push(`Project “${f.project}” is not in the list`);
        if (f.source && !source) warn.push(`Source “${f.source}” is not in the list`);
        if (f.fd_method && !method) warn.push(`FD method “${f.fd_method}” is not in the list`);
        if (f.manager_in_form && !sameManager(f.manager_in_form, who))
          warn.push(`The form says manager “${f.manager_in_form}”, but this report is for ${emp?.name_en || target?.full_name || "you"}`);
        if ([...main.querySelectorAll("#rows [name=player_id]")].some((x) => x.value.trim() === f.player_id)) warn.push("Already in this report – the details will be attached to it");
        if (f.player_id && !pick[f.player_id]) pick[f.player_id] = { country_id: country?.id, project_id: project?.id, source_id: source?.id, method_id: method?.id, fd_usd: "" };
        return { f, warn };
      });
      const sel = (x, k, list, name) => `<select class="pf-c" data-p="${h(x.f.player_id)}" data-k="${k}">${options(list, pick[x.f.player_id]?.[k], { empty: name })}</select>`;
      prev.innerHTML = forms.length ? `<div class="table-wrap"><table><thead><tr><th>Player ID</th><th>Agent</th><th>Country</th><th>Project</th><th>Source</th><th>FD method</th><th>FD USD</th></tr></thead><tbody>
        ${forms.map((x) => `<tr><td><b>${h(x.f.player_id || "–")}</b><div class="muted" style="font-size:12px">${h(contactOf(x.f) || "")}</div></td><td>${h(x.f.full_name || "")}</td>
          ${x.f.player_id ? FIELDS.map(([k, n, list]) => `<td>${sel(x, k, list, n)}</td>`).join("") + `<td><input class="pf-c" data-p="${h(x.f.player_id)}" data-k="fd_usd" type="number" min="0" step="0.01" placeholder="FD USD" value="${h(pick[x.f.player_id]?.fd_usd ?? "")}" style="width:110px"></td>` : `<td colspan="5"></td>`}</tr>
          ${x.warn.length ? `<tr><td colspan="7" class="msg warn" style="font-size:12.5px;padding-top:0">⚠ ${x.warn.map(h).join(" · ")}</td></tr>` : ""}`).join("")}
        </tbody></table></div><p class="muted" style="font-size:12.5px;margin-bottom:0">Check each row and fill what is empty. The form's “FD method” line (Bank transfer (BT), Crypto, Other) is chosen for you when it matches the list.</p>` : (ta.value.trim() ? `<div class="msg warn">Could not read a form. Each line should look like “Label: value”.</div>` : "");
      prev.querySelectorAll(".pf-c").forEach((i) => i.addEventListener(i.tagName === "SELECT" ? "change" : "input", () => { const c = pick[i.dataset.p]; c[i.dataset.k] = i.dataset.k === "fd_usd" ? i.value : +i.value || null; check(); }));
      check();
    };
    ta.addEventListener("input", read); setTimeout(() => ta.focus(), 30);
    add.addEventListener("click", () => withBusy(add, async () => {
      pmsg.className = "msg"; pmsg.textContent = "";
      try {
        const n = await saveForms(forms.filter((x) => x.f.player_id).map((x) => ({ f: x.f, c: pick[x.f.player_id] })));
        syncEmpty(); close();
        toast(`Saved ${n} onboarding${n > 1 ? "s" : ""} ✓`);
      } catch (e) { pmsg.className = "msg error"; pmsg.textContent = errText(e); }
    }));
  }

  // save pasted forms at once: a draft report is made if needed (it still has to be submitted at the end of the day)
  async function saveForms(list) {
    dropOnbCache();
    if (!ctx.report) {
      const { data, error } = await db.from("daily_reports").insert({ member_id: ctx.memberId, report_date: ctx.date, updated_at: new Date().toISOString() }).select().single();
      if (error) throw error;
      ctx.report = data;
    }
    const empId = ctx.target?.employee_id ?? null;
    let n = 0;
    for (const { f, c } of list) {
      let tr = [...main.querySelectorAll("#rows tr")].find((r) => r.querySelector("[name=player_id]").value.trim() === f.player_id);
      const rec = { fd_date: ctx.date, report_id: ctx.report.id, player_id: f.player_id, country_id: c.country_id, project_id: c.project_id, source_id: c.source_id, method_id: c.method_id, fd_usd: +c.fd_usd, contact: (contactOf(f) || "").slice(0, 80) || null };
      let id = tr?.dataset.id ? +tr.dataset.id : null;
      if (id) {
        const { error } = await db.from("onboardings").update(rec).eq("id", id); if (error) throw new Error(`${f.player_id}: ${errText(error)}`);
      } else {
        if (can("edit_reports")) Object.assign(rec, { member_id: ctx.memberId, employee_id: empId });
        const { data, error } = await db.from("onboardings").insert(rec).select("id").single();
        if (error) throw new Error(`${f.player_id}: ${errText(error)}`);
        id = data.id;
      }
      const a = { player_id: f.player_id, onboarding_id: id, member_id: ctx.memberId, employee_id: empId, extra: f.extra || {} };
      for (const [k] of AGENT_FIELDS) a[k] = f[k] ?? null;
      const { error: ae } = await db.from("agents").upsert(a, { onConflict: "player_id" });
      if (ae) toast(`Onboarding ${f.player_id} saved, but agent details were not: ${errText(ae)}`);
      if (tr) tr.remove();
      addRow({ id, ...rec }, null, ae ? f : null);
      n++;
    }
    return n;
  }

  function syncBt() { main.querySelector("#btEmpty").classList.toggle("hidden", main.querySelectorAll("#btRows tr").length > 0); }
  function srcOptions(sel) {
    const emps = PE.employees.filter((e) => e.active || e.id === sel), fav = emps.filter((e) => favs.has(e.id));
    const opt = (e) => `<option value="${e.id}" ${e.id === sel ? "selected" : ""}>${favs.has(e.id) ? "★ " : ""}${h(e.name_en)}</option>`;
    return `<option value="">Source</option>${fav.length ? `<optgroup label="★ Favourites">${fav.map(opt).join("")}</optgroup><optgroup label="Everyone">` : ""}${emps.filter((e) => !favs.has(e.id)).map(opt).join("")}${fav.length ? "</optgroup>" : ""}`;
  }
  function refreshSources() { main.querySelectorAll("#btRows [name=lead]").forEach((s) => { const v = +s.value || null; s.innerHTML = srcOptions(v); s.closest("td").querySelector(".fav").textContent = v && favs.has(v) ? "★" : "☆"; }); }
  function addBt(a = {}) {
    const ro = editable && (btOk || can("edit_reports")) ? "" : "disabled";
    const tr = document.createElement("tr");
    if (a.player_id) tr.dataset.pid = a.player_id;
    const inp = (n, v, ph, w = 120, extra = "") => `<td style="min-width:${w}px"><input name="${n}" value="${h(v ?? "")}" placeholder="${ph}" ${extra} ${ro}></td>`;
    tr.innerHTML = `<td style="white-space:nowrap">${!ro ? `<button class="btn sm bt-ok" type="button" title="Save this BT agent now (no need to submit the report)">✓ Save</button> ` : ""}${!ro && (!a.player_id || can("delete_records")) ? `<button class="btn danger sm del" title="Remove">✕</button>` : ""}<div class="msg error bt-msg" style="font-size:12px;margin-top:4px;white-space:normal;max-width:220px"></div></td>
      ${inp("player_id", a.player_id, "e.g. 123456789", 130, `inputmode="numeric" ${a.player_id ? "readonly" : ""}`)}
      <td style="min-width:190px"><div class="row" style="gap:4px;flex-wrap:nowrap"><select name="lead" ${ro}>${srcOptions(a.lead_employee_id)}</select><button class="btn plain sm fav" type="button" title="Add this person to your favourites (they show at the top)" ${ro}>${a.lead_employee_id && favs.has(a.lead_employee_id) ? "★" : "☆"}</button></div></td>
      ${inp("full_name", a.full_name, "Full name", 160)}
      <td style="min-width:130px"><select name="country" ${ro}><option value="">Country</option>${state.lists.countries.filter((c) => c.active !== false || c.name === a.country).map((c) => `<option ${c.name === a.country ? "selected" : ""}>${h(c.name)}</option>`).join("")}</select></td>
      ${inp("email", a.email, "name@mail.com", 160, 'type="email"')}${inp("phone", a.phone, "+20…", 130)}${inp("document_number", a.document_number, "Document no.", 130)}${inp("method", a.method, "Method", 120)}${inp("wallet", a.wallet, "Wallet", 150)}
`;
    main.querySelector("#btRows").appendChild(tr);
    if (a.player_id) markBt(tr, true);
    tr.querySelectorAll("input,select").forEach((el) => el.addEventListener("input", () => markBt(tr, false)));
    tr.querySelector(".bt-ok")?.addEventListener("click", (e) => withBusy(e.target, async () => {
      const b = readBt(tr), bad = btProblem(b), m = tr.querySelector(".bt-msg");
      if (bad) { m.textContent = bad; return; }
      try { await saveBt(b); toast(`BT agent ${b.player_id} saved`); } catch (err) { m.textContent = errText(err); }
    }));
    tr.querySelector(".del")?.addEventListener("click", async () => {
      if (tr.dataset.pid) {
        if (!confirmBox("Delete this BT agent?")) return;
        const { error } = await db.from("agents").delete().eq("player_id", tr.dataset.pid).eq("kind", "bt");
        if (error) { tr.querySelector(".bt-msg").textContent = errText(error); return; }
        toast(`BT agent ${tr.dataset.pid} deleted`);
      }
      tr.remove(); syncBt();
    });
    tr.querySelector("[name=lead]").addEventListener("change", (e) => { tr.querySelector(".fav").textContent = favs.has(+e.target.value) ? "★" : "☆"; });
    tr.querySelector(".fav").addEventListener("click", async () => {
      const id = +tr.querySelector("[name=lead]").value; if (!id) { toast("Choose a person first"); return; }
      const on = favs.has(id);
      const { error } = on ? await db.from("bt_favorites").delete().eq("employee_id", id) : await db.from("bt_favorites").insert({ employee_id: id });
      if (error) { toast(errText(error)); return; }
      on ? favs.delete(id) : favs.add(id); refreshSources();
      toast(on ? "Removed from favourites" : "Added to favourites");
    });
  }

  function syncEmpty() { main.querySelector("#onbEmpty").classList.toggle("hidden", main.querySelectorAll("#rows tr").length > 0); }

  function addRow(o = {}, agent = null, unsavedAgent = null) {
    const ro = editable ? "" : "disabled";
    const tr = document.createElement("tr");
    if (o.id) tr.dataset.id = o.id;
    if (agent) tr._agent = agent;
    if (unsavedAgent) tr._agent = unsavedAgent;
    tr.innerHTML = `
      <td style="min-width:130px"><input name="player_id" inputmode="numeric" value="${h(o.player_id || "")}" placeholder="e.g. 123456789" ${ro}><div class="msg warn" style="font-size:12px;margin-top:4px"></div>${agent ? `<span class="pill gold agent-pill" title="The rest of the form goes to the Agents tab when you save">📇 ${h(agent.full_name || "agent details")}</span>` : ""}</td>
      <td style="min-width:130px"><select name="country_id" ${ro}>${options(L.countries, o.country_id, { empty: "Country" })}</select></td>
      <td style="min-width:110px"><select name="project_id" ${ro}>${options(L.projects, o.project_id, { empty: "Project" })}</select></td>
      <td style="min-width:120px"><select name="source_id" ${ro}>${options(L.sources, o.source_id, { empty: "Source" })}</select></td>
      <td style="min-width:140px"><select name="method_id" ${ro}>${options(L.methods, o.method_id, { empty: "Method" })}</select></td>
      <td style="min-width:90px"><input name="fd_usd" type="number" min="0" step="0.01" value="${o.fd_usd ?? ""}" placeholder="USD" ${ro}></td>
      <td style="min-width:150px"><input name="contact" value="${h(o.contact || "")}" placeholder="@user or +20…" maxlength="80" ${ro}><div class="msg warn" style="font-size:12px;margin-top:4px"></div></td>
      <td>${editable ? `<button class="btn danger sm" title="Remove">✕</button>` : ""}</td>`;
    main.querySelector("#rows").appendChild(tr);
    tr.querySelectorAll("select,input").forEach((el) => { if (agent && !el.value && el.name !== "contact") el.closest("td").classList.add("need"); el.addEventListener("input", () => el.value && el.closest("td").classList.remove("need")); });
    tr.querySelector(".btn.danger")?.addEventListener("click", async () => {
      if (tr.dataset.id) {
        if (!confirmBox("Remove this onboarding?")) return;
        const { error } = await db.from("onboardings").delete().eq("id", +tr.dataset.id);
        if (error) { toast(errText(error)); return; }
        dropOnbCache(); toast("Onboarding removed");
      }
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

// BT agent rows: read, check and save one row (used by the row's ✓ button and by Submit)
function readBt(tr) {
  const v = (n) => tr.querySelector(`[name=${n}]`).value.trim();
  return { tr, old: tr.dataset.pid || null, player_id: v("player_id"), lead_employee_id: +v("lead") || null, full_name: v("full_name") || null, country: v("country") || null, email: v("email") || null, phone: v("phone") || null, document_number: v("document_number") || null, method: v("method") || null, wallet: v("wallet") || null };
}
function btProblem(b) {
  const dup = [...document.querySelectorAll("#btRows [name=player_id], #rows [name=player_id]")].filter((x) => x.closest("tr") !== b.tr && x.value.trim() === b.player_id).length;
  return !/^[0-9]{5,15}$/.test(b.player_id) ? "Player ID must be 5–15 digits" : !b.lead_employee_id ? "Choose the source (who gave the lead)" : !b.full_name ? "Enter the full name" : !b.country ? "Choose the country" : dup ? "Same Player ID twice in this report" : null;
}
async function saveBt(b) {
  const { tr, old, ...rec } = b;
  if (old) { delete rec.player_id; const { error } = await db.from("agents").update(rec).eq("player_id", old); if (error) throw error; }
  else {
    const { error } = await db.from("agents").insert({ ...rec, kind: "bt", member_id: ctx.memberId, employee_id: ctx.target?.employee_id ?? null, agent_date: ctx.date });
    if (error) throw new Error(error.code === "23505" ? "This Player ID is already in Hive (Agents)" : errText(error));
    tr.dataset.pid = b.player_id; tr.querySelector("[name=player_id]").readOnly = true;
  }
  markBt(tr, true);
}
function markBt(tr, saved) {
  tr.classList.toggle("bt-saved", saved); tr.dataset.saved = saved ? "1" : "";
  const ok = tr.querySelector(".bt-ok"); if (ok) { ok.textContent = saved ? "✓ Saved" : "✓ Save"; ok.classList.toggle("done", saved); }
  const m = tr.querySelector(".bt-msg"); if (m && saved) m.textContent = "";
}

async function save() {
  const main = document.querySelector("#main"), msg = main.querySelector("#msg");
  msg.className = "msg"; msg.textContent = "";
  // validate rows
  const rows = [...main.querySelectorAll("#rows tr")].map((tr) => {
    const v = (n) => tr.querySelector(`[name=${n}]`).value.trim();
    return { tr, id: tr.dataset.id ? +tr.dataset.id : null, player_id: v("player_id"), country_id: +v("country_id") || null, project_id: +v("project_id") || null, source_id: +v("source_id") || null, method_id: +v("method_id") || null, fd_usd: v("fd_usd") === "" ? null : +v("fd_usd"), contact: v("contact") || null };
  });
  const ids = new Set();
  for (const r of rows) {
    const bad = !/^[0-9]{5,15}$/.test(r.player_id) ? "Player ID must be 5–15 digits" : !r.country_id ? "Choose a country" : !r.project_id ? "Choose a project" : !r.source_id ? "Choose a source" : !r.method_id ? "Choose the FD method" : r.fd_usd == null || r.fd_usd < 0 || r.fd_usd > 1e6 ? "Enter FD in USD" : ids.has(r.player_id) ? "Same Player ID twice" : null;
    ids.add(r.player_id);
    if (bad) { msg.className = "msg error"; msg.textContent = `Row ${rows.indexOf(r) + 1}: ${bad}`; r.tr.querySelector("input,select").focus(); return; }
  }
  const bts = [...main.querySelectorAll("#btRows tr")].filter((tr) => tr.dataset.saved !== "1").map(readBt);
  for (const b of bts) {
    const bad = btProblem(b);
    if (bad) { msg.className = "msg error"; msg.textContent = `BT agent ${bts.indexOf(b) + 1}: ${bad}`; b.tr.querySelector("input,select").focus(); return; }
  }
  let body;
  if (ctx.sales) body = { comment: main.querySelector("#comment").value.trim(), ...readLeads(main) };
  else {
    const did = main.querySelector("#did").value.trim();
    if (!did) { msg.className = "msg error"; msg.textContent = "Write what you did today."; return; }
    body = { did_today: did, problems_faced: main.querySelector("#faced").value.trim(), problems_solved: main.querySelector("#solved").value.trim() };
  }
  dropOnbCache();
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
      const rec = { fd_date: ctx.date, report_id: report.id, player_id: r.player_id, country_id: r.country_id, project_id: r.project_id, source_id: r.source_id, method_id: r.method_id, fd_usd: r.fd_usd, contact: r.contact };
      if (r.id) { const { error } = await db.from("onboardings").update(rec).eq("id", r.id); if (error) throw error; }
      else {
        if (can("edit_reports")) Object.assign(rec, { member_id: ctx.memberId, employee_id: empId });
        const { data, error } = await db.from("onboardings").insert(rec).select("id").single();
        if (error) { r.tr.querySelector(".msg.warn").textContent = errText(error); throw error; }
        r.tr.dataset.id = data.id;
      }
    }
    for (const pid of ctx.btRemoved) { const { error } = await db.from("agents").delete().eq("player_id", pid).eq("kind", "bt"); if (error) throw error; }
    ctx.btRemoved = [];
    for (const b of bts) { try { await saveBt(b); } catch (err) { throw new Error(`BT agent ${b.player_id}: ${errText(err)}`); } }
    const agentErrs = [];
    for (const r of rows) {
      const a = r.tr._agent; if (!a) continue;
      const rec = { player_id: r.player_id, onboarding_id: +r.tr.dataset.id || null, member_id: ctx.memberId, employee_id: empId, extra: a.extra || {} };
      for (const [k] of AGENT_FIELDS) rec[k] = a[k] ?? null;
      const { error } = await db.from("agents").upsert(rec, { onConflict: "player_id" });
      if (error) agentErrs.push(`${r.player_id}: ${errText(error)}`); else delete r.tr._agent;
    }
    if (agentErrs.length) toast("Report saved, but agent details were not saved for " + agentErrs.join("; "));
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
    (r.report_date === today() || can("edit_reports") ? `<div class="row" style="margin-top:16px"><a class="btn sm" href="#/report${can("edit_reports") ? `?member=${r.member_id}&date=${r.report_date}` : ""}">Edit</a></div>` : `<p class="lock" style="margin-top:14px">🔒 Closed. Only an admin can change past days.</p>`));
  el.querySelector("a.btn")?.addEventListener("click", () => document.querySelector(".modal-bg")?.remove());
}
