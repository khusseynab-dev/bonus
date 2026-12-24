import { LEAD_ROWS, LEAD_FIELDS, sumLeads, leadTotal, pct, reportBody } from "../leads.js";
import { db, state, h, q, fetchAll, exportExcel, today, addDays, monthStart, fmtDate, fmtUsd, pageHead, loadPeople, loadOnboardings, onbView, memberName, seesAll, isAdmin, can, modal, targetOf, targetBar, regionMin } from "../core.js";

export async function render(main, params) {
  const L = state.lists, me = state.member;
  // one date range for the page: the leads report uses From–To, the group tables show the "To" day and its month
  let lt = params.get("lt") || params.get("date") || today(), lf = params.get("lf") || monthStart(lt);
  if (lf > lt) [lf, lt] = [lt, lf];
  const date = lt, ms = monthStart(date), team = params.get("g") || "";
  const [P, onbs, reports, period] = await Promise.all([
    loadPeople(), loadOnboardings({ from: ms }),
    q(db.from("daily_reports").select("*").eq("report_date", date)),
    fetchAll(() => db.from("daily_reports").select("id,member_id,report_date," + LEAD_FIELDS.join(",")).gte("report_date", lf).lte("report_date", lt).order("id")),
  ]);
  const myGroups = L.groups.filter((g) => g.lead_member_id === me.id || (g.co_lead_ids || []).includes(me.id)).map((g) => g.id);
  const allPeople = P.members.filter((x) => x.status === "active" && ["employee", "group_lead"].includes(x.role) && (seesAll() || myGroups.includes(x.group_id) || x.id === me.id));
  const people = team === "" ? allPeople : allPeople.filter((x) => String(x.group_id || 0) === team);
  const repBy = Object.fromEntries(reports.map((r) => [r.member_id, r]));
  const view = onbs.map((o) => ({ o, v: onbView(o, P) })).filter((x) => x.v.counts);
  const visibleGroups = seesAll() ? L.groups.map((g) => g.id) : myGroups;
  const groupIds = team === "" ? visibleGroups : visibleGroups.filter((id) => String(id) === team);
  const teamPick = visibleGroups.length > 1 || allPeople.some((x) => !x.group_id) ? `<label class="muted" style="font-size:12.5px">Team</label><select id="tg" style="width:auto"><option value="">All teams</option>${visibleGroups.map((id) => `<option value="${id}"${String(id) === team ? " selected" : ""}>${h(L.groupById[id]?.name || "")}</option>`).join("")}${allPeople.some((x) => !x.group_id) ? `<option value="0"${team === "0" ? " selected" : ""}>No group</option>` : ""}</select>` : "";

  const sec = (gid) => {
    const list = people.filter((x) => (gid === null ? !x.group_id || !groupIds.includes(x.group_id) : x.group_id === gid));
    if (!list.length) return "";
    const g = L.groupById[gid];
    const min = g?.region_id ? L.regionById[g.region_id]?.monthly_minimum : 0;   // region minimum (default target)
    return `<div class="card" style="margin-bottom:16px"><div class="spread"><h3 style="margin:0">${h(g?.name || "No group")}</h3><span class="muted" style="font-size:12.5px">${min ? "Monthly minimum " + min : ""}</span></div>
      <div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>Name</th><th>Report ${date === today() ? "today" : fmtDate(date)}</th><th style="min-width:230px">Onboardings (month) / target</th><th class="n">FD USD (month)</th><th class="n">On that day</th><th class="n" title="Leads received / contacted on that day">Leads</th><th></th></tr></thead><tbody>
      ${list.map((x) => {
        const mine = view.filter((y) => y.o.member_id === x.id || (x.employee_id && y.o.employee_id === x.employee_id));
        const r = repBy[x.id];
        return `<tr><td>${h(memberName(x, P))}</td><td>${r?.submitted_at ? `<span class="pill ok">✓ ${new Date(r.submitted_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span>` : `<span class="pill no">missing</span>`}</td>
          <td>${targetBar(mine.length, targetOf(x), date)}${x.monthly_target != null && x.monthly_target !== regionMin(x) ? `<div class="muted" style="font-size:11.5px">Personal target</div>` : ""}</td><td class="n">${fmtUsd(mine.reduce((s, y) => s + (+y.o.fd_usd || 0), 0))}</td>
          <td class="n">${mine.filter((y) => y.o.fd_date === date).length}</td>
          <td class="n">${r ? `${leadTotal(r, "received")} <span class="muted">/ ${leadTotal(r, "contacted")}</span>` : "–"}</td>
          <td>${r ? `<button class="btn plain sm" data-r="${r.id}">View report</button>` : ""}</td></tr>`;
      }).join("")}</tbody></table></div></div>`;
  };

  // Leads report for a period: one row per sales manager
  const perPerson = people.map((x) => { const rs = period.filter((r) => r.member_id === x.id); return { x, n: rs.length, s: sumLeads(rs) }; })
    .sort((a, b) => leadTotal(b.s, "received") - leadTotal(a.s, "received") || memberName(a.x, P).localeCompare(memberName(b.x, P)));
  const all = sumLeads(perPerson.map((p) => p.s));
  const cells = (s) => `${LEAD_ROWS.map(([r]) => `<td class="n">${s[r + "_received"]}</td><td class="n">${s[r + "_contacted"]}</td>`).join("")}
      <td class="n"><b>${leadTotal(s, "received")}</b></td><td class="n"><b>${leadTotal(s, "contacted")}</b></td><td class="n">${pct(leadTotal(s, "contacted"), leadTotal(s, "received"))}</td>
      <td class="n">${leadTotal(s, "support")}</td><td class="n">${leadTotal(s, "prepay")}</td>`;
  const leadsCard = `<div class="card" style="margin-bottom:16px"><div class="spread" style="flex-wrap:wrap;gap:10px"><h3 style="margin:0">Leads report</h3>
      <div class="row" style="gap:8px;flex-wrap:wrap"><label class="muted" style="font-size:12.5px">From</label><input type="date" id="lf" value="${lf}" max="${today()}" style="width:auto">
      <label class="muted" style="font-size:12.5px">To</label><input type="date" id="lt" value="${lt}" max="${today()}" style="width:auto">
      <button class="btn plain sm" id="lgo">Show</button><button class="btn ghost sm" id="lToday">Today</button><button class="btn ghost sm" id="lMonth">This month</button>${can("export") ? `<button class="btn plain sm" id="lexp">Export Excel</button>` : ""}</div></div>
    <div class="table-wrap" style="margin-top:10px"><table class="leads-rep"><thead>
      <tr><th rowspan="2">Sales manager</th>${LEAD_ROWS.map(([, l]) => `<th colspan="2" class="n grp">${l}</th>`).join("")}<th colspan="3" class="n grp">All leads</th><th rowspan="2" class="n">Support cases</th><th rowspan="2" class="n">Prepay step</th><th rowspan="2" class="n">Reports</th></tr>
      <tr>${LEAD_ROWS.map(() => `<th class="n">Received</th><th class="n">Contacted</th>`).join("")}<th class="n">Received</th><th class="n">Contacted</th><th class="n">Contacted %</th></tr></thead>
      <tbody>${perPerson.map(({ x, n, s }) => `<tr${n ? "" : ' class="dim"'}><td>${h(memberName(x, P))}</td>${cells(s)}<td class="n">${n}</td></tr>`).join("")}
      <tr class="leads-total"><td>Total</td>${cells(all)}<td class="n">${perPerson.reduce((a, p) => a + p.n, 0)}</td></tr></tbody></table></div>
    <div class="muted" style="font-size:12px;margin-top:6px">${fmtDate(lf)} – ${fmtDate(lt)} · from the daily reports. Reports before the lead counts were added show 0.</div></div>`;

  main.innerHTML = pageHead(team !== "" ? `Team · ${team === "0" ? "No group" : L.groupById[team]?.name || ""}` : seesAll() ? "Team · all groups" : "My team", `${people.length} ${people.length === 1 ? "person" : "people"} · reports and onboardings · the group tables show ${date === today() ? "today" : fmtDate(date)} (the “To” date)`,
    `<div class="row" style="gap:8px">${teamPick}</div>`) +
    leadsCard + groupIds.map(sec).join("") + (team === "" || team === "0" ? sec(null) : "") + (people.length ? "" : `<div class="card empty">No team members yet. An admin assigns people to groups on the Members page.</div>`);

  const go = (f = lf, t = lt, g = team) => (location.hash = `#/team?lf=${f}&lt=${t}${g !== "" ? "&g=" + g : ""}`);
  main.querySelector("#lgo").onclick = () => go(main.querySelector("#lf").value || lf, main.querySelector("#lt").value || lt);
  main.querySelector("#tg")?.addEventListener("change", (e) => go(lf, lt, e.target.value));
  if (main.querySelector("#lexp")) main.querySelector("#lexp").onclick = () => exportExcel(`hive-leads-${lf}-to-${lt}${team !== "" ? "-" + (L.groupById[team]?.name || "no-group").replace(/\W+/g, "-") : ""}.xlsx`, { Leads: perPerson.map(({ x, n, s }) => ({
    "Sales manager": memberName(x, P),
    ...Object.fromEntries(LEAD_ROWS.flatMap(([r, l]) => [[`${l} received`, s[r + "_received"]], [`${l} contacted`, s[r + "_contacted"]], [`${l} support`, s[r + "_support"]], [`${l} prepay`, s[r + "_prepay"]]])),
    "Total received": leadTotal(s, "received"), "Total contacted": leadTotal(s, "contacted"), "Support cases": leadTotal(s, "support"), "Prepay step": leadTotal(s, "prepay"), Reports: n,
  })) });
  main.querySelector("#lToday").onclick = () => go(today(), today());
  main.querySelector("#lMonth").onclick = () => go(monthStart(today()), today());
  main.querySelectorAll("[data-r]").forEach((b) => (b.onclick = () => {
    const r = reports.find((x) => x.id === +b.dataset.r), x = P.memById[r.member_id];
    const block = (t, v) => `<h3 style="margin:14px 0 6px;font-size:13px" class="muted">${t}</h3><div style="white-space:pre-wrap;line-height:1.55">${h(v || "–")}</div>`;
    const theirs = view.filter((y) => y.o.report_id === r.id);
    modal(`${memberName(x, P)} · ${fmtDate(r.report_date)}`, reportBody(r, x?.role) +
      `<h3 style="margin:14px 0 6px;font-size:13px" class="muted">Onboardings (${theirs.length})</h3>${theirs.map(({ o, v }) => `<div>${h(o.player_id)} · ${h(v.country)} · ${h(v.source)} · ${fmtUsd(o.fd_usd)}</div>`).join("") || "–"}` +
      (can("edit_reports") ? `<div class="row" style="margin-top:16px"><a class="btn sm" href="#/report?member=${r.member_id}&date=${r.report_date}" onclick="document.querySelector('.modal-bg').remove()">Edit</a></div>` : ""));
  }));
}
