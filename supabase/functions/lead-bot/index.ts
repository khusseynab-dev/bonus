// Hive · Lead chats bot (Supabase Edge Function "lead-bot").
// Connects the company Telegram bot to Hive. Separate add-on: delete this function and the bot stops; Hive keeps working.
//
//   /webhook  Telegram → Hive (messages from leads). Checked with the webhook secret.
//   /send     Hive → Telegram (a person's reply). Checked with the person's own Hive login.
//   /setup    Connects the bot to this function (Lead chats control only).
//   /tick     Sends Telegram nudges that are due (called every minute by the database; sends nothing new).
//
// Secrets (Supabase → Edge Functions → Secrets): TG_BOT_TOKEN, TG_WEBHOOK_SECRET.
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
// The bot token never leaves this function.

const env = (k) => Deno.env.get(k) || "";
const SB = env("SUPABASE_URL");
// Works with the new keys (sb_publishable_ / sb_secret_) and the older ones.
const firstKey = (name) => { try { const o = JSON.parse(env(name) || "{}"); return o.default || Object.values(o)[0] || ""; } catch { return ""; } };
const ANON = env("SUPABASE_ANON_KEY") || firstKey("SUPABASE_PUBLISHABLE_KEYS") || "sb_publishable_E2GFL-CiEh2u18LeNOO3CA__CDP0Haq";
const SERVICE = firstKey("SUPABASE_SECRET_KEYS") || env("SUPABASE_SERVICE_ROLE_KEY");
const TOKEN = env("TG_BOT_TOKEN");
const SECRET = env("TG_WEBHOOK_SECRET");
const TG = env("TG_API") || "https://api.telegram.org";
const HIVE = env("HIVE_URL") || "https://mel-hive.com/app.html#/chats";
const BUCKET = "lc-media";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "content-type": "application/json" } });
const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

