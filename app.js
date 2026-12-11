// ذِكر · morning and evening adhkar counter
// Plain JavaScript, no framework. Everything is saved in localStorage for now;
// Supabase sync comes in a later milestone (see the spec).

"use strict";

const DAY_START_HOUR = 4; // the "day" changes at 4 AM, so late evening adhkar count for the previous day
const STORE_KEY = "dhikr.progress.v1";
const SETTINGS_KEY = "dhikr.settings.v1";
const PERIOD_NAME = { morning: "أذكار الصباح", evening: "أذكار المساء" };

const $ = (id) => document.getElementById(id);
const num = (n) => new Intl.NumberFormat("ar-EG").format(n);

let ADHKAR = [];          // all adhkar from data/adhkar.json
let list = [];            // adhkar of the current session
let period = null;        // "morning" | "evening"
let state = null;         // { index, counts[], status } for the current session
let calMonth = new Date(); // month shown in the calendar

// ---------- Storage helpers ----------
const load = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const save = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: ignore */ }
};

const settings = load(SETTINGS_KEY, { theme: null, sound: true });
const progress = load(STORE_KEY, {}); // { "2026-12-09": { morning: {...}, evening: {...} } }

// Small bridge used by sync.js (sign-in and sync)
window.DhikrApp = {
  progress,
  saveProgress: () => save(STORE_KEY, progress),
  refresh: () => { if ($("screen-counter").hidden) route(); },
  onChange: null,
};
const DhikrApp = window.DhikrApp;

// The date key for "today", shifted so the day starts at 4 AM.
function dayKey(date = new Date()) {
  const d = new Date(date.getTime() - DAY_START_HOUR * 3600 * 1000);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function sessionList(p) {
  return ADHKAR.filter((a) => a.sessions.includes(p));
}
function textOf(a, p) {
  return p === "evening" && a.text_evening ? a.text_evening : a.text_morning;
}

// ---------- Theme and sound ----------
function applyTheme() {
  const systemDark = matchMedia("(prefers-color-scheme: dark)").matches;
  const theme = settings.theme || (systemDark ? "dark" : "light");
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#0e1311" : "#f7f7f4";
}
function applySound() {
  document.body.classList.toggle("muted", !settings.sound);
}

let audio = null;
function click() {
  if (!settings.sound) return;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const t = audio.currentTime;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(1100, t);
    osc.frequency.exponentialRampToValueAtTime(600, t + 0.05);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.18, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + 0.08);
  } catch { /* no audio: ignore */ }
}
function buzz(ms) {
  if (navigator.vibrate) navigator.vibrate(ms);
}

// ---------- Screens and routing (#morning, #evening, #calendar, empty = home) ----------
const screens = ["home", "counter", "finish", "calendar"];
function show(name) {
  screens.forEach((s) => ($("screen-" + s).hidden = s !== name));
  $("btn-back").hidden = name === "home";
  $("brand").textContent = name === "counter" || name === "finish" ? PERIOD_NAME[period] : name === "calendar" ? "الجدول" : "ذِكر";
}

