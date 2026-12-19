import { dropOnbCache, db, state, h, toast, errText, isAdmin, can, today, addDays, fmtDate, fmtUsd, isUnverified, pageHead, loadPeople, loadOnboardings, onbView, exportExcel, options } from "../core.js";

// Records table with its own search box and pages, so every record can be reached (not only the first page).
const TABLES = new Map(); let tableSeq = 0;
export function onbTable(rows, P, { who = true, limit = 50 } = {}) {
  if (!rows.length) return `<div class="empty">No onboardings found</div>`;
  const id = "t" + ++tableSeq;
  TABLES.set(id, { rows, P, who, size: limit, q: "", page: 0 });
  if (TABLES.size > 30) TABLES.delete(TABLES.keys().next().value);
  return `<div class="onb-tbl" data-tid="${id}">
    <div class="row" style="margin-bottom:10px"><input class="onb-q" placeholder="Search in these records: Player ID, @telegram, name, country…" style="max-width:420px"></div>
    <div class="onb-body">${onbBody(id)}</div></div>`;
}
function onbBody(id) {
  const t = TABLES.get(id); if (!t) return "";
  const q = t.q.trim().toLowerCase().replace(/^@/, "");
  const list = q ? t.rows.filter(({ o, v }) => [o.player_id, o.contact, v.who, v.country, v.source, v.method, o.amount].some((x) => String(x || "").toLowerCase().replace(/^@/, "").includes(q))) : t.rows;
  if (!list.length) return `<div class="empty">Nothing matches “${h(t.q)}”</div>`;
  const pages = Math.ceil(list.length / t.size); t.page = Math.min(t.page, pages - 1);
  const from = t.page * t.size, shown = list.slice(from, from + t.size), who = t.who, del = can("delete_records");
  const pager = pages > 1 ? `<div class="spread" style="margin-top:10px"><span class="muted" style="font-size:12.5px">Showing ${from + 1}–${from + shown.length} of ${list.length}</span>
    <div class="row"><button class="btn plain sm" data-pg="0" ${t.page ? "" : "disabled"}>« First</button><button class="btn plain sm" data-pg="${t.page - 1}" ${t.page ? "" : "disabled"}>‹ Previous</button>
    <span class="muted" style="font-size:13px;align-self:center">Page ${t.page + 1} of ${pages}</span>
    <button class="btn plain sm" data-pg="${t.page + 1}" ${t.page < pages - 1 ? "" : "disabled"}>Next ›</button><button class="btn plain sm" data-pg="${pages - 1}" ${t.page < pages - 1 ? "" : "disabled"}>Last »</button></div></div>` : "";
  return `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Player ID</th>${who ? "<th>Brought by</th>" : ""}<th>Country</th><th>Project</th><th>Source</th><th>Method</th><th>Amount</th><th class="n">FD USD</th><th>Contact</th>${del ? "<th></th>" : ""}</tr></thead><tbody>
    ${shown.map(({ o, v }) => `<tr><td style="white-space:nowrap">${h(fmtDate(o.fd_date))}</td><td><b>${h(o.player_id)}</b>${o.is_historical ? (isUnverified(o.fd_date) ? ` <span class="pill mute" title="From the hand-copied Информация file">historical – not verified</span>` : ` <span class="pill mute" title="Imported from the lead logs / Agents Statues">sheet</span>`) : ""}</td>
      ${who ? `<td>${h(v.who)}</td>` : ""}<td>${h(v.country)}</td><td>${h(v.project)}</td><td>${h(v.source)}</td><td>${h(v.method)}</td><td>${h(o.amount || "")}</td><td class="n">${fmtUsd(o.fd_usd)}</td><td>${h(o.contact || "")}</td>${del ? `<td><button class="btn danger sm" data-delonb="${o.id}" title="Delete this record">✕</button></td>` : ""}</tr>`).join("")}
  </tbody></table></div>${pager}`;
}
const redraw = (el) => { const box = el.closest(".onb-tbl"); box.querySelector(".onb-body").innerHTML = onbBody(box.dataset.tid); };
document.addEventListener("input", (e) => {
  if (!e.target.matches?.(".onb-q")) return;
  const t = TABLES.get(e.target.closest(".onb-tbl").dataset.tid); if (!t) return;
  t.q = e.target.value; t.page = 0; redraw(e.target);
});
// Admin: delete one record. The ✕ turns into "Delete? Yes / No" right in the row.
document.addEventListener("click", async (e) => {
  const x = e.target.closest?.(".onb-tbl [data-delonb]");
  if (x && x.closest("tr").classList.contains("del-ask")) { x.closest("tr").querySelector(".del-no").click(); return; }
  if (x) {
    document.querySelectorAll(".onb-tbl tr.del-ask").forEach((tr) => tr.querySelector(".del-no")?.click());
    const td = x.parentElement, tr = td.parentElement;
    td.dataset.orig = td.innerHTML; tr.classList.add("del-ask");
    td.innerHTML = td.dataset.orig + `<div class="del-pop"><span class="del-q">Delete this record?</span><button class="btn danger sm del-yes" data-delyes="${x.dataset.delonb}">Yes, delete</button><button class="btn ghost sm del-no">No</button></div>`;
    return;
  }
  const no = e.target.closest?.(".onb-tbl .del-no");
  if (no) { const td = no.closest("td"); td.parentElement.classList.remove("del-ask"); td.innerHTML = td.dataset.orig; return; }
  const b = e.target.closest?.(".onb-tbl [data-delyes]"); if (!b) return;
  const box = b.closest(".onb-tbl"), t = TABLES.get(box.dataset.tid); if (!t) return;
  const id = +b.dataset.delyes, r = t.rows.find((x) => x.o.id === id); if (!r) return;
  b.disabled = true; b.textContent = "…";
  const { error } = await db.from("onboardings").delete().eq("id", id);
  if (error) { b.disabled = false; b.textContent = "Yes"; toast(errText(error)); return; }
  dropOnbCache(); t.rows = t.rows.filter((x) => x.o.id !== id); redraw(box.querySelector(".onb-body"));
  toast(`Deleted ${r.o.player_id} (${r.v.who}, ${fmtDate(r.o.fd_date)})`);
});
document.addEventListener("click", (e) => {
  const b = e.target.closest?.(".onb-tbl [data-pg]"); if (!b || b.disabled) return;
  const box = b.closest(".onb-tbl"), t = TABLES.get(box.dataset.tid); if (!t) return;
  t.page = +b.dataset.pg; redraw(b); box.scrollIntoView({ block: "start", behavior: "smooth" });
});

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
