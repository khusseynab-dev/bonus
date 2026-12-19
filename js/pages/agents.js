import { db, state, h, toast, errText, can, isAdmin, fmtDate, pageHead, loadPeople, memberName, exportExcel, today, modal, withBusy, fetchAll } from "../core.js";
import { AGENT_FIELDS } from "../agentform.js";

const COLS = [["full_name", "Agent"], ["country", "Country"], ["city", "City"], ["currency", "Currency"], ["phone", "Phone"], ["telegram", "Telegram"], ["language", "Language"]];

export async function render(main) {
  const me = state.member, all = can("see_agents");
  const [P, rows] = await Promise.all([loadPeople(), fetchAll(() => db.from("agents").select("*,onboardings(fd_date)").order("created_at", { ascending: false }))]);
  const who = (a) => memberName(P.memById[a.member_id], P) || (a.employee_id && P.empById[a.employee_id]?.name_en) || a.manager_in_form || "–";
  const dateOf = (a) => a.onboardings?.fd_date || a.agent_date || a.created_at.slice(0, 10);
  const list = rows.map((a) => ({ a, d: dateOf(a), w: who(a) }));
  const managers = [...new Set(list.map((x) => x.w))].sort();
  const countries = [...new Set(list.map((x) => x.a.country).filter(Boolean))].sort();
  const months = [...new Set(list.map((x) => x.d.slice(0, 7)))].sort().reverse();

  main.innerHTML = pageHead("Agents", all ? "Details from the onboarding forms. Visible only to the person who brought the agent and to people with the “See agent details” switch." : "Your agents onboarded in the last 2 months. Older agents are kept, but only people with the “See agent details” switch can open them.",
    can("export") ? `<button class="btn ghost sm" id="exp">Export to Excel</button>` : "") +
    `<div class="card"><div class="filters">
      <div class="field" style="flex:1"><label>Search</label><input id="aq" placeholder="Player ID, name, phone, @telegram, city…"></div>
      ${all ? `<div class="field"><label>Manager</label><select id="am"><option value="">All</option>${managers.map((m) => `<option>${h(m)}</option>`).join("")}</select></div>` : ""}
      <div class="field"><label>Country</label><select id="ac"><option value="">All</option>${countries.map((c) => `<option>${h(c)}</option>`).join("")}</select></div>
      <div class="field"><label>Month</label><select id="amo"><option value="">All</option>${months.map((m) => `<option value="${m}">${h(fmtDate(m + "-01").slice(3))}</option>`).join("")}</select></div>
    </div><div id="asum" class="row" style="margin-bottom:12px"></div><div id="atbl"></div></div>`;

  const val = (id) => main.querySelector(id)?.value || "";
  const get = () => {
    const q = val("#aq").trim().toLowerCase().replace(/^@/, ""), m = val("#am"), c = val("#ac"), mo = val("#amo");
    return list.filter((x) => (!m || x.w === m) && (!c || x.a.country === c) && (!mo || x.d.startsWith(mo)) &&
      (!q || [x.a.player_id, x.a.full_name, x.a.phone, x.a.telegram, x.a.whatsapp, x.a.email, x.a.city, x.a.region, x.w].some((v) => String(v || "").toLowerCase().replace(/^@/, "").includes(q))));
  };
  const draw = () => {
    const r = get();
    main.querySelector("#asum").innerHTML = `<span class="pill gold">${r.length} agent${r.length === 1 ? "" : "s"}</span>`;
    main.querySelector("#atbl").innerHTML = r.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Player ID</th>${all ? "<th>Brought by</th>" : ""}${COLS.map(([, l]) => `<th>${l}</th>`).join("")}</tr></thead><tbody>
      ${r.slice(0, 300).map((x) => `<tr class="click" data-pid="${h(x.a.player_id)}" style="cursor:pointer"><td style="white-space:nowrap">${h(fmtDate(x.d))}</td><td><b>${h(x.a.player_id)}</b></td>${all ? `<td>${h(x.w)}</td>` : ""}${COLS.map(([k]) => `<td>${h(x.a[k] ?? "")}</td>`).join("")}</tr>`).join("")}
      </tbody></table></div>${r.length > 300 ? `<p class="muted" style="font-size:12.5px">Showing the first 300. Use the search or filters to find others.</p>` : ""}`
      : `<div class="empty">${list.length ? "Nothing matches" : "No agents yet. Use “+ Add onboarding” in the Daily report: the details land here when you save."}</div>`;
  };
  main.querySelectorAll(".filters input,.filters select").forEach((el) => el.addEventListener("input", draw));
  main.querySelector("#atbl").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-pid]"); if (tr) open(list.find((x) => x.a.player_id === tr.dataset.pid)); });
  main.querySelector("#exp")?.addEventListener("click", () => exportExcel(`agents-${today()}.xlsx`, {
    Agents: get().map((x) => ({ Date: x.d, "Player ID": x.a.player_id, "Brought by": x.w, ...Object.fromEntries(AGENT_FIELDS.map(([k, l]) => [l, x.a[k] ?? ""])), Other: x.a.extra && Object.keys(x.a.extra).length ? JSON.stringify(x.a.extra) : "" })),
  }));
  draw();

  function open(x) {
    if (!x) return;
    const a = x.a, edit = a.member_id === me.id || (a.employee_id && a.employee_id === me.employee_id) || can("edit_reports"), del = can("delete_records");
    const extra = a.extra && Object.keys(a.extra).length ? `<h3 style="margin:16px 0 6px;font-size:13px" class="muted">Other lines in the form</h3>${Object.entries(a.extra).map(([k, v]) => `<div><span class="muted">${h(k)}:</span> ${h(v)}</div>`).join("")}` : "";
    const { el, close } = modal(`Agent · ${a.player_id}`, `<p class="muted" style="margin-top:0">${h(fmtDate(x.d))} · brought by ${h(x.w)}</p>
      <div class="form-grid" style="grid-template-columns:1fr 1fr">
        ${AGENT_FIELDS.map(([k, l]) => `<div class="field"><label>${l}</label>${k === "city_link" && a[k] && !edit ? `<a href="${h(a[k])}" target="_blank" rel="noopener">${h(a[k])}</a>` : `<input name="${k}" value="${h(a[k] ?? "")}" ${edit ? "" : "readonly"} ${k === "latitude" || k === "longitude" ? 'inputmode="decimal"' : ""}>`}</div>`).join("")}
      </div>${a.latitude != null && a.longitude != null ? `<p style="margin:10px 0 0"><a class="gold-link" href="https://www.google.com/maps?q=${+a.latitude},${+a.longitude}" target="_blank" rel="noopener">📍 Open the location on the map</a></p>` : ""}${extra}
      <div class="row" style="margin-top:16px;justify-content:flex-end"><span class="msg" id="amsg"></span>
        ${del ? `<button class="btn danger sm" id="adel">Delete details</button>` : ""}${edit ? `<button class="btn" id="asave">Save</button>` : ""}</div>`);
    el.querySelector("#asave")?.addEventListener("click", (e) => withBusy(e.target, async () => {
      const upd = {};
      for (const [k] of AGENT_FIELDS) { let v = el.querySelector(`[name=${k}]`).value.trim(); if (k === "latitude" || k === "longitude") v = v === "" ? null : +v.replace(",", "."); upd[k] = v === "" ? null : v; }
      if ([upd.latitude, upd.longitude].some((v) => v != null && !Number.isFinite(v))) { el.querySelector("#amsg").className = "msg error"; el.querySelector("#amsg").textContent = "Latitude / longitude must be numbers"; return; }
      const { error } = await db.from("agents").update(upd).eq("player_id", a.player_id);
      if (error) { el.querySelector("#amsg").className = "msg error"; el.querySelector("#amsg").textContent = errText(error); return; }
      Object.assign(a, upd); toast("Saved"); close(); draw();
    }));
    el.querySelector("#adel")?.addEventListener("click", async (e) => {
      if (e.target.dataset.sure !== "1") { e.target.dataset.sure = "1"; e.target.textContent = "Yes, delete the details"; return; }
      const { error } = await db.from("agents").delete().eq("player_id", a.player_id);
      if (error) { toast(errText(error)); return; }
      list.splice(list.indexOf(x), 1); toast(`Deleted the details of ${a.player_id} (the onboarding stays)`); close(); draw();
    });
  }
}
