// Notification sound (no audio file: a short chime made by the browser).
// On/off per browser: localStorage "hive-sound" ("off" = muted). Browsers only allow sound
// after the person has clicked once on the page, so the first click "unlocks" it.
let ctx = null;
const unlock = () => { try { ctx ||= new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === "suspended") ctx.resume(); } catch { /* no audio */ } };
["pointerdown", "keydown"].forEach((ev) => document.addEventListener(ev, unlock, { passive: true }));

export const soundOn = () => localStorage.getItem("hive-sound") !== "off";
export const setSound = (on) => localStorage.setItem("hive-sound", on ? "on" : "off");

export function chime(important = false) {
  if (!soundOn()) return true;
  unlock(); if (!ctx || ctx.state !== "running") return false;   // not allowed yet: try again at the next check
  const notes = important ? [784, 988, 1319] : [880, 1319];   // G5 B5 E6 / A5 E6
  const t0 = ctx.currentTime;
  notes.forEach((f, i) => {
    const o = ctx.createOscillator(), g = ctx.createGain(), t = t0 + i * 0.14;
    o.type = "sine"; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.5);
  });
  return true;
}

// each announcement rings once per browser
export function ringFor(unread) {
  const heard = new Set(JSON.parse(localStorage.getItem("hive-heard") || "[]"));
  const fresh = unread.filter((a) => !heard.has(a.id));
  if (!fresh.length) return;
  if (!chime(fresh.some((a) => a.important))) return;
  unread.forEach((a) => heard.add(a.id));
  localStorage.setItem("hive-heard", JSON.stringify([...heard].slice(-300)));
}