// ---------- Supabase ----------
const svcHeaders = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` };
async function rpc(name, args, jwt) {
  const r = await fetch(`${SB}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(jwt ? { apikey: ANON, Authorization: `Bearer ${jwt}` } : svcHeaders) },
    body: JSON.stringify(args || {}),
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${name}: ${r.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
async function rest(path, init = {}) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { ...init, headers: { "content-type": "application/json", ...svcHeaders, ...(init.headers || {}) } });
  const t = await r.text();
  if (!r.ok) throw new Error(`${path}: ${r.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
async function upload(path, bytes, mime) {
  const r = await fetch(`${SB}/storage/v1/object/${BUCKET}/${path}`, {
    method: "POST", headers: { ...svcHeaders, "content-type": mime || "application/octet-stream", "x-upsert": "true" }, body: bytes,
  });
  if (!r.ok) throw new Error(`upload ${r.status} ${await r.text()}`);
}
async function download(path) {
  const r = await fetch(`${SB}/storage/v1/object/${BUCKET}/${path}`, { headers: svcHeaders });
  if (!r.ok) throw new Error(`download ${r.status}`);
  return await r.blob();
}
async function userId(jwt) {
  const r = await fetch(`${SB}/auth/v1/user`, { headers: { apikey: ANON, Authorization: `Bearer ${jwt}` } });
  if (!r.ok) return null;
  return (await r.json())?.id || null;
}

// ---------- Telegram ----------
async function tg(method, body) {
  const isForm = body instanceof FormData;
  const r = await fetch(`${TG}/bot${TOKEN}/${method}`, {
    method: "POST", headers: isForm ? {} : { "content-type": "application/json" }, body: isForm ? body : JSON.stringify(body),
  });
  const o = await r.json().catch(() => ({}));
  if (!o.ok) throw new Error(`${method}: ${o.description || r.status}`);
  return o.result;
}
const say = (chat_id, text, extra = {}) => tg("sendMessage", { chat_id, text, parse_mode: "HTML", disable_web_page_preview: true, ...extra });

function mediaOf(m) {
  if (m.photo?.length) { const p = m.photo[m.photo.length - 1]; return { kind: "photo", id: p.file_id, name: `photo-${m.message_id}.jpg`, mime: "image/jpeg" }; }
  if (m.voice) return { kind: "voice", id: m.voice.file_id, name: `voice-${m.message_id}.ogg`, mime: m.voice.mime_type || "audio/ogg" };
  if (m.audio) return { kind: "audio", id: m.audio.file_id, name: m.audio.file_name || `audio-${m.message_id}.mp3`, mime: m.audio.mime_type || "audio/mpeg" };
  if (m.video) return { kind: "video", id: m.video.file_id, name: m.video.file_name || `video-${m.message_id}.mp4`, mime: m.video.mime_type || "video/mp4" };
  if (m.video_note) return { kind: "video", id: m.video_note.file_id, name: `video-${m.message_id}.mp4`, mime: "video/mp4" };
  if (m.document) return { kind: "document", id: m.document.file_id, name: m.document.file_name || `file-${m.message_id}`, mime: m.document.mime_type || "application/octet-stream" };
  return null;
}
const safe = (n) => String(n).replace(/[^\w.\-]+/g, "_").slice(-80);

// ---------- Nudges: a short Telegram message to people who don't have Hive open ----------
async function nudges() {
  const alerts = await rest("lc_alerts?nudged=is.false&select=id,member_id,body&order=id&limit=200");
  if (!alerts?.length) return 0;
  const ids = [...new Set(alerts.map((a) => a.member_id))];
  const inList = `(${ids.join(",")})`;
  const people = await rest(`lc_people?member_id=in.${inList}&select=member_id,tg_chat_id`);
  const seen = await rest(`member_presence?member_id=in.${inList}&select=member_id,last_seen`);
  const tgOf = Object.fromEntries(people.map((p) => [p.member_id, p.tg_chat_id]));
  const lastOf = Object.fromEntries(seen.map((p) => [p.member_id, Date.parse(p.last_seen)]));
  let sent = 0;
  for (const mid of ids) {
    const mine = alerts.filter((a) => a.member_id === mid);
    const online = lastOf[mid] && Date.now() - lastOf[mid] < 3 * 60 * 1000;
    if (tgOf[mid] && !online) {
      const lines = mine.slice(-5).map((a) => "• " + esc(a.body)).join("\n");
      const more = mine.length > 5 ? `\n… and ${mine.length - 5} more` : "";
      try {
        await say(tgOf[mid], `💬 <b>Hive · Lead chats</b>\n${lines}${more}`, { reply_markup: { inline_keyboard: [[{ text: "Open Hive", url: HIVE }]] } });
        sent++;
      } catch (e) { console.error("nudge", e.message); }
    }
    await rest(`lc_alerts?id=in.(${mine.map((a) => a.id).join(",")})`, { method: "PATCH", body: JSON.stringify({ nudged: true }), headers: { Prefer: "return=minimal" } });
  }
  return sent;
}

// ---------- Agent's profile photo (small copy, checked at most once a week) ----------
async function refreshPhoto(leadId, tgUser) {
  try {
    const [l] = await rest(`lc_leads?id=eq.${leadId}&select=photo_checked_at`);
    if (l?.photo_checked_at && Date.now() - Date.parse(l.photo_checked_at) < 7 * 86400000) return;
    const ph = await tg("getUserProfilePhotos", { user_id: tgUser, limit: 1 });
    let path = null;
    const sizes = ph?.photos?.[0];
    if (sizes?.length) {
      const small = sizes.find((x) => x.width >= 150) || sizes[0];
      const f = await tg("getFile", { file_id: small.file_id });
      const r = await fetch(`${TG}/file/bot${TOKEN}/${f.file_path}`);
      path = `${leadId}/avatar.jpg`;
      await upload(path, new Uint8Array(await r.arrayBuffer()), "image/jpeg");
    }
    await rest(`lc_leads?id=eq.${leadId}`, { method: "PATCH", body: JSON.stringify({ photo_path: path, photo_checked_at: new Date().toISOString() }), headers: { Prefer: "return=minimal" } });
  } catch (e) { console.error("photo", e.message); }   // hidden by privacy settings, or v23 not run yet: initials are shown
}

// ---------- Telegram → Hive ----------
async function onCountry(cq) {
  const id = Number(String(cq.data || "").replace(/^c:/, "")) || 0;
  const res = await rpc("lc_choose_country", { p_tg_user: cq.from.id, p_country: id });
  await tg("answerCallbackQuery", { callback_query_id: cq.id }).catch(() => {});
  if (!res) return;
  const chosen = (cq.message?.reply_markup?.inline_keyboard || []).flat().find((b) => b.callback_data === cq.data)?.text;
  if (cq.message) await tg("editMessageText", { chat_id: cq.message.chat.id, message_id: cq.message.message_id, text: `${cq.message.text || ""}\n\n✅ ${chosen || res.country || "Other"}` }).catch(() => {});
  const sent = await say(cq.from.id, esc(res.after));
  await rpc("lc_store_out", { p_lead: res.lead_id, p_author: null, p_kind: "text", p_body: res.after, p_media_path: null, p_media_name: null, p_media_mime: null, p_tg_msg: sent.message_id });
  await nudges();
}

async function onUpdate(u) {
  if (u.callback_query?.data?.startsWith("c:")) return onCountry(u.callback_query);
  const m = u.message;
  if (!m || m.chat?.type !== "private" || m.from?.is_bot) return;
  const text = m.text ?? m.caption ?? (m.sticker ? m.sticker.emoji || "🙂" : null);
  const start = m.text?.match(/^\/start(?:\s+(\S{1,64}))?/);
  const med = mediaOf(m);
  const kind = med ? med.kind : m.sticker ? "sticker" : m.text != null ? "text" : "other";
  const res = await rpc("lc_inbound", {
    p_tg_user: m.from.id, p_tg_chat: m.chat.id, p_username: m.from.username ?? null, p_first: m.from.first_name ?? null,
    p_last: m.from.last_name ?? null, p_lang: m.from.language_code ?? null, p_start: start ? start[1] ?? null : null,
    p_kind: kind, p_body: text, p_media_path: null, p_media_name: med?.name ?? null, p_media_mime: med?.mime ?? null, p_tg_msg: m.message_id,
  });
  if ("linked" in res) {
    await say(m.chat.id, res.linked
      ? `✅ Your Telegram is now linked to Hive${res.name ? ` as <b>${esc(res.name)}</b>` : ""}.\nWhen a lead writes to you and Hive is closed, you will get a short message here.`
      : "This link is not valid any more. Open Hive → Lead chats → My settings and press the link again.");
    return;
  }
  if (res.staff) { await say(m.chat.id, "This chat is for your Hive notifications. Please answer leads in Hive."); return; }
  const photo = res.lead_id ? refreshPhoto(res.lead_id, m.from.id) : null;

  if (med && res.message_id) {
    try {
      const f = await tg("getFile", { file_id: med.id });
      const r = await fetch(`${TG}/file/bot${TOKEN}/${f.file_path}`);
      const path = `${res.lead_id}/${res.message_id}-${safe(med.name)}`;
      await upload(path, new Uint8Array(await r.arrayBuffer()), med.mime);
      await rest(`lc_messages?id=eq.${res.message_id}`, { method: "PATCH", body: JSON.stringify({ media_path: path }), headers: { Prefer: "return=minimal" } });
    } catch (e) {
      console.error("media", e.message);   // e.g. over Telegram's 20 MB limit for bots: the message stays, without the file
      await rest(`lc_messages?id=eq.${res.message_id}`, { method: "PATCH", body: JSON.stringify({ body: (text ? text + "\n" : "") + "(file too large to show in Hive)" }), headers: { Prefer: "return=minimal" } });
    }
  }
  for (const auto of [res.welcome, res.away]) {
    if (!auto) continue;
    const sent = await say(m.chat.id, esc(auto));
    await rpc("lc_store_out", { p_lead: res.lead_id, p_author: null, p_kind: "text", p_body: auto, p_media_path: null, p_media_name: null, p_media_mime: null, p_tg_msg: sent.message_id });
  }
  if (Array.isArray(res.ask_country) && res.ask_country.length) {   // country buttons, two per row
    const btn = res.ask_country.map((c) => ({ text: String(c.label).slice(0, 40), callback_data: `c:${c.id}` }));
    const rows = []; for (let i = 0; i < btn.length; i += 2) rows.push(btn.slice(i, i + 2));
    const q = res.country_q || "Which country are you from? 👇";
    const sent = await say(m.chat.id, esc(q), { reply_markup: { inline_keyboard: rows } });
    await rpc("lc_store_out", { p_lead: res.lead_id, p_author: null, p_kind: "text", p_body: q, p_media_path: null, p_media_name: null, p_media_mime: null, p_tg_msg: sent.message_id });
  }
  await nudges();
  await photo;
}

// ---------- Hive → Telegram ----------
const SENDERS = { photo: ["sendPhoto", "photo"], voice: ["sendVoice", "voice"], audio: ["sendAudio", "audio"], video: ["sendVideo", "video"] };
async function onSend(jwt, b) {
  const uid = await userId(jwt);
  if (!uid) return json({ error: "Please sign in again" }, 401);
  const can = await rpc("lc_can_reply", { p_lead: b.lead_id }, jwt);
  if (!can) return json({ error: "You can only answer your own leads" }, 403);
  const sign = `<b>${esc(can.name)}</b>`;
  const text = String(b.text || "").trim().slice(0, 3500);
  const files = Array.isArray(b.files) ? b.files.slice(0, 10) : [];
  if (!text && !files.length) return json({ error: "Nothing to send" }, 400);
  const out = [];
  if (files.length) {
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (!String(f.path || "").startsWith(`${b.lead_id}/`)) return json({ error: "Bad file" }, 400);
      const [method, field] = SENDERS[f.kind] || ["sendDocument", "document"];
      const fd = new FormData();
      fd.append("chat_id", String(can.tg_chat_id));
      fd.append(field, await download(f.path), safe(f.name || "file"));
      const cap = i === 0 ? (text ? `${sign}\n${esc(text)}` : sign) : "";
      if (cap) { fd.append("caption", cap); fd.append("parse_mode", "HTML"); }
      const sent = await tg(method, fd);
      out.push(await rpc("lc_store_out", { p_lead: b.lead_id, p_author: uid, p_kind: SENDERS[f.kind] ? f.kind : "document", p_body: i === 0 ? text || null : null,
        p_media_path: f.path, p_media_name: f.name || null, p_media_mime: f.mime || null, p_tg_msg: sent.message_id }));
    }
  } else {
    const sent = await say(can.tg_chat_id, `${sign}\n${esc(text)}`);
    out.push(await rpc("lc_store_out", { p_lead: b.lead_id, p_author: uid, p_kind: "text", p_body: text, p_media_path: null, p_media_name: null, p_media_mime: null, p_tg_msg: sent.message_id }));
  }
  return json({ ok: true, ids: out });
}

async function onSetup(jwt) {
  const me = await rpc("lc_me", {}, jwt);
  if (me?.level !== "control") return json({ error: "Only Lead chats control can connect the bot" }, 403);
  if (!TOKEN || !SECRET) return json({ error: "Add the TG_BOT_TOKEN and TG_WEBHOOK_SECRET secrets first" }, 400);
  const bot = await tg("getMe", {});
  await tg("setWebhook", { url: `${SB}/functions/v1/lead-bot/webhook`, secret_token: SECRET, allowed_updates: ["message", "callback_query"], drop_pending_updates: false });
  await rpc("lc_save_settings", { p_cfg: { bot_username: bot.username } }, jwt);
  return json({ ok: true, bot: bot.username });
}

// ---------- Router ----------
export async function handle(req) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const path = new URL(req.url).pathname.replace(/\/+$/, "");
  try {
    if (path.endsWith("/webhook")) {
      if (!SECRET || req.headers.get("x-telegram-bot-api-secret-token") !== SECRET) return new Response("forbidden", { status: 403 });
      await onUpdate(await req.json());
      return new Response("ok");                      // always ok, so Telegram doesn't resend
    }
    if (path.endsWith("/tick")) return json({ nudged: await nudges() });   // only sends nudges that are already due: safe to call any time
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!jwt) return json({ error: "Please sign in" }, 401);
    if (path.endsWith("/send")) return await onSend(jwt, await req.json());
    if (path.endsWith("/setup")) return await onSetup(jwt);
    return json({ error: "Not found" }, 404);
  } catch (e) {
    console.error(e);
    if (path.endsWith("/webhook")) return new Response("ok");
    return json({ error: String(e.message || e).slice(0, 300) }, 500);
  }
}

if (typeof Deno !== "undefined" && Deno.serve && !Deno.env.get("LC_NO_SERVE")) Deno.serve(handle);
