import { state, h, today, fmtNum, fmtUsd, pageHead, loadPeople, loadOnboardings, onbView, memberName, groupCount, barChart, stackedChart, hbars, exportExcel, monthKey, monthLabel, VERIFIED_FROM, inSalesTeam, seesAll, isGroupLead, options, can } from "../core.js";
import { onbTable, onbExportRows } from "./onboarding.js";

export async function render(main, params) {
  const L = state.lists;
  const [P, all] = await Promise.all([loadPeople(), loadOnboardings()]);
  const rows = all.map((o) => { const v = onbView(o, P); return { o, v, sales: inSalesTeam(o, v) }; });
  const hasScope = !!L.scopeNames && seesAll();
  const scope = seesAll() ? "All of Sales" : isGroupLead() ? "Your team" : "Your own numbers";
  const managers = [...new Set(rows.map((r) => r.v.who))].sort();
  const groups = [...new Set(rows.map((r) => r.v.group))].filter((g) => g !== "–").sort();
  const y = today().slice(0, 4);
  const defFrom = params.get("from") || (rows.length ? `${+y - 1}${today().slice(4, 8)}01` : "");

  main.innerHTML = pageHead("Dashboard", `${scope} · live from daily reports and old data`, can("export") ? `<button class="btn ghost sm" id="exp">Export to Excel</button>` : "") +
    `${hasScope ? `<div class="tabs" id="scope" style="margin-bottom:12px"><button data-s="sales" class="on">Sales team only</button><button data-s="all">Whole department</button></div>` : ""}
    <div class="card" style="margin-bottom:16px"><div class="filters" style="margin:0">
      <div class="field"><label>From</label><input type="date" id="f1" value="${defFrom}"></div>
      <div class="field"><label>To</label><input type="date" id="f2" value="${today()}"></div>
      <div class="field"><label>&nbsp;</label><div class="row" style="gap:6px"><button class="btn ghost sm" id="dToday">Today</button><button class="btn ghost sm" id="dMonth">This month</button></div></div>
      ${groups.length > 1 ? `<div class="field"><label>Group</label><select id="fg"><option value="">All</option>${groups.map((g) => `<option>${h(g)}</option>`).join("")}</select></div>` : ""}
      ${managers.length > 1 ? `<div class="field"><label>Manager</label><select id="fm"><option value="">All</option>${managers.map((g) => `<option>${h(g)}</option>`).join("")}</select></div>` : ""}
      <div class="field"><label>Region</label><select id="fr"><option value="">All</option>${L.regions.map((r) => `<option>${h(r.name)}</option>`).join("")}</select></div>
      <div class="field"><label>Country</label><select id="fc"><option value="">All</option>${[...new Set(rows.map((r) => r.v.country))].sort().map((c) => `<option>${h(c)}</option>`).join("")}</select></div>
      <div class="field"><label>Source</label><select id="fs"><option value="">All</option>${[...new Set(rows.map((r) => r.v.source))].sort().map((c) => `<option>${h(c)}</option>`).join("")}</select></div>
      <div class="field"><label>Project</label><select id="fp">${options(L.projects, "", { empty: "All", activeOnly: false })}</select></div>
      <button class="btn plain sm" id="reset">Reset</button>
    </div></div><div id="out"></div>`;

  const val = (id) => main.querySelector(id)?.value || "";
  let scopeAll = !hasScope;
  const filtered = () => rows.filter(({ o, v, sales }) => v.counts && (scopeAll || sales) &&
    (!val("#f1") || o.fd_date >= val("#f1")) && (!val("#f2") || o.fd_date <= val("#f2")) &&
    (!val("#fg") || v.group === val("#fg")) && (!val("#fm") || v.who === val("#fm")) && (!val("#fr") || v.region === val("#fr")) &&
    (!val("#fc") || v.country === val("#fc")) && (!val("#fs") || v.source === val("#fs")) && (!val("#fp") || String(o.project_id) === val("#fp")));

  const draw = () => {
    const f = filtered();
    const usd = f.reduce((s, r) => s + (+r.o.fd_usd || 0), 0);
    const months = [...new Set(f.map((r) => monthKey(r.o.fd_date)))].sort();
    const regionNames = L.regions.map((r) => r.name);
    const byMonthRegion = regionNames.map((rn) => ({ name: rn, values: months.map((m) => f.filter((r) => r.v.region === rn && monthKey(r.o.fd_date) === m).length) }));
    const sources = groupCount(f, (r) => r.v.source);
    const srcTop = sources.slice(0, 5).map((s) => s.label);
    const byMonthSource = [...srcTop, "Other"].map((sn) => ({ name: sn, values: months.map((m) => f.filter((r) => monthKey(r.o.fd_date) === m && (sn === "Other" ? !srcTop.includes(r.v.source) : r.v.source === sn)).length) })).filter((s) => s.values.some(Boolean));
    const ranking = groupCount(f, (r) => r.v.who);
    const rankUsd = Object.fromEntries(groupCount(f, (r) => r.v.who, (r) => +r.o.fd_usd || 0).map((x) => [x.label, x.value]));
    const thisMonth = monthKey(today());
    const cur = f.filter((r) => monthKey(r.o.fd_date) === thisMonth).length;
    const prevKey = months.filter((m) => m < thisMonth).pop();
    const prev = prevKey ? f.filter((r) => monthKey(r.o.fd_date) === prevKey).length : 0;

    main.querySelector("#out").innerHTML = `
      <div class="grid g4" style="margin-bottom:16px">
        <div class="card gold kpi"><div class="lbl">Onboardings</div><div class="val">${fmtNum(f.length)}</div><div class="sub">in the selected period</div></div>
        <div class="card kpi"><div class="lbl">FD in USD</div><div class="val">${fmtUsd(usd)}</div><div class="sub">avg ${fmtUsd(f.length ? usd / f.length : 0)} per player</div></div>
        <div class="card kpi"><div class="lbl">This month</div><div class="val">${cur}</div><div class="sub">${prevKey ? `${monthLabel(prevKey)}: ${prev}` : ""}</div></div>
        <div class="card kpi"><div class="lbl">Sales managers</div><div class="val">${ranking.length}</div><div class="sub">${f.length && ranking.length ? "avg " + fmtNum(f.length / ranking.length, 1) + " each" : ""}</div></div>
      </div>
      <div class="card" style="margin-bottom:16px"><h3>Onboardings by month and region</h3>${stackedChart(months.map(monthLabel), byMonthRegion, { faded: (i) => months[i] < VERIFIED_FROM.slice(0, 7) })}</div>
      <div class="grid g2" style="margin-bottom:16px">
        <div class="card"><h3>By month and source</h3>${stackedChart(months.map(monthLabel), byMonthSource, { height: 200, faded: (i) => months[i] < VERIFIED_FROM.slice(0, 7) })}</div>
        <div class="card"><h3>By region</h3>${hbars(groupCount(f, (r) => r.v.region))}<h3 style="margin-top:18px">By project</h3>${hbars(groupCount(f, (r) => r.v.project))}</div>
      </div>
      <div class="grid g3" style="margin-bottom:16px">
        <div class="card"><h3>By country</h3>${hbars(groupCount(f, (r) => r.v.country), { limit: 14 })}</div>
        <div class="card"><h3>By source</h3>${hbars(sources)}</div>
        <div class="card"><h3>By team / group</h3>${hbars(groupCount(f, (r) => r.v.group))}</div>
      </div>
      <div class="grid g2" style="margin-bottom:16px">
        <div class="card"><h3>Ranking by sales manager</h3><div class="table-wrap" style="max-height:420px"><table><thead><tr><th>#</th><th>Manager</th><th class="n">Onboardings</th><th class="n">FD USD</th></tr></thead><tbody>
          ${ranking.map((r, i) => `<tr><td class="muted">${i + 1}</td><td>${i < 3 ? "<span class='gold-t'>★</span> " : ""}${h(r.label)}</td><td class="n"><b>${r.value}</b></td><td class="n">${fmtUsd(rankUsd[r.label])}</td></tr>`).join("") || `<tr><td colspan="4" class="empty">No data</td></tr>`}
        </tbody></table></div></div>
        <div class="card"><h3>By FD method</h3>${hbars(groupCount(f, (r) => r.v.method), { limit: 12 })}</div>
      </div>
      <div class="card"><h3>Records (${f.length})</h3>${onbTable(f, P)}</div>`;
  };
  main.querySelectorAll(".filters input,.filters select").forEach((el) => el.addEventListener("change", draw));
  main.querySelectorAll("#scope [data-s]").forEach((b) => (b.onclick = () => {
    scopeAll = b.dataset.s === "all";
    main.querySelectorAll("#scope [data-s]").forEach((x) => x.classList.toggle("on", x === b)); draw();
  }));
  const setD = (id, v) => { const i = main.querySelector(id); i.value = v; i.dispatchEvent(new Event("input")); };   // also updates the dd/mm/yyyy box
  const setRange = (a) => { setD("#f1", a); setD("#f2", today()); draw(); };
  main.querySelector("#dToday").onclick = () => setRange(today());
  main.querySelector("#dMonth").onclick = () => setRange(today().slice(0, 8) + "01");
  main.querySelector("#reset").onclick = () => { main.querySelectorAll(".filters select").forEach((s) => (s.value = "")); main.querySelector("#f1").value = defFrom; main.querySelector("#f2").value = today(); draw(); };
  if (main.querySelector("#exp")) main.querySelector("#exp").onclick = () => {
    const f = filtered();
    exportExcel(`hive-dashboard-${today()}.xlsx`, {
      Onboardings: onbExportRows(f),
      "By manager": groupCount(f, (r) => r.v.who).map((x) => ({ Manager: x.label, Onboardings: x.value })),
      "By month": groupCount(f, (r) => monthKey(r.o.fd_date)).sort((a, b) => a.label.localeCompare(b.label)).map((x) => ({ Month: x.label, Onboardings: x.value })),
      "By country": groupCount(f, (r) => r.v.country).map((x) => ({ Country: x.label, Onboardings: x.value })),
      "By source": groupCount(f, (r) => r.v.source).map((x) => ({ Source: x.label, Onboardings: x.value })),
    });
  };
  draw();
}
