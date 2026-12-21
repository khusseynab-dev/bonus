// Christmas look (seasonal). Everything festive lives in this file and in the "xmas" CSS block.
// To remove it for good: delete this file, its import in app.js / settings.js / home.js, and the CSS block.
// Setting "christmas" in app_settings: "auto" (15 Dec – 7 Jan), "on" or "off".
import { db } from "./core.js";

export const XMAS_FROM = "12-15", XMAS_TO = "01-07";
let mode = "auto", timer = null;

export function inSeason(d = new Date()) {
  const md = String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  return md >= XMAS_FROM || md <= XMAS_TO;
}
export const xmasMode = () => mode;
export const xmasOn = () => mode === "on" || (mode === "auto" && inSeason());

export async function loadXmas() {
  try {
    const { data, error } = await db.from("app_settings").select("value").eq("key", "christmas").maybeSingle();
    if (!error && data?.value) mode = data.value;
  } catch { /* table not there yet: stay on auto */ }
  applyXmas();
}

export async function setXmas(v) {
  const { error } = await db.from("app_settings").upsert({ key: "christmas", value: v, updated_at: new Date().toISOString() });
  if (error) throw error;
  mode = v; applyXmas();
}

export function applyXmas() {
  const on = xmasOn();
  document.body.classList.toggle("xmas", on);
  const brand = document.querySelector(".brand");
  let hat = document.querySelector(".xmas-hat"), lights = document.querySelector(".xmas-lights"), snow = document.querySelector(".xmas-snow");
  if (!on) { hat?.remove(); lights?.remove(); snow?.remove(); if (timer) cancelAnimationFrame(timer); timer = null; return; }
  if (brand && !hat) {
    brand.style.position = "relative";
    brand.insertAdjacentHTML("afterbegin", `<svg class="xmas-hat" viewBox="0 0 40 32" aria-hidden="true">
      <path d="M6 24 C10 10 20 2 30 6 C34 8 36 14 36 18 L30 14 C26 12 22 16 20 24 Z" fill="#d62c2c"/>
      <rect x="2" y="22" width="26" height="7" rx="3.5" fill="#fff"/><circle cx="36" cy="19" r="3.6" fill="#fff"/></svg>`);
  }
  if (brand && !lights) {
    const cols = ["#ff4d4d", "#f5b301", "#3ddc84", "#4da3ff"];
    brand.insertAdjacentHTML("afterend", `<div class="xmas-lights" aria-hidden="true">${Array.from({ length: 14 }, (_, i) => `<i style="--c:${cols[i % 4]};--d:${(i % 4) * 0.35}s"></i>`).join("")}</div>`);
  }
  if (!snow) startSnow();
}

function startSnow() {
  const c = document.createElement("canvas");
  c.className = "xmas-snow"; c.setAttribute("aria-hidden", "true");
  document.body.appendChild(c);
  const x = c.getContext("2d"), slow = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0.4 : 1;   // gentler when the computer asks for less motion
  let W, H, flakes;
  const size = () => { W = c.width = innerWidth; H = c.height = innerHeight; };
  size(); addEventListener("resize", size);
  flakes = Array.from({ length: Math.min(110, Math.round(innerWidth / 14)) }, () => ({ x: Math.random() * W, y: Math.random() * H, r: 1.2 + Math.random() * 2.6, s: (0.3 + Math.random() * 0.8) * slow, w: Math.random() * 6.28 }));
  const tick = () => {
    if (!document.body.contains(c)) return;
    if (!document.hidden) {
      x.clearRect(0, 0, W, H);
      x.fillStyle = document.documentElement.dataset.theme === "light" ? "rgba(120,150,190,.7)" : "rgba(255,255,255,.9)";
      for (const f of flakes) {
        f.y += f.s; f.w += 0.01; f.x += Math.sin(f.w) * 0.3;
        if (f.y > H + 4) { f.y = -4; f.x = Math.random() * W; }
        x.beginPath(); x.arc(f.x, f.y, f.r, 0, 6.28); x.fill();
      }
    }
    timer = requestAnimationFrame(tick);
  };
  tick();
}
