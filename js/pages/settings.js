import { dropOnbCache, db, state, h, q, pageHead, toast, errText, loadLists, loadPeople, memberName, fetchAll, PERMS, permsReady, loadTargets, saveTarget, today, monthLabel } from "../core.js";

const T = () => {
  const L = state.lists;
  return {
    countries: { label: "Countries", order: "name", cols: [["name", "Country"], ["region_id", "Region", "select", L.regions], ["whole_dept_only", "Whole department only", "bool"], ["active", "Active", "bool"]] },
    regions: { label: "Regions & minimums", order: "sort", cols: [["name", "Region"], ["monthly_minimum", "Monthly minimum", "int"], ["sort", "Order", "int"]] },
    sources: { label: "Sources", order: "sort", cols: [["name", "Source"], ["counts_as_onboarding", "Counts as onboarding", "bool"], ["active", "Active", "bool"], ["sort", "Order", "int"]] },
    deposit_methods: { label: "Deposit methods", order: "name", cols: [["name", "Method"], ["active", "Active", "bool"]] },
    projects: { label: "Projects", order: "name", cols: [["name", "Project"], ["active", "Active", "bool"]] },
    groups: { label: "Groups", order: "name", cols: [["name", "Group"], ["department_id", "Department", "select", L.departments], ["region_id", "Region (sets minimum)", "select", L.regions], ["lead_member_id", "Group lead", "select", null], ["active", "Active", "bool"]] },
    departments: { label: "Departments", order: "name", cols: [["name", "Department"], ["has_tree", "Sees MENA Tree", "bool"], ["tree_root_id", "Tree starts at (for employees and group leads)", "select", null]],
      note: "Employees and group leads only see the tree from this box down. Team leads, reporters, heads and admin see the whole tree." },
    scope_names: { label: "Sales scope", key: "name", order: "name", cols: [["name", "Manager name (as shown in Hive)"], ["in_sales", "Sales team", "bool"], ["sales_until", "Sales team until (dd/mm/yyyy, optional)", "date"], ["note", "Note"]],
      note: "Dashboard switch “Sales team only / Whole department”. Ticked = counts in Sales team only (up to the end date, if set). Unticked = Whole department only. Names not listed count as Sales only if linked to an employee." },
    job_titles: { label: "Job titles", order: "sort", cols: [["name", "Job title"], ...(permsReady() ? [["default_perms", "Default switches (given when someone gets this title)", "perms"]] : []), ["active", "Active", "bool"], ["sort", "Order", "int"]],
      note: "What people see under their name (sidebar, Home, Members). It does not change what they can do: that is the access level on the Members page." },
    history_aliases: { label: "Old-data names", key: "alias", order: "alias", cols: [["alias", "Name in old sheet"], ["employee_id", "Employee", "select", null]], note: "Links the SM names in imported old data to employees, so each person sees the first deposits they brought." },
  };
};

