import { state, h, today, addDays, fmtDate, fmtUsd, isUnverified, pageHead, loadPeople, loadOnboardings, onbView, exportExcel, options } from "../core.js";

export function onbTable(rows, P, { who = true, limit = 500 } = {}) {
  if (!rows.length) return `<div class="empty">No onboardings found</div>`;
  const shown = rows.slice(0, limit);
  return `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Player ID</th>${who ? "<th>Brought by</th>" : ""}<th>Country</th><th>Project</th><th>Source</th><th>Method</th><th>Amount</th><th class="n">FD USD</th><th>Contact</th></tr></thead><tbody>
    ${shown.map(({ o, v }) => `<tr><td style="white-space:nowrap">${h(fmtDate(o.fd_date))}</td><td><b>${h(o.player_id)}</b>${o.is_historical ? (isUnverified(o.fd_date) ? ` <span class="pill mute" title="From the hand-copied Информация file">historical – not verified</span>` : ` <span class="pill mute" title="Imported from the lead logs / Agents Statues">sheet</span>`) : ""}</td>
      ${who ? `<td>${h(v.who)}</td>` : ""}<td>${h(v.country)}</td><td>${h(v.project)}</td><td>${h(v.source)}</td><td>${h(v.method)}</td><td>${h(o.amount || "")}</td><td class="n">${fmtUsd(o.fd_usd)}</td><td>${h(o.contact || "")}</td></tr>`).join("")}
  </tbody></table></div>${rows.length > limit ? `<p class="muted" style="font-size:12.5px">Showing ${limit} of ${rows.length}. Use Export for all.</p>` : ""}`;
}

export const onbExportRows = (rows) => rows.map(({ o, v }) => ({ Date: o.fd_date, "Player ID": o.player_id, "Brought by": v.who, Group: v.group, Country: v.country, Region: v.region, Project: v.project, Source: v.source, "FD method": v.method, Amount: o.amount || "", "FD USD": o.fd_usd == null ? "" : +o.fd_usd, Contact: o.contact || "", Origin: o.is_historical ? (isUnverified(o.fd_date) ? "historical – not verified" : "imported from sheets") : "entered in the Hive" }));

export async function render(main) {
  const m = state.member, L = state.lists;
  const [P, all] = await Promise.all([loadPeople(), loadOnboardings()]);
  const mine = all.filter((o) => o.member_id === m.id || (m.employee_id && o.employee_id === m.employee_id)).map((o) => ({ o, v: onbView(o, P) }));

  main.innerHTML = pageHead("My Onboarding", "Every first deposit you brought, including old data from the sheet", `<button class="btn ghost sm" id="exp">Export to Excel</button>`) +
    `<div class="card"><div class="filters">
      <div class="field"><label>From</label><input type="date" id="f1" value="${addDays(today(), -90)}"></div>
      <div class="field"><label>To</label><input type="date" id="f2" value="${today()}"></div>
      <div class="field"><label>Country</label><select id="fc">${options(L.countries, "", { empty: "All" , activeOnly: false })}</select></div>
      <div class="field"><label>Source</label><select id="fs">${options(L.sources, "", { empty: "All", activeOnly: false })}</select></div>
      <div class="field" style="flex:1"><label>Player ID / contact</label><input id="ft" placeholder="Search…"></div>
    </div><div id="sum" class="row" style="margin-bottom:12px"></div><div id="tbl"></div></div>`;

  const get = () => {
    const f1 = main.querySelector("#f1").value, f2 = main.querySelector("#f2").value, fc = main.querySelector("#fc").value, fs = main.querySelector("#fs").value, ft = main.querySelector("#ft").value.trim().toLowerCase();
    return mine.filter(({ o }) => (!f1 || o.fd_date >= f1) && (!f2 || o.fd_date <= f2) && (!fc || String(o.country_id) === fc) && (!fs || String(o.source_id) === fs) &&
      (!ft || o.player_id.includes(ft) || (o.contact || "").toLowerCase().includes(ft)));
  };
  const draw = () => {
    const rows = get();
    main.querySelector("#sum").innerHTML = `<span class="pill gold">${rows.filter((x) => x.v.counts).length} onboardings</span><span class="pill mute">${fmtUsd(rows.reduce((s, x) => s + (+x.o.fd_usd || 0), 0))} FD USD</span>`;
    main.querySelector("#tbl").innerHTML = onbTable(rows, P, { who: false });
  };
  main.querySelectorAll(".filters input,.filters select").forEach((el) => el.addEventListener("input", draw));
  main.querySelector("#exp").onclick = () => exportExcel(`my-onboardings-${today()}.xlsx`, { Onboardings: onbExportRows(get()) });
  draw();
}