function route() {
  const h = location.hash.replace(/^#\/?/, "");
  if (h === "morning" || h === "evening") openSession(h);
  else if (h === "calendar") openCalendar();
  else openHome();
}

// ---------- Home ----------
function openHome() {
  period = null;
  const today = progress[dayKey()] || {};
  for (const p of ["morning", "evening"]) {
    const el = $("state-" + p);
    const s = today[p];
    const total = sessionList(p).length;
    el.classList.toggle("done", s?.status === "finished");
    if (!s) el.textContent = `${num(total)} ذكر`;
    else if (s.status === "finished") el.textContent = "تمّت اليوم ✓";
    else el.textContent = `وصلت للذكر ${num(s.index + 1)} من ${num(total)}`;
  }
  show("home");
}

// ---------- Counter ----------
function openSession(p) {
  period = p;
  list = sessionList(p);
  const key = dayKey();
  progress[key] = progress[key] || {};
  state = progress[key][p] || { index: 0, counts: list.map(() => 0), status: "started" };
  // If the adhkar list changed since this was saved, start the session again.
  if (state.counts.length !== list.length) state = { index: 0, counts: list.map(() => 0), status: "started" };
  if (state.status === "finished") return showFinish(false);
  show("counter");
  render(false);
}

function persist() {
  const key = dayKey();
  state.updatedAt = new Date().toISOString();
  progress[key] = progress[key] || {};
  progress[key][period] = state;
  save(STORE_KEY, progress);
  DhikrApp.onChange?.(key, period); // sync.js sends it to the account, if signed in
}

function lengthClass(t) {
  if (t.length < 60) return "";
  if (t.length < 150) return "len-m";
  if (t.length < 320) return "len-l";
  return "len-xl";
}

function render(animate) {
  const a = list[state.index];
  const target = a.count;
  const done = state.counts[state.index];
  const text = textOf(a, period);

  const paint = () => {
    const el = $("dhikr-text");
    if (a.suras) {
      // Short form for the three Quls: name, bismillah, first ayah and "…"
      el.innerHTML = a.suras
        .map((s) => `<span class="sura"><span class="sura-name">${s.name}</span><span class="sura-basmala">بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ</span>﴿${s.first}﴾ …</span>`)
        .join("");
      el.className = "dhikr len-m";
    } else {
      el.textContent = text;
      el.className = "dhikr " + lengthClass(text);
    }
    $("tap-area").scrollTop = 0;
  };
  if (animate) {
    const card = $("card");
    card.classList.add("leaving");
    setTimeout(() => {
      paint();
      card.classList.remove("leaving");
      card.classList.add("entering");
      requestAnimationFrame(() => requestAnimationFrame(() => card.classList.remove("entering")));
    }, 260);
  } else paint();

  $("count").textContent = num(done);
  $("left").textContent = done >= target ? "اكتمل" : `تبقّى ${num(target - done)} من ${num(target)}`;
  $("ring-fill").style.strokeDashoffset = 326.7 * (1 - done / target);
  $("position").textContent = `${num(state.index + 1)} / ${num(list.length)}`;
  const finished = state.counts.filter((c, i) => c >= list[i].count).length;
  $("progress-fill").style.width = (finished / list.length) * 100 + "%";
}

function tap(x, y) {
  if (!state || state.status === "finished") return;
  const a = list[state.index];
  if (state.counts[state.index] >= a.count) return;

  state.counts[state.index] += 1;
  click();
  buzz(8);
  ripple(x, y);

  const c = $("count");
  c.classList.remove("bump");
  void c.offsetWidth; // restart the animation
  c.classList.add("bump");

  persist();
  render(false);
  if (state.counts[state.index] >= a.count) completeCurrent();
}

// "تم ✓": complete the current dhikr at once
function markDone() {
  if (!state || state.status === "finished") return;
  state.counts[state.index] = list[state.index].count;
  click();
  persist();
  render(false);
  completeCurrent();
}

let advancing = false;
function completeCurrent() {
  if (advancing) return;
  advancing = true;
  const ring = $("ring");
  ring.classList.remove("complete");
  void ring.offsetWidth;
  ring.classList.add("complete");
  buzz(25);
  setTimeout(() => {
    advancing = false;
    const next = state.counts.findIndex((c, i) => c < list[i].count);
    if (next === -1) {
      state.status = "finished";
      state.finishedAt = new Date().toISOString();
      persist();
      showFinish(true);
    } else {
      state.index = next;
      persist();
      render(true);
    }
  }, 420);
}

function ripple(x, y) {
  const area = $("tap-area");
  const r = area.getBoundingClientRect();
  const dot = document.createElement("span");
  dot.className = "ripple";
  dot.style.left = (x ?? r.width / 2 + r.left) - r.left + area.scrollLeft + "px";
  dot.style.top = (y ?? r.height / 2 + r.top) - r.top + area.scrollTop + "px";
  area.appendChild(dot);
  setTimeout(() => dot.remove(), 600);
}

// ---------- Finish ----------
function showFinish(fresh) {
  $("finish-sub").textContent = fresh ? `خلصت ${PERIOD_NAME[period]}` : `${PERIOD_NAME[period]} مقروءة اليوم`;
  show("finish");
  // restart the check animation each time
  const svg = document.querySelector(".check");
  svg.replaceWith(svg.cloneNode(true));
}

function restart() {
  // Reading again keeps today's full dot in the calendar (finishedBefore).
  state = { index: 0, counts: list.map(() => 0), status: "started", finishedBefore: true };
  persist();
  show("counter");
  render(false);
}

// ---------- Calendar ----------
const WEEKDAYS = ["سبت", "أحد", "اثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة"];

function dotState(s) {
  if (!s) return null;
  if (s.status === "finished" || s.finishedBefore) return "full";
  return s.counts?.some((c) => c > 0) ? "faded" : null;
}

function openCalendar() {
  show("calendar");
  drawCalendar();
}

function drawCalendar() {
  const y = calMonth.getFullYear();
  const m = calMonth.getMonth();
  $("cal-title").textContent = new Intl.DateTimeFormat("ar-EG", { month: "long", year: "numeric" }).format(calMonth);
  $("cal-weekdays").innerHTML = WEEKDAYS.map((d) => `<span>${d}</span>`).join("");

  const first = new Date(y, m, 1);
  const offset = (first.getDay() + 1) % 7; // weeks start on Saturday
  const days = new Date(y, m + 1, 0).getDate();
  const today = dayKey();
  let html = "";
  for (let i = 0; i < offset; i++) html += `<div class="day empty"></div>`;
  for (let d = 1; d <= days; d++) {
    const key = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const rec = progress[key] || {};
    const dots = ["morning", "evening"]
      .map((p) => {
        const st = dotState(rec[p]);
        return st ? `<i class="dot dot-${p}${st === "faded" ? " faded" : ""}"></i>` : "";
      })
      .join("");
    html += `<div class="day${key === today ? " today" : ""}" style="animation-delay:${d * 12}ms"><span>${num(d)}</span><span class="dots">${dots}</span></div>`;
  }
  $("cal-grid").innerHTML = html;
}

// ---------- Events ----------
function bind() {
  document.querySelectorAll(".choice").forEach((b) =>
    b.addEventListener("click", () => (location.hash = b.dataset.period))
  );
  $("tap-area").addEventListener("click", (e) => tap(e.clientX, e.clientY));
  $("btn-done").addEventListener("click", markDone);
  $("btn-back").addEventListener("click", () => (location.hash = "home"));
  $("btn-calendar").addEventListener("click", () => (location.hash = "calendar"));
  $("btn-to-calendar").addEventListener("click", () => (location.hash = "calendar"));
  $("btn-to-home").addEventListener("click", () => (location.hash = "home"));
  $("btn-restart").addEventListener("click", restart);
  $("cal-prev").addEventListener("click", () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1); drawCalendar(); });
  $("cal-next").addEventListener("click", () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1); drawCalendar(); });

  $("btn-sound").addEventListener("click", () => {
    settings.sound = !settings.sound;
    save(SETTINGS_KEY, settings);
    applySound();
    click();
  });
  $("btn-theme").addEventListener("click", () => {
    settings.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    save(SETTINGS_KEY, settings);
    applyTheme();
  });
  $("btn-account").addEventListener("click", () => ($("sheet-account").hidden = false));
  $("sheet-close").addEventListener("click", () => ($("sheet-account").hidden = true));
  $("sheet-account").addEventListener("click", (e) => { if (e.target.id === "sheet-account") e.currentTarget.hidden = true; });

  // Keyboard: space or Enter counts (useful on the PC)
  document.addEventListener("keydown", (e) => {
    if (!$("screen-counter").hidden && (e.code === "Space" || e.key === "Enter")) {
      e.preventDefault();
      tap();
    }
  });

  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
  addEventListener("hashchange", route);
}

