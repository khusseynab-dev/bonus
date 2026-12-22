// Lead chats add-on: shared state, chat alerts (separate from the 🔔 announcements bell) and the chat sound.
import { db, state } from "./core.js";

export async function loadLc() {
  try { const { data, error } = await db.rpc("lc_me"); state.lc = error ? null : data; } catch { state.lc = null; }
  return state.lc;
}
export const lcLevel = () => state.lc?.level || null;
export const lcControl = () => lcLevel() === "control";
export const lcManagesAny = () => ["control", "group_lead"].includes(lcLevel());
export const LEVELS = { control: "Full control", see_all: "See everything (read-only)", group_lead: "Group lead", manager: "Sales manager" };
export const STEPS = [["new", "New"], ["contacted", "Contacted"], ["interested", "Interested"], ["registered", "Registered"], ["first_deposit", "First deposit"], ["lost", "Lost"]];
export const STEP_LABEL = Object.fromEntries(STEPS);

// ---------- Chat sound: a short "pop", different from the announcement chime ----------
let ctx = null;
const unlock = () => { try { ctx ||= new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === "suspended") ctx.resume(); } catch {} };
["pointerdown", "keydown"].forEach((ev) => document.addEventListener(ev, unlock, { passive: true }));
export const chatSoundOn = () => localStorage.getItem("hive-chat-sound") !== "off";
export const setChatSound = (on) => localStorage.setItem("hive-chat-sound", on ? "on" : "off");
export function pop() {
  unlock();
  if (!ctx || ctx.state !== "running") return false;
  const t0 = ctx.currentTime;
  [[620, 0], [930, 0.07]].forEach(([f, d]) => {
    const o = ctx.createOscillator(), g = ctx.createGain(), t = t0 + d;
    o.type = "triangle"; o.frequency.setValueAtTime(f, t);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.2);
  });
  return true;
}

// ---------- Chat alerts ----------
export const alertsState = { list: [], unread: 0 };
let heardMax = Number(localStorage.getItem("hive-lc-heard") || 0);
let timer = null;
export async function pollAlerts() {
  if (!state.lc) return;
  const { data, error } = await db.from("lc_alerts").select("id,kind,lead_id,body,created_at,read_at").order("id", { ascending: false }).limit(150);
  if (error) return;
  alertsState.list = data;
  alertsState.unread = data.filter((a) => !a.read_at).length;
  const n = document.getElementById("lcN");
  if (n) { n.textContent = alertsState.unread > 99 ? "99+" : alertsState.unread; n.classList.toggle("hidden", !alertsState.unread); }
  document.title = alertsState.unread ? `(${alertsState.unread}) Hive` : "Hive";
  const newest = data.find((a) => !a.read_at)?.id || 0;
  if (newest > heardMax) {
    if (!chatSoundOn() || pop()) { heardMax = newest; localStorage.setItem("hive-lc-heard", String(newest)); }   // sound not allowed yet: try at the next check
  }
  window.dispatchEvent(new CustomEvent("lc-alerts"));
}
export function startLc() {
  if (!state.lc) return;
  const loop = () => { clearTimeout(timer); timer = setTimeout(async () => { await pollAlerts(); loop(); }, document.hidden ? 30000 : 8000); };
  pollAlerts(); loop();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { pollAlerts(); loop(); } });
}
