import { db, state, h, q, pageHead, loadPeople, loadOnboardings, onbView, memberName, inTreeDept, tgLink, fmtDate } from "../core.js";
import { onbTable } from "./onboarding.js";

export async function render(main, params) {
  main.innerHTML = pageHead("Search", "Player ID, contact, manager, country or work Telegram") +
    `<div class="card gold" style="margin-bottom:16px"><div class="row"><input id="sq" placeholder="Type at least 2 characters…" style="flex:1;font-size:16px" value="${h(params.get("q") || "")}" autofocus><button class="btn" id="go">Search</button></div></div><div id="res"></div>`;
  const [P, all, tgs, nodes] = await Promise.all([
    loadPeople(), loadOnboardings(),
    inTreeDept() ? q(db.from("work_telegrams").select("employee_id,handle,display")) : Promise.resolve([]),
    inTreeDept() ? q(db.from("tree_nodes").select("id,name,title,team_label,employee_id").eq("kind", "person")) : Promise.resolve([]),
  ]);
  const rows = all.map((o) => ({ o, v: onbView(o, P) }));
  const nodeByEmp = Object.fromEntries(nodes.filter((n) => n.employee_id).map((n) => [n.employee_id, n]));
  const run = () => {
    const s = main.querySelector("#sq").value.trim().toLowerCase().replace(/^@/, "").replace(/^https?:\/\/t\.me\//, "");
    const out = main.querySelector("#res");
    if (s.length < 2) { out.innerHTML = `<div class="empty">Type a Player ID, contact, manager, country or @telegram</div>`; return; }
    history.replaceState(null, "", "#/search?q=" + encodeURIComponent(s));
    const hits = rows.filter(({ o, v }) => o.player_id.includes(s) || (o.contact || "").toLowerCase().includes(s) || v.who.toLowerCase().includes(s) || v.country.toLowerCase().includes(s));
    const tgHits = tgs.filter((t) => t.handle.includes(s));
    const byTg = tgHits.map((t) => {
      const person = P.empById[t.employee_id]?.name_en || nodeByEmp[t.employee_id]?.name || "Unknown";
      const n = nodeByEmp[t.employee_id];
      return `<div class="spread" style="padding:8px 0;border-bottom:1px solid #1c1c1c"><span>${tgLink(t.display)} → <b>${h(person)}</b> <span class="muted">${h(n ? [n.title, n.team_label].filter(Boolean).join(" · ") : "")}</span></span>${n ? `<a class="btn ghost sm" href="#/tree?focus=${n.id}">Show in tree</a>` : ""}</div>`;
    }).join("");
    // who entered: created_by → member
    const entered = (o) => { const m = P.memById[o.created_by]; return m ? memberName(m, P) : o.is_historical ? "Imported from old sheet" : "–"; };
    out.innerHTML = (byTg ? `<div class="card" style="margin-bottom:16px"><h3>Work Telegram (${tgHits.length})</h3>${byTg}</div>` : "") +
      `<div class="card"><h3>Onboardings (${hits.length})</h3>${onbTable(hits, P, { limit: 200 })}
      ${hits.length && hits.length <= 20 ? `<h3 style="margin-top:18px">Who entered them</h3><div class="team-list">${hits.map(({ o }) => `<div class="muted" style="font-size:13px"><b class="gold-t">${h(o.player_id)}</b> · ${h(entered(o))} · ${h(fmtDate((o.created_at || "").slice(0, 10)))}</div>`).join("")}</div>` : ""}</div>`;
  };
  main.querySelector("#go").onclick = run;
  main.querySelector("#sq").addEventListener("keydown", (e) => e.key === "Enter" && run());
  run();
}
