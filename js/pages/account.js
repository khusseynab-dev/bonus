import { db, state, h, q, pageHead, canEditEmployees, toast, errText, normTg, tgLink, ROLE_LABEL, titleOf, fmtDate, confirmBox, can } from "../core.js";

// Work TG editor, also used on Employee records
export async function tgEditor(container, employeeId, { canEdit = true } = {}) {
  const draw = async () => {
    const tgs = await q(db.from("work_telegrams").select("*").eq("employee_id", employeeId).order("created_at"));
    container.innerHTML = `<div class="row" style="margin-bottom:10px">${tgs.map((t) => `<span class="row" style="gap:2px">${tgLink(t.display)}${canEdit ? `<button class="btn danger sm" data-del="${t.id}" style="padding:3px 8px" title="Remove">✕</button>` : ""}</span>`).join("") || `<span class="muted">No work Telegram yet</span>`}</div>
      ${canEdit ? `<div class="row"><input id="tgNew" placeholder="@username or https://t.me/username" style="max-width:320px"><button class="btn sm" id="tgAdd">Add</button></div><div class="msg" id="tgMsg"></div>` : ""}`;
    container.querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => {
      if (!confirmBox("Remove this Telegram account?")) return;
      const { error } = await db.from("work_telegrams").delete().eq("id", +b.dataset.del);
      error ? toast(errText(error), "error") : draw();
    }));
    const add = container.querySelector("#tgAdd");
    if (add) add.onclick = async () => {
      const raw = container.querySelector("#tgNew").value, msg = container.querySelector("#tgMsg");
      const u = normTg(raw);
      if (!u) { msg.className = "msg error"; msg.textContent = "Use @username or a t.me link (4–32 letters, numbers or _)."; return; }
      if (tgs.some((t) => t.handle === u.toLowerCase())) { msg.className = "msg error"; msg.textContent = "Already added."; return; }
      const { data: owner } = await db.rpc("tg_owner", { p_handle: u });
      if (owner && !confirmBox(`@${u} is already listed for ${owner}. Add it here too?`)) return;
      const { error } = await db.from("work_telegrams").insert({ employee_id: employeeId, display: "@" + u, handle: u.toLowerCase(), source: employeeId === state.member.employee_id ? "self" : "editor" });
      if (error) { msg.className = "msg error"; msg.textContent = errText(error); return; }
      toast("Telegram added"); draw();
    };
  };
  await draw();
}

