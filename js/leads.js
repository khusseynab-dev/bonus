// Lead counts on the daily report: one row per lead type, one column per step.
import { h, fmtNum } from "./core.js";

export const LEAD_ROWS = [["cold", "Cold leads"], ["banner", "Hot leads – Banner"], ["crm", "Hot leads – CRM"]];
export const LEAD_COLS = [["received", "Received"], ["contacted", "Contacted"], ["support", "Support cases"], ["prepay", "Prepay step"]];
export const LEAD_FIELDS = LEAD_ROWS.flatMap(([r]) => LEAD_COLS.map(([c]) => `${r}_${c}`));

const n = (r, f) => +(r?.[f] || 0);
export const leadTotal = (r, col) => LEAD_ROWS.reduce((s, [row]) => s + n(r, `${row}_${col}`), 0);
export const hasLeads = (r) => LEAD_FIELDS.some((f) => n(r, f) > 0);

// Sum many reports into one object with the same field names
export function sumLeads(reports) {
  const s = Object.fromEntries(LEAD_FIELDS.map((f) => [f, 0]));
  for (const r of reports) for (const f of LEAD_FIELDS) s[f] += n(r, f);
  return s;
}
export const pct = (a, b) => (b ? Math.round((a / b) * 100) + "%" : "–");

// Editable grid (report page)
export function leadsGrid(report, editable) {
  const ro = editable ? "" : "disabled";
  return `<div class="table-wrap"><table class="leads-grid"><thead><tr><th>Lead type</th>${LEAD_COLS.map(([, l]) => `<th class="n">${l}</th>`).join("")}</tr></thead><tbody>
    ${LEAD_ROWS.map(([r, label]) => `<tr><td><b>${label}</b></td>${LEAD_COLS.map(([c]) => `<td class="n"><input type="number" min="0" max="100000" step="1" inputmode="numeric" name="${r}_${c}" value="${n(report, `${r}_${c}`) || ""}" placeholder="0" ${ro}></td>`).join("")}</tr>`).join("")}
    <tr class="leads-total"><td>Total</td>${LEAD_COLS.map(([c]) => `<td class="n" data-tot="${c}">${fmtNum(leadTotal(report, c))}</td>`).join("")}</tr>
  </tbody></table></div><div class="msg warn" id="leadsWarn" style="font-size:12.5px;margin-top:6px"></div>`;
}

export function wireLeadsGrid(root) {
  const upd = () => {
    const vals = readLeads(root);
    LEAD_COLS.forEach(([c]) => (root.querySelector(`[data-tot="${c}"]`).textContent = fmtNum(leadTotal(vals, c))));
    const over = LEAD_ROWS.filter(([r]) => vals[`${r}_contacted`] > vals[`${r}_received`]).map(([, l]) => l);
    root.querySelector("#leadsWarn").textContent = over.length ? `Check: contacted is more than received for ${over.join(", ")} (fine if they were received on an earlier day).` : "";
  };
  root.querySelectorAll(".leads-grid input").forEach((i) => i.addEventListener("input", upd));
  upd();
}

export function readLeads(root) {
  return Object.fromEntries(LEAD_FIELDS.map((f) => [f, Math.max(0, Math.floor(+root.querySelector(`.leads-grid [name=${f}]`)?.value || 0))]));
}

// Read-only table (report pop-ups)
export function leadsView(r) {
  return `<div class="table-wrap"><table><thead><tr><th>Lead type</th>${LEAD_COLS.map(([, l]) => `<th class="n">${l}</th>`).join("")}</tr></thead><tbody>
    ${LEAD_ROWS.map(([row, label]) => `<tr><td>${label}</td>${LEAD_COLS.map(([c]) => `<td class="n">${fmtNum(n(r, `${row}_${c}`))}</td>`).join("")}</tr>`).join("")}
    <tr class="leads-total"><td>Total</td>${LEAD_COLS.map(([c]) => `<td class="n">${fmtNum(leadTotal(r, c))}</td>`).join("")}</tr></tbody></table></div>`;
}

// Text written before the change (kept for old reports)
export function oldNotes(r) {
  const parts = [["What I did", r?.did_today], ["Problems faced", r?.problems_faced], ["Problems solved", r?.problems_solved]].filter(([, v]) => v && v.trim());
  return parts.map(([t, v]) => `<h3 style="margin:14px 0 6px;font-size:13px" class="muted">${t} <span class="pill mute">earlier format</span></h3><div style="white-space:pre-wrap;line-height:1.55">${h(v)}</div>`).join("");
}
export const commentBlock = (r) => `<h3 style="margin:14px 0 6px;font-size:13px" class="muted">Comment</h3><div style="white-space:pre-wrap;line-height:1.55">${h(r?.comment || "–")}</div>`;

// Only sales managers and group leads fill lead counts; heads, team leads etc. keep the text report.
export const isSalesRole = (role) => ["employee", "group_lead"].includes(role);
const textBlock = (t, v) => `<h3 style="margin:14px 0 6px;font-size:13px" class="muted">${t}</h3><div style="white-space:pre-wrap;line-height:1.55">${h(v || "–")}</div>`;
export const textReport = (r) => textBlock("What I did", r?.did_today) + textBlock("Problems faced", r?.problems_faced) + textBlock("Problems solved", r?.problems_solved);
// Pop-up body for any report, by the writer's role
export function reportBody(r, role) {
  if (!isSalesRole(role) && !hasLeads(r) && !(r?.comment || "").trim()) return textReport(r);
  return `<h3 style="margin:4px 0 6px;font-size:13px" class="muted">Leads</h3>` + leadsView(r) + commentBlock(r) + oldNotes(r);
}