// ---------- Desktop app (Tauri) only ----------
function bindDesktop() {
  const T = window.__TAURI__;
  if (!T) return;
  const win = T.window.getCurrentWindow();
  const invoke = T.core.invoke;

  // Pin: keep the window above all other windows
  const pin = $("btn-pin");
  pin.hidden = false;
  const setPin = (on) => { pin.classList.toggle("on", on); settings.pinned = on; save(SETTINGS_KEY, settings); };
  win.setAlwaysOnTop(!!settings.pinned).then(() => setPin(!!settings.pinned)).catch(() => {});
  pin.addEventListener("click", async () => {
    const on = !(await win.isAlwaysOnTop());
    await win.setAlwaysOnTop(on);
    setPin(on);
  });

  // Start with Windows
  $("desktop-settings").hidden = false;
  const box = $("toggle-autostart");
  invoke("plugin:autostart|is_enabled").then((on) => (box.checked = on)).catch(() => {});
  box.addEventListener("change", () =>
    invoke(box.checked ? "plugin:autostart|enable" : "plugin:autostart|disable").catch(() => (box.checked = !box.checked))
  );
}

// ---------- Start ----------
async function start() {
  applyTheme();
  applySound();
  ADHKAR = window.ADHKAR_DATA || (await fetch("data/adhkar.json").then((r) => r.json()));
  bind();
  bindDesktop();
  route();
  if ("serviceWorker" in navigator && location.protocol === "https:" && !window.ADHKAR_DATA && !window.__TAURI__) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}
start();
