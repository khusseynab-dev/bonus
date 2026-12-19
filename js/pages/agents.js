import { db, state, h, toast, errText, can, isAdmin, fmtDate, pageHead, loadPeople, memberName, exportExcel, today, modal, withBusy, fetchAll } from "../core.js";
import { AGENT_FIELDS } from "../agentform.js";

// columns the user can show or hide (Date and Player ID are always shown); the choice is remembered on this computer
const BT_FIELDS = [["document_number", "Document number"], ["method", "Method"], ["wallet", "Wallet"]];
const BT_CARD = [...AGENT_FIELDS.filter(([k]) => ["full_name", "country", "email", "phone"].includes(k)), ...BT_FIELDS];
const EXTRA = ["Status TC", "Status Aff", "Affiliate ID", "Aff manager"];
const ALL_COLS = [["_kind", "Type"], ["_who", "Brought by"], ["_lead", "Source (lead from)"], ...BT_FIELDS, ...AGENT_FIELDS.map(([k, l]) => [k, k === "manager_in_form" ? "Manager in form" : l.replace(" (form)", "")]), ...EXTRA.map((k) => ["x:" + k, k])];
const DEFAULT_COLS = ["_kind", "_who", "full_name", "country", "city", "currency", "phone", "telegram", "language"];
const COLS_KEY = "hive-agent-cols";
const loadCols = () => { try { const c = JSON.parse(localStorage.getItem(COLS_KEY)); if (Array.isArray(c) && c.length) return c; } catch {} return DEFAULT_COLS; };