export async function render(main, params) {
  const tab = params.get("tab") || "countries";
  const tables = T();
  if (!state.lists.scopeNames) {   // SQL v4 not run yet
    delete tables.scope_names;
    tables.countries.cols = tables.countries.cols.filter((c) => c[0] !== "whole_dept_only");
  }
  if (!state.lists.jobTitles) delete tables.job_titles;   // SQL v7 not run yet
  const cfg = tables[tab];
  const P = await loadPeople(true);
  if (tab === "groups") cfg.cols[3][3] = P.members.filter((m) => m.status === "active").map((m) => ({ id: m.id, name: memberName(m, P) }));
  if (tab === "history_aliases") cfg.cols[1][3] = P.employees.map((e) => ({ id: e.id, name: e.name_en }));
  if (tab === "departments") cfg.cols[2][3] = (await fetchAll(() => db.from("tree_nodes").select("id,name,title").order("name").order("id"))).map((n) => ({ id: n.id, name: n.name + (n.title ? " · " + n.title : "") }));
  const key = cfg.key || "id";
  const rows = await fetchAll(() => db.from(tab).select("*").order(cfg.order), 1000, 1);
  let extra = "";
  if (tab === "history_aliases") {
    // SM names in old data with no link yet
    const raw = await fetchAll(() => db.from("onboardings").select("sm_raw").eq("is_historical", true).is("employee_id", null).order("id"));
    const cnt = {}; raw.forEach((r) => r.sm_raw && (cnt[r.sm_raw] = (cnt[r.sm_raw] || 0) + 1));
    const known = new Set(rows.map((r) => r.alias));
    const open = Object.entries(cnt).filter(([k]) => !known.has(k)).sort((a, b) => b[1] - a[1]);
    extra = `<div class="card" style="margin-top:16px"><h3>Unlinked names in old data (${open.length})</h3><p class="muted" style="font-size:13px;margin-top:-6px">Usually people who have left. Add a row above to link one; then press “Apply links”.</p>
      <div class="row">${open.map(([k, n]) => `<span class="pill mute">${h(k)} · ${n}</span>`).join("")}</div>
      <div class="row" style="margin-top:12px"><button class="btn sm" id="apply">Apply links to old data</button></div></div>`;
  }
  const cell = (r, [k, , type, opts]) => {
    const v = r?.[k];
    if (type === "bool") return `<input type="checkbox" name="${k}" ${v ? "checked" : ""}>`;
    if (type === "select") return `<select name="${k}"><option value="">–</option>${opts.map((o) => `<option value="${o.id}" ${String(o.id) === String(v) ? "selected" : ""}>${h(o.name)}</option>`).join("")}</select>`;
    if (type === "date") return `<input type="date" name="${k}" value="${h(v ?? "")}">`;
    if (type === "perms") return `<div class="perm-mini" data-perms="${k}">${PERMS.map(([p, label, hint]) => `<label title="${h(hint)}"><input type="checkbox" value="${p}" ${(v || []).includes(p) ? "checked" : ""}>${h(label)}</label>`).join("")}</div>`;
    return `<input name="${k}" ${type === "int" ? 'type="number" min="0"' : ""} value="${h(v ?? "")}" ${k === key && r ? "readonly" : ""}>`;
  };
  const X = await import("../xmas.js");
  const targets = await loadTargets();
  const xm = X.xmasMode();
  main.innerHTML = pageHead("Settings", "Lists used in the forms. A new department can get its own lists without code.") +
    `<div class="card row" style="align-items:center;gap:12px;margin-bottom:16px"><b>🎄 Christmas look</b>
      <select id="xmasMode" style="width:auto">${[["auto", `Automatic (15 Dec – 7 Jan)`], ["on", "On"], ["off", "Off"]].map(([v, l]) => `<option value="${v}" ${v === xm ? "selected" : ""}>${l}</option>`).join("")}</select>
      <span class="muted" style="font-size:13px">Snow, Santa hat and lights for everyone. ${X.xmasOn() ? "Showing now." : "Not showing now."}</span></div>` +
    `<div class="card" style="margin-bottom:16px"><div class="row" style="align-items:center;gap:12px"><b>🎯 Monthly target (onboardings, all Sales)</b>
      <input type="month" id="tgMonth" value="${today().slice(0, 7)}" style="width:auto"><input type="number" id="tgVal" min="0" step="1" placeholder="e.g. 400" style="width:120px">
      <button class="btn sm" id="tgSave">Save target</button></div>
      <div class="row" style="margin-top:10px;gap:6px" id="tgList">${Object.entries(targets).sort((a, b) => b[0].localeCompare(a[0])).map(([mo, v]) => `<span class="pill mute" data-mo="${mo}" style="cursor:pointer" title="Click to edit">${monthLabel(mo + "-01")}: ${v}</span>`).join("") || `<span class="muted" style="font-size:13px">No targets yet. It shows as a progress bar on Home.</span>`}</div></div>` +
    `<div class="tabs">${Object.entries(tables).map(([k, t]) => `<button data-tab="${k}" class="${k === tab ? "on" : ""}">${t.label}</button>`).join("")}</div>
    <div class="card">${cfg.note ? `<p class="muted" style="font-size:13px;margin-top:0">${cfg.note}</p>` : ""}<div class="table-wrap"><table><thead><tr>${cfg.cols.map((c) => `<th>${c[1]}</th>`).join("")}<th></th></tr></thead><tbody>
      ${rows.map((r) => `<tr data-k="${h(r[key])}">${cfg.cols.map((c) => `<td>${cell(r, c)}</td>`).join("")}<td style="white-space:nowrap"><button class="btn plain sm" data-save>Save</button> <button class="btn danger sm" data-del title="Delete">✕</button></td></tr>`).join("")}
      <tr data-new>${cfg.cols.map((c) => `<td>${cell(null, c)}</td>`).join("")}<td><button class="btn sm" data-save>Add</button></td></tr>
    </tbody></table></div><p class="muted" style="font-size:12.5px">Tip: untick “Active” instead of deleting anything already used in reports.</p></div>${extra}`;

  const tgM = main.querySelector("#tgMonth"), tgV = main.querySelector("#tgVal");
  const fillT = () => (tgV.value = targets[tgM.value] ?? "");
  fillT(); tgM.onchange = fillT;
  main.querySelectorAll("#tgList [data-mo]").forEach((p) => (p.onclick = () => { tgM.value = p.dataset.mo; fillT(); tgV.focus(); }));
  main.querySelector("#tgSave").onclick = async () => {
    const v = Math.round(+tgV.value || 0);
    if (!tgM.value) return toast("Choose a month", "error");
    try { await saveTarget(tgM.value, v); toast(v ? `Target saved: ${v}` : "Target removed"); render(main, params); } catch (err) { toast(errText(err), "error"); }
  };
  main.querySelector("#xmasMode").addEventListener("change", async (e) => {
    try { await X.setXmas(e.target.value); toast("Christmas look: " + e.target.selectedOptions[0].text); render(main, params); }
    catch (err) { toast(errText(err), "error"); e.target.value = X.xmasMode(); }
  });
  main.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => (location.hash = "#/settings?tab=" + b.dataset.tab)));
  main.querySelectorAll("[data-save]").forEach((b) => (b.onclick = async () => {
    const tr = b.closest("tr"), rec = {};
    for (const [k, , type] of cfg.cols) {
      if (type === "perms") { rec[k] = [...tr.querySelectorAll(`[data-perms=${k}] input:checked`)].map((c) => c.value); continue; }
      const el = tr.querySelector(`[name=${k}]`);
      rec[k] = type === "bool" ? el.checked : type === "int" ? +el.value || 0 : type === "select" ? (el.value === "" ? null : (/member_id|root_id/.test(k) ? el.value : +el.value)) : type === "date" ? (el.value || null) : el.value.trim();
    }
    if (!rec[cfg.cols[0][0]]) return toast("Name is required", "error");
    const res = tr.dataset.new !== undefined ? await db.from(tab).insert(rec) : await db.from(tab).update(rec).eq(key, tr.dataset.k);
    if (res.error) return toast(errText(res.error), "error");
    toast("Saved"); await loadLists(true); render(main, params);
  }));
  main.querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => {
    if (!confirm("Delete this row?")) return;
    const { error } = await db.from(tab).delete().eq(key, b.closest("tr").dataset.k);
    if (error) return toast(/foreign key|violates/.test(error.message) ? "It's used somewhere. Untick “Active” instead." : errText(error), "error");
    await loadLists(true); render(main, params);
  }));
  main.querySelector("#apply")?.addEventListener("click", async () => {
    dropOnbCache();
    for (const r of await q(db.from("history_aliases").select("*"))) {
      if (!r.employee_id) continue;
      const { error } = await db.from("onboardings").update({ employee_id: r.employee_id }).eq("is_historical", true).eq("sm_raw", r.alias).is("employee_id", null);
      if (error) return toast(errText(error), "error");
    }
    toast("Old data linked"); render(main, params);
  });
}
