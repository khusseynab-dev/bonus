import { titleOf, can, loadPresence, isOnline, seenLabel, loadTargets, targetOf, targetBar, paceOf } from "../core.js";
import { db, state, h, q, today, addDays, monthStart, fmtNum, fmtDate, fmtUsd, pageHead, barChart, loadPeople, loadOnboardings, onbView, memberName, seesAll, isGroupLead, fillsReports, ROLE_LABEL } from "../core.js";

export async function render(main) {
  const m = state.member, L = state.lists;
  const t = today(), ms = monthStart(t), from7 = addDays(t, -6);
  const name = (m.employee?.name_en || m.full_name || "").split(" ")[0] || "there";
  const [P, onbs, reports] = await Promise.all([
    loadPeople(),
    loadOnboardings({ from: ms < from7 ? ms : from7 }),
    q(db.from("daily_reports").select("member_id,report_date,submitted_at").gte("report_date", from7)),
  ]);
  const view = onbs.map((o) => ({ o, v: onbView(o, P) })).filter((x) => x.v.counts);
  const mine = (x) => x.o.member_id === m.id || (m.employee_id && x.o.employee_id === m.employee_id);
  const reported = new Set(reports.filter((r) => r.submitted_at).map((r) => r.member_id + "|" + r.report_date));

  const d0 = new Date(), ny = (d0.getMonth() === 11 && d0.getDate() >= 26) || (d0.getMonth() === 0 && d0.getDate() <= 7);
  const hello = document.body.classList.contains("xmas") ? (ny ? "🎆 Happy New Year" : "🎄 Merry Christmas") : "Hello";   // seasonal (xmas.js)
  let html = pageHead(`${hello}, ${name}`, `${h(titleOf(m))}${m.group ? " · " + h(m.group.name) : ""} · ${new Date().toLocaleDateString("en-GB", { weekday: "long" })} ${fmtDate(t)}`,
    fillsReports() ? `<a class="btn" href="#/report">Fill today's report</a>` : `<a class="btn" href="#/dashboard">Open dashboard</a>`);

  // ---------- who has Hive open (switch: see_online) ----------
  if (can("see_online")) {
    const seen = await loadPresence();
    if (seen) {
      const act = P.members.filter((x) => x.status === "active" && x.id !== m.id);
      const tday = new Date().toDateString();
      const on = act.filter((x) => isOnline(seen[x.id]));
      const todayOnly = act.filter((x) => !isOnline(seen[x.id]) && seen[x.id] && new Date(seen[x.id]).toDateString() === tday);
      const not = act.filter((x) => !seen[x.id] || new Date(seen[x.id]).toDateString() !== tday);
      const chip = (x) => `<span class="pill mute" title="${h(seenLabel(seen[x.id]))}">${h(memberName(x, P))}</span>`;
      html += `<div class="card" style="margin-bottom:16px"><div class="spread"><h3 style="margin:0">Who has Hive open</h3>${can("manage_members") || can("grant") ? `<a class="gold-link" href="#/members?tab=active">Last seen of everyone →</a>` : ""}</div>
        <div class="online-rows">
          <div><b class="on-dot">● Online now (${on.length})</b> ${on.map(chip).join(" ") || '<span class="muted">Nobody</span>'}</div>
          <div><b class="muted">Opened today (${todayOnly.length})</b> ${todayOnly.map(chip).join(" ") || '<span class="muted">–</span>'}</div>
          <div><b class="muted">Not today (${not.length})</b> ${not.map(chip).join(" ") || '<span class="muted">–</span>'}</div>
        </div></div>`;
    }
  }

  // ---------- personal block ----------
  if (fillsReports() && !seesAll() || m.role === "admin") {
    const myMonth = view.filter((x) => mine(x) && x.o.fd_date >= ms);
    const region = m.group?.region_id ? L.regionById[m.group.region_id] : null;
    const min = targetOf(m), personal = m.monthly_target != null && m.monthly_target !== (region?.monthly_minimum || 0);
    const done = reported.has(m.id + "|" + t);
    const days = [...Array(7)].map((_, i) => addDays(from7, i));
    const series = days.map((d) => ({ label: new Date(d + "T00:00:00").toLocaleDateString("en-GB", { weekday: "short" }), value: view.filter((x) => mine(x) && x.o.fd_date === d).length }));
    const fdUsd = myMonth.reduce((s, x) => s + (+x.o.fd_usd || 0), 0);
    html += `<div class="grid g4" style="margin-bottom:16px">
      <div class="card gold kpi"><div class="lbl">Today's report</div>
        <div class="val" style="font-size:22px;margin-top:12px">${done ? `<span class="pill ok">✓ Submitted</span>` : `<span class="pill no">Not submitted</span>`}</div>
        <div class="sub">${done ? "You can still edit it until midnight (Moscow)." : `<a class="gold-t" href="#/report">Fill it now →</a>`}</div></div>
      <div class="card kpi"><div class="lbl">My onboardings · this month</div><div class="val">${myMonth.length}${min ? ` <small>/ ${min}</small>` : ""}</div>
        ${min ? `<div class="bar"><i style="width:${Math.min(100, (100 * myMonth.length) / min)}%"></i></div><div class="sub">${personal ? "Your target" : h(region?.name || "") + " minimum"}: ${min}${myMonth.length >= min ? " · reached ✓" : ` · ${min - myMonth.length} to go${(() => { const pc = paceOf(myMonth.length, min, t); return pc?.daysLeft ? ` · about ${Math.ceil(pc.left / pc.daysLeft * 10) / 10} a day` : ""; })()}`}</div>` : `<div class="sub">${region ? "No minimum for " + h(region.name) : "No region set (ask an admin to set your group)"}</div>`}</div>
      <div class="card kpi"><div class="lbl">FD in USD · this month</div><div class="val">${fmtUsd(fdUsd)}</div><div class="sub">Sum of first deposits you entered</div></div>
      <div class="card kpi"><div class="lbl">Reports · last 7 days</div><div class="val">${days.filter((d) => reported.has(m.id + "|" + d)).length}<small> / 7</small></div>
        <div class="sub">${days.map((d) => `<span title="${d}" style="color:${reported.has(m.id + "|" + d) ? "var(--ok)" : "#444"}">●</span>`).join(" ")}</div></div>
    </div>
    <div class="card" style="margin-bottom:16px"><h3>My onboardings · last 7 days</h3>${barChart(series, { height: 170 })}</div>`;
  }

  // ---------- group lead: my team ----------
  if (isGroupLead() || (seesAll())) {
    const myGroups = L.groups.filter((g) => g.lead_member_id === m.id || (g.co_lead_ids || []).includes(m.id)).map((g) => g.id);
    const teamMembers = P.members.filter((x) => x.status === "active" && ["employee", "group_lead"].includes(x.role) && (seesAll() ? true : myGroups.includes(x.group_id) || x.id === m.id));
    const missing = teamMembers.filter((x) => !reported.has(x.id + "|" + t));
    const rows = teamMembers.map((x) => {
      const cnt = view.filter((y) => y.o.fd_date >= ms && (y.o.member_id === x.id || (x.employee_id && y.o.employee_id === x.employee_id))).length;
      const g = L.groupById[x.group_id]; const min = targetOf(x);
      return { x, cnt, min, g, done: reported.has(x.id + "|" + t) };
    }).sort((a, b) => b.cnt - a.cnt);

    if (seesAll()) {
      // department cards per group
      const cards = L.groups.filter((g) => g.active).map((g) => {
        const r = rows.filter((y) => y.x.group_id === g.id);
        const cnt = view.filter((y) => y.o.fd_date >= ms && y.v.mem?.group_id === g.id).length;
        const leads = [g.lead_member_id, ...(g.co_lead_ids || [])].map((id) => P.memById[id]).filter(Boolean);
        return `<div class="card kpi"><div class="lbl">${h(g.name)}</div><div class="val">${cnt}</div>
          <div class="sub">onboardings this month · ${r.length} people</div>
          <div class="sub">Lead: ${leads.length ? leads.map((x) => h(memberName(x, P))).join(", ") : "–"} · Reports today: <b class="${r.every((y) => y.done) ? "gold-t" : ""}">${r.filter((y) => y.done).length}/${r.length}</b></div></div>`;
      }).join("");
      const totalMonth = view.filter((y) => y.o.fd_date >= ms).length;
      const goal = (await loadTargets())[ms.slice(0, 7)] || 0;   // Settings → Monthly target
      const usd = view.filter((y) => y.o.fd_date >= ms).reduce((s, y) => s + (+y.o.fd_usd || 0), 0);
      html += `<div class="grid g4" style="margin-bottom:16px">
        <div class="card gold kpi"><div class="lbl">All Sales · this month</div><div class="val">${totalMonth}${goal ? `<small> / ${goal}</small>` : ""}</div>
          ${goal ? `<div class="bar"><i style="width:${Math.min(100, (100 * totalMonth) / goal)}%"></i></div><div class="sub">${totalMonth >= goal ? "Monthly target reached ✓" : `${Math.round((100 * totalMonth) / goal)}% of the target · ${goal - totalMonth} to go`}</div>` : `<div class="sub">onboardings (first deposits)${can("settings") ? ` · <a class="gold-t" href="#/settings">set a target</a>` : ""}</div>`}</div>
        <div class="card kpi"><div class="lbl">FD in USD · this month</div><div class="val">${fmtUsd(usd)}</div></div>
        <div class="card kpi"><div class="lbl">Reports today</div><div class="val">${teamMembers.length - missing.length}<small> / ${teamMembers.length}</small></div><div class="bar"><i style="width:${teamMembers.length ? (100 * (teamMembers.length - missing.length)) / teamMembers.length : 0}%"></i></div></div>
        <div class="card kpi"><div class="lbl">Today</div><div class="val">${view.filter((y) => y.o.fd_date === t).length}</div><div class="sub">onboardings entered today</div></div>
      </div><div class="spread" style="margin:6px 0 12px"><h3 style="margin:0">Groups</h3><a class="btn ghost sm" href="#/dashboard">Full dashboard →</a></div>
      <div class="grid g3" style="margin-bottom:16px">${cards || `<div class="empty">No groups yet</div>`}</div>`;
    }

    html += `<div class="grid g2">
      <div class="card"><h3>${seesAll() ? "Sales managers" : "My team"} · this month</h3>
        ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Group</th><th>Onboardings / target</th><th>Today</th></tr></thead><tbody>
        ${rows.map((r) => `<tr><td>${h(memberName(r.x, P))}</td><td class="muted">${h(r.g?.name || "–")}</td><td>${targetBar(r.cnt, r.min, t)}</td>
          <td>${r.done ? `<span class="pill ok">✓</span>` : `<span class="pill no">missing</span>`}</td></tr>`).join("")}</tbody></table></div>`
        : `<div class="empty">No active team members yet. An admin sets groups on the Members page.</div>`}</div>
      <div class="card"><h3>Haven't submitted today (${missing.length})</h3>
        ${missing.length ? `<div class="team-list">${missing.map((x) => `<div class="spread"><span>${h(memberName(x, P))}</span><span class="muted" style="font-size:12px">${h(L.groupById[x.group_id]?.name || "")}</span></div>`).join("")}</div>` : `<div class="empty">Everyone has submitted 🎉</div>`}</div>
    </div>`;
  }
  main.innerHTML = html;
}