export async function render(main) {
  const m = state.member, e = m.employee, L = state.lists;
  const countries = await q(db.from("member_countries").select("country_id").eq("member_id", m.id));
  const ro = (label, v) => `<div class="field"><label>${label}</label><input readonly value="${h(v || "–")}"></div>`;
  const perms = [m.can_edit_tree && "Tree editor", m.can_edit_employees && "Employee data editor"].filter(Boolean);
  main.innerHTML = pageHead("My account", "Only you can see this page") +
    `<div class="grid g2">
      <div class="card gold"><h3>Account details</h3>
        ${e ? `<div class="form-grid">${ro("Employee name", e.name_en)}${ro("Reddy ID", e.reddy_id)}${ro("Login (PC login)", e.pc_login)}${ro("Mailbox", e.mailbox)}</div>
          ${canEditEmployees() ? `<div class="row" style="margin-top:12px"><a class="btn ghost sm" href="#/hr?id=${e.id}">✎ Edit my details</a></div>` : `<p class="lock" style="margin-top:12px">🔒 Wrong details? Ask an admin or employee data editor to fix them.</p>`}`
        : `<div class="row"><span class="pill warn">Not linked</span></div><p class="muted" style="line-height:1.6">Your account isn't linked to the employee list yet (no PC login matched <b>${h(m.email.split("@")[0])}</b>). An admin or employee data editor will link it on the Members page.</p>
          <div class="form-grid">${ro("Name", m.full_name)}${ro("Mailbox", m.email)}</div>`}
        <h3 style="margin-top:22px">Work Telegram account(s)</h3>
        <div id="tgBox">${e ? "" : `<p class="muted">You can add your work Telegram once your account is linked.</p>`}</div>
        <p class="muted" style="font-size:12.5px">They appear on your card in the MENA Tree.</p>
        <div id="boxCard"></div>
      </div>
      <div class="card"><h3>Role and access</h3><div class="form-grid" style="grid-template-columns:1fr 1fr">
        ${ro("Department", m.department?.name)}${ro("Job title", titleOf(m))}${ro("Group", m.group?.name)}
        ${ro("Countries", countries.map((c) => L.countryById[c.country_id]?.name).filter(Boolean).join(", "))}
        ${ro("Start date", m.start_date && fmtDate(m.start_date))}${ro("Probation until", m.probation_end && fmtDate(m.probation_end))}</div>
        <div style="margin-top:14px">${perms.length ? perms.map((p) => `<span class="pill gold">${p}</span>`).join(" ") : `<span class="muted" style="font-size:13px">No extra permissions</span>`}</div>
        <p class="lock" style="margin-top:14px">🔒 Only an admin can change your role, group and permissions.</p>
        <h3 style="margin-top:22px">Change password</h3>
        <div class="form-grid" style="grid-template-columns:1fr 1fr"><div class="field"><label>New password</label><input type="password" id="np1" autocomplete="new-password"></div><div class="field"><label>Repeat</label><input type="password" id="np2" autocomplete="new-password"></div></div>
        <div class="row" style="margin-top:10px"><button class="btn ghost sm" id="npSave">Update password</button><span class="msg" id="npMsg"></span></div>
      </div></div>`;
  main.querySelector("#npSave").onclick = async () => {
    const a = main.querySelector("#np1").value, b = main.querySelector("#np2").value, msg = main.querySelector("#npMsg");
    if (a.length < 8) { msg.className = "msg error"; msg.textContent = "At least 8 characters"; return; }
    if (a !== b) { msg.className = "msg error"; msg.textContent = "Passwords don't match"; return; }
    const { error } = await db.auth.updateUser({ password: a });
    msg.className = error ? "msg error" : "msg ok"; msg.textContent = error ? errText(error) : "Password updated ✓";
    if (!error) { main.querySelector("#np1").value = main.querySelector("#np2").value = ""; }
  };
  if (e) await tgEditor(main.querySelector("#tgBox"), e.id);
  if (e && can("edit_own_box")) await boxEditor(main.querySelector("#boxCard"), e.id);
}

// My card in the MENA Tree (switch: edit_own_box, SQL v19)
async function boxEditor(el, employeeId) {
  const { data } = await db.from("tree_nodes").select("id,name,title,reddy_id").eq("employee_id", employeeId).eq("kind", "person").limit(1);
  const n = data?.[0];
  if (!n) { el.innerHTML = `<h3 style="margin-top:22px">My card in the MENA Tree</h3><p class="muted">You don't have a card in the tree yet. Ask a tree editor to add you.</p>`; return; }
  el.innerHTML = `<h3 style="margin-top:22px">My card in the MENA Tree</h3>
    <div class="form-grid" style="grid-template-columns:1fr 1fr">
      <div class="field"><label>Name on the card</label><input id="bxName" maxlength="60" value="${h(n.name || "")}"></div>
      <div class="field"><label>Reddy ID</label><input id="bxReddy" inputmode="numeric" maxlength="15" value="${h(n.reddy_id || "")}"></div>
      <div class="field" style="grid-column:1/-1"><label>Title</label><input id="bxTitle" maxlength="120" value="${h(n.title || "")}"></div>
    </div>
    <div class="row" style="margin-top:10px"><button class="btn ghost sm" id="bxSave">Save my card</button><span class="msg" id="bxMsg"></span></div>`;
  el.querySelector("#bxSave").onclick = async () => {
    const msg = el.querySelector("#bxMsg");
    const { error } = await db.rpc("update_my_tree_box", { p_name: el.querySelector("#bxName").value, p_title: el.querySelector("#bxTitle").value, p_reddy: el.querySelector("#bxReddy").value.trim() });
    msg.className = error ? "msg error" : "msg ok"; msg.textContent = error ? errText(error) : "Saved ✓ – the tree shows it now";
  };
}
