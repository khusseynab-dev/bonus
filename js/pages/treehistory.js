import { db, state, h, q, pageHead, loadPeople, memberName, isAdmin, toast, errText, confirmBox, seesAll, isHR } from "../core.js";

const FIELDS = ["name", "title", "team_label", "reddy_id", "parent_id", "kind", "employee_id"];

export async function render(main) {
  const [changes, nodes, P] = await Promise.all([
    q(db.from("tree_changes").select("*").order("at", { ascending: false }).limit(300)),
    q(db.from("tree_nodes").select("id,name")),
    seesAll() || isHR() ? loadPeople() : Promise.resolve(null),
  ]);
  const nameOf = Object.fromEntries(nodes.map((n) => [n.id, n.name]));
  changes.forEach((c) => { if (c.before?.id) nameOf[c.before.id] ||= c.before.name; });
  const who = (id) => (id && P?.memById[id] ? memberName(P.memById[id], P) : id ? "Member" : "Import");
  const desc = (c) => {
    const b = c.before || {}, a = c.after || {};
    if (c.action === "insert") return `Added <b>${h(a.name)}</b>${a.parent_id ? ` under ${h(nameOf[a.parent_id] || "?")}` : ""}`;
    if (c.action === "delete") return `Deleted <b>${h(b.name)}</b>`;
    const diffs = FIELDS.filter((f) => (b[f] ?? null) !== (a[f] ?? null)).map((f) =>
      f === "parent_id" ? `moved from ${h(nameOf[b.parent_id] || "top")} to ${h(nameOf[a.parent_id] || "top")}` : `${f.replace("_", " ")}: “${h(b[f] ?? "")}” → “${h(a[f] ?? "")}”`);
    return `${c.action.startsWith("undo") ? `<span class="pill mute">${h(c.action)}</span> ` : ""}<b>${h(a.name || b.name)}</b>: ${diffs.join("; ") || "no visible change"}`;
  };
  main.innerHTML = pageHead("Tree history", "Every change to the MENA Tree: who, what and when", `<a class="btn ghost sm" href="#/tree">← Back to tree</a>`) +
    `<div class="card"><div class="table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>Change</th><th></th></tr></thead><tbody>
    ${changes.map((c) => `<tr><td style="white-space:nowrap" class="muted">${new Date(c.at).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</td><td>${h(who(c.actor))}</td><td>${desc(c)}</td>
      <td>${c.undone_at ? `<span class="pill mute">undone</span>` : isAdmin() && !c.action.startsWith("undo") ? `<button class="btn plain sm" data-undo="${c.id}">Undo</button>` : ""}</td></tr>`).join("") || `<tr><td colspan="4" class="empty">No changes yet</td></tr>`}
    </tbody></table></div></div>`;
  main.querySelectorAll("[data-undo]").forEach((b) => (b.onclick = async () => {
    if (!confirmBox("Undo this change?")) return;
    const { error } = await db.rpc("undo_tree_change", { change_id: +b.dataset.undo });
    if (error) return toast(errText(error), "error");
    toast("Undone"); render(main);
  }));
}