export async function render(main) {
  const me = state.member, all = can("see_agents");
  const [P, rows] = await Promise.all([loadPeople(), fetchAll(() => db.from("agents").select("*,onboardings(fd_date)").order("created_at", { ascending: false }).order("player_id"))]);
  const who = (a) => (a.member_id && P.memById[a.member_id] && memberName(P.memById[a.member_id], P)) || (a.employee_id && P.empById[a.employee_id]?.name_en) || a.manager_in_form || "–";
  const dateOf = (a) => a.onboardings?.fd_date || a.agent_date || a.created_at.slice(0, 10);
  // newest first; same day: newest added first
  const list = rows.map((a) => ({ a, d: dateOf(a), w: who(a) })).sort((x, y) => y.d.localeCompare(x.d) || String(y.a.created_at).localeCompare(String(x.a.created_at)) || y.a.player_id.localeCompare(x.a.player_id));
  let cols = loadCols();
  const avail = ALL_COLS.filter(([k]) => k !== "_who" || all);
  const empName = (id) => (id && P.empById[id]?.name_en) || "";
  const cell = (x, k) => k === "_kind" ? (x.a.kind === "bt" ? "BT agent" : "Agent") : k === "_lead" ? empName(x.a.lead_employee_id) : k === "_who" ? x.w : k.startsWith("x:") ? x.a.extra?.[k.slice(2)] ?? "" : x.a[k] ?? "";
  const managers = [...new Set(list.map((x) => x.w))].sort();
  const countries = [...new Set(list.map((x) => x.a.country).filter(Boolean))].sort();
  const months = [...new Set(list.map((x) => x.d.slice(0, 7)))].sort().reverse();

  main.innerHTML = pageHead("Agents", all ? "Details from the onboarding forms. Visible only to the person who brought the agent and to people with the “See agent details” switch." : "Your agents onboarded in the last 2 months. Older agents are kept, but only people with the “See agent details” switch can open them.",
    can("export") ? `<button class="btn ghost sm" id="exp">Export to Excel</button>` : "") +
    `<div class="card"><div class="filters">
      <div class="field" style="flex:1"><label>Search</label><input id="aq" placeholder="Player ID, name, phone, @telegram, city…"></div>
      ${all ? `<div class="field"><label>Manager</label><select id="am"><option value="">All</option>${managers.map((m) => `<option>${h(m)}</option>`).join("")}</select></div>` : ""}
      <div class="field"><label>Type</label><select id="ak"><option value="">All</option><option value="agent">Agents</option><option value="bt">BT agents</option></select></div>
      <div class="field"><label>Country</label><select id="ac"><option value="">All</option>${countries.map((c) => `<option>${h(c)}</option>`).join("")}</select></div>
      <div class="field"><label>Month</label><select id="amo"><option value="">All</option>${months.map((m) => `<option value="${m}">${h(fmtDate(m + "-01").slice(3))}</option>`).join("")}</select></div>
      <div class="field" style="align-self:flex-end"><button class="btn ghost sm" id="colBtn" type="button">Columns ▾</button></div>
    </div>
    <div id="colPanel" class="col-panel hidden"><div class="spread" style="margin-bottom:8px"><span class="muted" style="font-size:12.5px">Choose what to show on the page (remembered on this computer)</span><button class="btn plain sm" id="colReset" type="button">Default</button></div>
      <div class="col-grid">${avail.map(([k, l]) => `<label class="col-opt"><input type="checkbox" value="${h(k)}" ${cols.includes(k) ? "checked" : ""}> ${h(l)}</label>`).join("")}</div></div>
    <div id="asum" class="row" style="margin-bottom:12px"></div><div id="atbl"></div></div>`;

  const val = (id) => main.querySelector(id)?.value || "";
  const get = () => {
    const q = val("#aq").trim().toLowerCase().replace(/^@/, ""), m = val("#am"), c = val("#ac"), mo = val("#amo"), kd = val("#ak");
    return list.filter((x) => (!m || x.w === m) && (!c || x.a.country === c) && (!mo || x.d.startsWith(mo)) && (!kd || (x.a.kind || "agent") === kd) &&
      (!q || [x.a.player_id, x.a.full_name, x.a.phone, x.a.telegram, x.a.whatsapp, x.a.email, x.a.city, x.a.region, x.w, x.a.document_number, x.a.wallet, empName(x.a.lead_employee_id)].some((v) => String(v || "").toLowerCase().replace(/^@/, "").includes(q))));
  };
  const shownCols = () => avail.filter(([k]) => cols.includes(k));
  const draw = () => {
    const r = get();
    main.querySelector("#asum").innerHTML = `<span class="pill gold">${r.length} agent${r.length === 1 ? "" : "s"}</span>`;
    main.querySelector("#atbl").innerHTML = r.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Player ID</th>${shownCols().map(([, l]) => `<th>${h(l)}</th>`).join("")}</tr></thead><tbody>
      ${r.slice(0, 300).map((x) => `<tr class="click" data-pid="${h(x.a.player_id)}" style="cursor:pointer"><td style="white-space:nowrap">${h(fmtDate(x.d))}</td><td><b>${h(x.a.player_id)}</b></td>${shownCols().map(([k]) => `<td>${h(cell(x, k))}</td>`).join("")}</tr>`).join("")}
      </tbody></table></div>${r.length > 300 ? `<p class="muted" style="font-size:12.5px">Showing the first 300. Use the search or filters to find others.</p>` : ""}`
      : `<div class="empty">${list.length ? "Nothing matches" : "No agents yet. Use “+ Add onboarding” in the Daily report: the details land here when you save."}</div>`;
  };
  main.querySelectorAll(".filters input:not([type=checkbox]),.filters select").forEach((el) => el.addEventListener("input", draw));
  const pop = main.querySelector("#colPanel");
  main.querySelector("#colBtn").addEventListener("click", (e) => { pop.classList.toggle("hidden"); e.target.textContent = pop.classList.contains("hidden") ? "Columns ▾" : "Columns ▴"; });
  pop.addEventListener("change", () => { cols = [...pop.querySelectorAll("input:checked")].map((c) => c.value); localStorage.setItem(COLS_KEY, JSON.stringify(cols)); draw(); });
  pop.querySelector("#colReset").addEventListener("click", () => { cols = DEFAULT_COLS; localStorage.removeItem(COLS_KEY); pop.querySelectorAll("input").forEach((c) => (c.checked = cols.includes(c.value))); draw(); });
  main.querySelector("#atbl").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-pid]"); if (tr) open(list.find((x) => x.a.player_id === tr.dataset.pid)); });
  main.querySelector("#exp")?.addEventListener("click", () => exportExcel(`agents-${today()}.xlsx`, {
    Agents: get().map((x) => ({ Date: x.d, "Player ID": x.a.player_id, Type: x.a.kind === "bt" ? "BT agent" : "Agent", "Brought by": x.w, "Source (lead from)": empName(x.a.lead_employee_id), ...Object.fromEntries(BT_FIELDS.map(([k, l]) => [l, x.a[k] ?? ""])), ...Object.fromEntries(AGENT_FIELDS.map(([k, l]) => [l, x.a[k] ?? ""])), Other: x.a.extra && Object.keys(x.a.extra).length ? JSON.stringify(x.a.extra) : "" })),
  }));
  draw();

  function open(x) {
    if (!x) return;
    const a = x.a, edit = a.member_id === me.id || (a.employee_id && a.employee_id === me.employee_id) || can("edit_reports"), del = can("delete_records"), boss = can("edit_reports");
    const bt = a.kind === "bt", FIELDS = bt ? BT_CARD : AGENT_FIELDS;
    const extra = a.extra && Object.keys(a.extra).length ? `<h3 style="margin:16px 0 6px;font-size:13px" class="muted">Other lines in the form</h3>${Object.entries(a.extra).map(([k, v]) => `<div><span class="muted">${h(k)}:</span> ${h(v)}</div>`).join("")}` : "";
    const { el, close } = modal(`${bt ? "BT agent" : "Agent"} · ${a.player_id}`, `<p class="muted" style="margin-top:0">${h(fmtDate(x.d))} · brought by ${h(x.w)}</p>
      ${boss ? `<div class="field" style="margin-bottom:12px"><label>Brought by</label><select name="_owner"><option value="">– nobody (only people with “See agent details” see it) –</option>
        ${P.employees.slice().sort((p1, p2) => (p2.active - p1.active) || p1.name_en.localeCompare(p2.name_en)).map((e) => `<option value="${e.id}" ${e.id === a.employee_id ? "selected" : ""}>${h(e.name_en)}${e.active ? "" : " (left)"}</option>`).join("")}</select></div>` : ""}
      ${bt ? `<div class="field" style="margin-bottom:12px"><label>Source (lead from)</label><select name="_lead" ${edit ? "" : "disabled"}><option value="">–</option>${P.employees.filter((e) => e.active || e.id === a.lead_employee_id).map((e) => `<option value="${e.id}" ${e.id === a.lead_employee_id ? "selected" : ""}>${h(e.name_en)}</option>`).join("")}</select></div>` : ""}
      <div class="form-grid" style="grid-template-columns:1fr 1fr">
        ${FIELDS.map(([k, l]) => `<div class="field"><label>${l}</label>${k === "city_link" && a[k] && !edit ? `<a href="${h(a[k])}" target="_blank" rel="noopener">${h(a[k])}</a>` : `<input name="${k}" value="${h(a[k] ?? "")}" ${edit ? "" : "readonly"} ${k === "latitude" || k === "longitude" ? 'inputmode="decimal"' : ""}>`}</div>`).join("")}
      </div>${a.latitude != null && a.longitude != null ? `<p style="margin:10px 0 0"><a class="gold-link" href="https://www.google.com/maps?q=${+a.latitude},${+a.longitude}" target="_blank" rel="noopener">📍 Open the location on the map</a></p>` : ""}${extra}
      <div class="row" style="margin-top:16px;justify-content:flex-end"><span class="msg" id="amsg"></span>
        ${del ? `<button class="btn danger sm" id="adel">Delete details</button>` : ""}${edit ? `<button class="btn" id="asave">Save</button>` : ""}</div>`);
    el.querySelector("#asave")?.addEventListener("click", (e) => withBusy(e.target, async () => {
      const upd = {};
      if (boss) { const emp = +el.querySelector("[name=_owner]").value || null; upd.employee_id = emp; upd.member_id = (emp && P.memByEmp[emp]?.id) || null; }
      if (bt) upd.lead_employee_id = +el.querySelector("[name=_lead]").value || null;
      for (const [k] of FIELDS) { let v = el.querySelector(`[name=${k}]`).value.trim(); if (k === "latitude" || k === "longitude") v = v === "" ? null : +v.replace(",", "."); upd[k] = v === "" ? null : v; }
      if ([upd.latitude, upd.longitude].some((v) => v != null && !Number.isFinite(v))) { el.querySelector("#amsg").className = "msg error"; el.querySelector("#amsg").textContent = "Latitude / longitude must be numbers"; return; }
      const { error } = await db.from("agents").update(upd).eq("player_id", a.player_id);
      if (error) { el.querySelector("#amsg").className = "msg error"; el.querySelector("#amsg").textContent = errText(error); return; }
      Object.assign(a, upd); x.w = who(a); toast("Saved"); close(); draw();
    }));
    el.querySelector("#adel")?.addEventListener("click", async (e) => {
      if (e.target.dataset.sure !== "1") { e.target.dataset.sure = "1"; e.target.textContent = "Yes, delete the details"; return; }
      const { error } = await db.from("agents").delete().eq("player_id", a.player_id);
      if (error) { toast(errText(error)); return; }
      list.splice(list.indexOf(x), 1); toast(`Deleted the details of ${a.player_id} (the onboarding stays)`); close(); draw();
    });
  }
}
