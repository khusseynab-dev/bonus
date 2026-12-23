// Reads the onboarding form that the data collector posts in Reddy, e.g.
//   Project:Melbet
//   Source:Cold Lead
//   Player's Account ID:1912369737
//   ...
// Several forms pasted together are split at each "Project:" (or each new "Player's Account ID:").

const LABELS = [
  ["project", /^project$/],
  ["source", /^source$/],
  ["manager_in_form", /^(name of (the )?manager|manager( name)?)$/],
  ["full_name", /^(full ?name|name)$/],
  ["player_id", /^((player'?s?|client'?s?|user)( account| acc)?|account|acc)( ?(id|number|no\.?|num|#))?( (number|no\.?))?$|^id( number)?$/],
  ["country", /^count(r)?y$/],
  ["region", /^region$/],
  ["city", /^city$/],
  ["withdraw_address", /^withdraw(al)? address$/],
  ["time_zone", /^time ?zone$/],
  ["currency", /^currency$/],
  ["terms", /^terms?$/],
  ["latitude", /^lat(itude)?$/],
  ["longitude", /^lon(g|gitude)?$/],
  ["email", /^e-?mail$/],
  ["phone", /^(phone|phone number|mobile)$/],
  ["whatsapp", /^(whats ?app|wa)( number| link)?$/],
  ["telegram", /^(telegram|tg)( link| username)?$/],
  ["language", /^(preferred )?language$/],
  ["fd_method", /^((fd|first deposit|deposit|payment) ?method|method( of (fd|deposit|payment))?)$/],
];

const keyOf = (label) => {
  const l = label.toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();
  for (const [k, re] of LABELS) if (re.test(l)) return k;
  return null;
};

function parseOne(text) {
  const out = { extra: {} };
  let last = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim(); if (!line) continue;
    const m = line.match(/^([^:：]{1,40})[:：]\s*(.*)$/);
    if (m && !/^https?$/i.test(m[1].trim())) {
      const k = keyOf(m[1]), v = m[2].trim();
      if (k) { if (!out[k]) out[k] = v; last = k; }
      else { out.extra[m[1].trim()] = v; last = null; }
    } else if (/^https?:\/\//i.test(line)) {
      if (last === "city" && !out.city_link) out.city_link = line; else out.extra.Link = line;
    }
  }
  if (out.player_id) out.player_id = out.player_id.replace(/\D/g, "");
  for (const k of ["latitude", "longitude"]) if (out[k] != null) { const n = parseFloat(String(out[k]).replace(",", ".")); out[k] = Number.isFinite(n) ? n : null; }
  if (out.telegram) out.telegram = tgHandle(out.telegram);
  if (!Object.keys(out.extra).length) delete out.extra;
  return out;
}

function tgHandle(v) {
  const s = v.trim(), m = s.match(/t\.me\/([A-Za-z0-9_]+)/i);
  return m ? "@" + m[1] : s;
}

export function parseForms(text) {
  const lines = text.split(/\r?\n/), chunks = []; let cur = [], seen = new Set();
  for (const line of lines) {
    const m = line.trim().match(/^([^:：]{1,40})[:：]/), k = m && keyOf(m[1]);
    // a label we already have in this chunk means a new form starts (Project first, or any repeat)
    if (k && seen.has(k) && cur.some((l) => l.trim())) { chunks.push(cur.join("\n")); cur = []; seen = new Set(); }
    if (k) seen.add(k);
    cur.push(line);
  }
  if (cur.some((l) => l.trim())) chunks.push(cur.join("\n"));
  return chunks.map(parseOne).filter((f) => f.player_id || f.full_name || f.project);
}

// match a typed name against a Settings list ("Cold Lead" -> "Cold lead", "Hot Lead (Banner)" -> "Hot lead")
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, " ").trim();
export function matchList(list, value) {
  const v = norm(value); if (!v) return null;
  const items = list.filter((x) => x.active !== false);
  return items.find((x) => norm(x.name) === v) || items.find((x) => v.startsWith(norm(x.name)) || norm(x.name).startsWith(v)) ||
    items.find((x) => v.includes(norm(x.name)) && norm(x.name).length >= 3) || null;
}

// does the manager name in the form look like this person? (loose: any word of 3+ letters matches)
export function sameManager(formName, person) {
  const words = norm(formName).split(" ").filter((w) => w.length >= 3);
  if (!words.length) return true;
  const hay = norm([person?.full_name, person?.email?.split("@")[0], person?.emp_name, person?.reddy_login].filter(Boolean).join(" ")).split(" ").filter((w) => w.length >= 3);
  if (!hay.length) return true;
  const near = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && a.slice(0, 5) === b.slice(0, 5)) || (a.length >= 4 && b.startsWith(a)) || (b.length >= 4 && a.startsWith(b));
  return words.some((w) => hay.some((x) => near(w, x)));
}

// FD method in the form: "Bank transfer (BT)", "BT", "Crypto", "Other"…
export function matchMethod(list, value) {
  const v = norm(value); if (!v) return null;
  const items = list.filter((x) => x.active !== false);
  if (/^(bt|bank|bank transfer)$/.test(v)) return items.find((x) => /bank transfer/.test(norm(x.name))) || null;
  return matchList(list, value);
}

// what goes into the onboarding "TG / WhatsApp" box
export const contactOf = (f) => f.telegram || f.whatsapp || f.phone || "";

export const AGENT_FIELDS = [
  ["full_name", "Full name"], ["country", "Country (form)"], ["region", "Region"], ["city", "City"], ["city_link", "City link"],
  ["withdraw_address", "Withdraw address"], ["time_zone", "Time zone"], ["currency", "Currency"], ["terms", "Terms"],
  ["latitude", "Latitude"], ["longitude", "Longitude"], ["email", "E-mail"], ["phone", "Phone"], ["telegram", "Telegram"],
  ["whatsapp", "WhatsApp"], ["language", "Language"], ["project", "Project (form)"], ["source", "Source (form)"], ["manager_in_form", "Manager (form)"],
];
