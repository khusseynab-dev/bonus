import { db, state, h, q, today, addDays, monthStart, fmtDate, fmtUsd, pageHead, loadPeople, loadOnboardings, onbView, memberName, seesAll, isAdmin, modal } from "../core.js";

export async function render(main, params) {
  const L = state.lists, me = state.member;
  const date = params.get("date") || today();
  const ms = monthStart(date);
  const [P, onbs, reports] = await Promise.all([
    loadPeople(), loadOnboardings({ from: ms }),
    q(db.from("daily_reports").select("*").eq("report_date", date)),
  ]);
  const myGroups = L.groups.filter((g) => g.lead_member_id === me.id).map((g) => g.id);
  const people = P.members.filter((x) => x.status === "active" && ["employee", "group_lead"].includes(x.role) && (seesAll() || myGroups.includes(x.group_id) || x.id === me.id));
  const repBy = Object.fromEntries(reports.map((r) => [r.member_id, r]));
  const view = onbs.map((o) => ({ o, v: onbView(o, P) })).filter((x) => x.v.counts);
  const groupIds = seesAll() ? L.groups.map((g) => g.id) : myGroups;

  const sec = (gid) => {
    const list = people.filter((x) => (gid === null ? !x.group_id || !groupIds.includes(x.group_id) : x.group_id === gid));
    if (!list.length) return "";
    const g = L.groupById[gid];
    const min = g?.region_id ? L.regionById[g.region_id]?.monthly_minimum : 0;
    return `<div class="card" style="margin-bottom:16px"><div class="spread"><h3 style="margin:0">${h(g?.name || "No group")}</h3><span class="muted" style="font-size:12.5px">${min ? "Monthly minimum " + min : ""}</span></div>
      <div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>Name</th><th>Report ${date === today() ? "today" : fmtDate(date)}</th><th class="n">Onboardings (month)</th><th class="n">FD USD (month)</th><th class="n">On that day</th><th></th></tr></thead><tbody>
      ${list.map((x) => {
        const mine = view.filter((y) => y.o.member_id === x.id || (x.employee_id && y.o.employee_id === x.employee_id));
        const r = repBy[x.id];
        return `<tr><td>${h(memberName(x, P))}</td><td>${r?.submitted_at ? `<span class="pill ok">✓ ${new Date(r.submitted_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span>` : `<span class="pill no">missing</span>`}</td>
          <td class="n"><b>${mine.length}</b>${min ? ` <span class="muted">/ ${min}</span>` : ""}</td><td class="n">${fmtUsd(mine.reduce((s, y) => s + (+y.o.fd_usd || 0), 0))}</td>
          <td class="n">${mine.filter((y) => y.o.fd_date === date).length}</td>
          <td>${r ? `<button class="btn plain sm" data-r="${r.id}">View report</button>` : ""}</td></tr>`;
      }).join("")}</tbody></table></div></div>`;
  };

  main.innerHTML = pageHead(seesAll() ? "Team · all groups" : "My team", `${people.length} people · reports and onboardings`,
    `<input type="date" id="td" value="${date}" max="${today()}" style="width:auto"><button class="btn plain sm" id="prev">◀</button><button class="btn plain sm" id="next">▶</button>`) +
    groupIds.map(sec).join("") + sec(null) + (people.length ? "" : `<div class="card empty">No team members yet. An admin assigns people to groups on the Members page.</div>`);

  const go = (d) => (location.hash = `#/team?date=${d}`);
  main.querySelector("#td").onchange = (e) => go(e.target.value);
  main.querySelector("#prev").onclick = () => go(addDays(date, -1));
  main.querySelector("#next").onclick = () => date < today() && go(addDays(date, 1));
  main.querySelectorAll("[data-r]").forEach((b) => (b.onclick = () => {
    const r = reports.find((x) => x.id === +b.dataset.r), x = P.memById[r.member_id];
    const block = (t, v) => `<h3 style="margin:14px 0 6px;font-size:13px" class="muted">${t}</h3><div style="white-space:pre-wrap;line-height:1.55">${h(v || "–")}</div>`;
    const theirs = view.filter((y) => y.o.report_id === r.id);
    modal(`${memberName(x, P)} · ${fmtDate(r.report_date)}`, block("What they did", r.did_today) + block("Problems faced", r.problems_faced) + block("Problems solved", r.problems_solved) +
      `<h3 style="margin:14px 0 6px;font-size:13px" class="muted">Onboardings (${theirs.length})</h3>${theirs.map(({ o, v }) => `<div>${h(o.player_id)} · ${h(v.country)} · ${h(v.source)} · ${fmtUsd(o.fd_usd)}</div>`).join("") || "–"}` +
      (isAdmin() ? `<div class="row" style="margin-top:16px"><a class="btn sm" href="#/report?member=${r.member_id}&date=${r.report_date}" onclick="document.querySelector('.modal-bg').remove()">Edit (admin)</a></div>` : ""));
  }));
}
