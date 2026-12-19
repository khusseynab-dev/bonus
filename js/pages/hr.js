import { db, state, h, q, pageHead, loadPeople, toast, errText, canEditEmployees, modal, withBusy, ROLE_LABEL, titleOf, seesRussian, permsReady } from "../core.js";
import { tgEditor } from "./account.js";

const BASIC = [["name_en", "Employee name"], ["reddy_id", "Reddy ID"], ["pc_login", "Login (PC login)"]];
const RU = ["name_ru", "Name (Russian)"];
const HR = [["gender", "Gender"], ["date_of_birth", "Date of birth"], ["nationality", "Nationality"], ["education", "Education"],
  ["marital_status", "Marital status"], ["hire_date", "Hire date"], ["sales_start_date", "Sales start date"], ["job_title", "Job title"], ["office", "Office"],
  ["schedule", "Schedule"], ["reddy_name", "Reddy name"], ["wm_login", "WebManagement login"], ["wm_name", "WebManagement name"], ["phone", "Contact phone"],
  ["personal_email", "Personal email"], ["division", "Division"]];

export async function render(main, params) {
  const P = await loadPeople(true);
  const tgs = await q(db.from("work_telegrams").select("employee_id,display"));
  const tgBy = {}; tgs.forEach((t) => (tgBy[t.employee_id] ||= []).push(t.display));
  main.innerHTML = pageHead("Employee records", "Visible only to people with the “See HR data” switch", `<input id="ef" placeholder="Filter…" style="width:220px">${canEditEmployees() ? `<button class="btn sm" id="newEmp">+ Employee</button>` : ""}`) +
    `<div class="card"><div class="table-wrap"><table><thead><tr><th>Name</th><th>Reddy ID</th><th>PC login / mailbox</th><th>Work Telegram</th><th>Hive account</th><th></th></tr></thead><tbody id="et">
    ${P.employees.map((e) => { const m = P.memByEmp[e.id]; return `<tr data-s="${h((e.name_en + " " + (e.pc_login || "") + " " + (e.reddy_id || "") + " " + (tgBy[e.id] || []).join(" ")).toLowerCase())}">
      <td><b>${h(e.name_en)}</b>${e.active ? "" : ` <span class="pill mute">inactive</span>`}</td><td>${h(e.reddy_id || "–")}</td><td class="muted">${h(e.mailbox || "–")}</td>
      <td>${(tgBy[e.id] || []).map((t) => `<span class="tg">${h(t)}</span>`).join("") || "–"}</td>
      <td>${m ? `<span class="pill ${m.status === "active" ? "ok" : "warn"}">${h(titleOf(m) || m.status)}</span>` : `<span class="pill mute">none</span>`}</td>
      <td><button class="btn plain sm" data-e="${e.id}">Open</button></td></tr>`; }).join("")}
    </tbody></table></div></div>`;
  main.querySelector("#ef").oninput = (ev) => main.querySelectorAll("#et tr").forEach((tr) => tr.classList.toggle("hidden", !tr.dataset.s.includes(ev.target.value.toLowerCase())));
  main.querySelectorAll("[data-e]").forEach((b) => (b.onclick = () => open(+b.dataset.e, () => render(main, params))));
  main.querySelector("#newEmp")?.addEventListener("click", () => open(null, () => render(main, params)));
  if (params.get("id")) open(+params.get("id"), () => render(main, new URLSearchParams()));
}

async function open(id, done) {
  const edit = canEditEmployees(), dis = edit ? "" : "readonly";
  const [e] = id ? await q(db.from("employees").select("*").eq("id", id)) : [{ active: true }];
  const [hr] = id ? await q(db.from("employee_hr").select("*").eq("employee_id", id)) : [{}];
  // Russian name: own table once SQL v8 is run (only people with "See Russian name"); before that, in the HR row
  const ruTable = permsReady(), showRu = seesRussian();
  const [ru] = id && showRu && ruTable ? await q(db.from("employee_names_ru").select("name_ru").eq("employee_id", id)) : [];
  const ruVal = ruTable ? ru?.name_ru : hr?.name_ru;
  const fld = (obj, [k, l]) => `<div class="field"><label>${l}</label><input name="${k}" value="${h(obj?.[k] || "")}" ${dis} maxlength="200"></div>`;
  const { el, close } = modal(e.name_en || "New employee", `
    <h3 class="muted" style="font-size:13px;margin:0 0 8px">Account details (the person sees these)</h3>
    <div class="form-grid">${BASIC.map((f) => fld(e, f)).join("")}<div class="field"><label>Mailbox</label><input readonly value="${h(e.mailbox || "auto from PC login")}"></div></div>
    ${edit ? `<label class="check" style="margin-top:10px"><input type="checkbox" name="active" ${e.active ? "checked" : ""}> Active employee</label>` : ""}
    ${id ? `<h3 class="muted" style="font-size:13px;margin:18px 0 8px">Work Telegram</h3><div id="tgBox2"></div>` : ""}
    <h3 class="muted" style="font-size:13px;margin:18px 0 8px">HR data (restricted) 🔒</h3>
    <div class="form-grid">${showRu ? fld({ name_ru: ruVal }, RU) : ""}${HR.map((f) => fld(hr, f)).join("")}</div>
    <p class="muted" style="font-size:12px;margin-top:10px">Passwords are never stored in Hive.</p>
    <div class="msg" id="em"></div>
    ${edit ? `<div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" id="es">Save</button></div>` : ""}`);
  if (id) tgEditor(el.querySelector("#tgBox2"), id, { canEdit: edit });
  el.querySelector("#es")?.addEventListener("click", (ev) => withBusy(ev.target, async () => {
    const v = (k) => el.querySelector(`[name=${k}]`).value.trim() || null;
    const msg = el.querySelector("#em");
    const emp = { name_en: v("name_en"), reddy_id: v("reddy_id"), pc_login: v("pc_login")?.toLowerCase().replace(/@.*$/, "") || null, active: el.querySelector("[name=active]").checked };
    if (!emp.name_en) { msg.className = "msg error"; msg.textContent = "Name is required"; return; }
    const res = id ? await db.from("employees").update(emp).eq("id", id).select().single() : await db.from("employees").insert(emp).select().single();
    if (res.error) { msg.className = "msg error"; msg.textContent = /duplicate/.test(res.error.message) ? "This PC login is already used" : errText(res.error); return; }
    const hrRow = Object.fromEntries(HR.map(([k]) => [k, v(k)]));
    if (showRu && !ruTable) hrRow.name_ru = v("name_ru");
    const r2 = await db.from("employee_hr").upsert({ employee_id: res.data.id, ...hrRow, updated_at: new Date().toISOString(), updated_by: state.member.id });
    if (r2.error) { msg.className = "msg error"; msg.textContent = errText(r2.error); return; }
    if (showRu && ruTable) {
      const r3 = await db.from("employee_names_ru").upsert({ employee_id: res.data.id, name_ru: v("name_ru"), updated_at: new Date().toISOString() });
      if (r3.error) { msg.className = "msg error"; msg.textContent = errText(r3.error); return; }
    }
    toast("Saved"); close(); done();
  }));
}
