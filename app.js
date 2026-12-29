// ذِكر · morning and evening adhkar counter
// Plain JavaScript, no framework. Progress is saved in localStorage; sync.js
// sends it to the account (Supabase) when signed in.

"use strict";

const DAY_START_HOUR = 4; // the "day" changes at 4 AM, so late evening adhkar count for the previous day
const STORE_KEY = "dhikr.progress.v1";
const SETTINGS_KEY = "dhikr.settings.v1";
const PERIOD_NAME = { morning: "أذكار الصباح", evening: "أذكار المساء" };
const COMPACT_SIZE = 340;           // compact window: a square of this many (logical) pixels
const NORMAL_SIZE = { w: 400, h: 640 };

const $ = (id) => document.getElementById(id);
const num = (n) => new Intl.NumberFormat("ar-EG").format(n);
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let ADHKAR = [];           // all adhkar from data/adhkar.json
let list = [];             // adhkar of the current session
let period = null;         // "morning" | "evening"
let state = null;          // { index, counts[], sub{}, status } for the current session
let calMonth = new Date(); // month shown in the calendar

// ---------- Storage helpers ----------
const load = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const save = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: ignore */ }
};

const settings = Object.assign(
  { theme: null, sound: true, soundType: "click", view: "card", mode: "normal", fontSize: "m" },
  load(SETTINGS_KEY, {})
);
const saveSettings = () => save(SETTINGS_KEY, settings);
const progress = load(STORE_KEY, {}); // { "2026-12-09": { morning: {...}, evening: {...} } }

// Small bridge used by sync.js (sign-in and sync)
window.DhikrApp = {
  progress,
  saveProgress: () => save(STORE_KEY, progress),
  refresh: () => { if (!inSession()) route(); },
  onChange: null,
  // For quran.js and khatma.js
  num, esc,
  dayKey: (date) => dayKey(date),
  show: (name, title) => show(name, title),
  isCompact: () => isCompact(),
  click: () => click(),
  buzz: (ms) => buzz(ms),
};
const DhikrApp = window.DhikrApp;

// ---------- Where we run: desktop app (Tauri), PC browser, or phone ----------
const T = window.__TAURI__;
const IS_TAURI = !!T;                                                   // Windows app or Android app
const IS_DESKTOP = IS_TAURI && !/Android|iPhone|iPad/i.test(navigator.userAgent); // Windows app only
const wideScreen = matchMedia("(min-width: 700px) and (hover: hover) and (pointer: fine)");
const canCompact = () => IS_DESKTOP || wideScreen.matches;
const isCompact = () => settings.mode === "compact" && canCompact();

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

// Compact mode: a long dhikr shows only its first sentence.
function firstSentence(t) {
  const MAX = 110;
  const stop = t.slice(12).search(/[.؛!؟]/);
  let s = stop === -1 ? t : t.slice(0, stop + 12 + 1);
  if (s.length > MAX) {
    const cut = s.slice(0, MAX).search(/[،,]\s[^،,]*$/);
    s = s.slice(0, cut > 40 ? cut : s.slice(0, MAX).lastIndexOf(" "));
  }
  s = s.replace(/[\s.،,؛]+$/, "");
  return s.length < t.replace(/[\s.]+$/, "").length ? s + " …" : s;
}

// ---------- Counting (the three Quls keep one counter per surah) ----------
function subOf(i) {
  state.sub = state.sub || {};
  if (!state.sub[i]) state.sub[i] = list[i].suras.map(() => Math.min(state.counts[i], list[i].count));
  return state.sub[i];
}
const isDone = (i) => state.counts[i] >= list[i].count;
const allDone = () => list.every((_, i) => isDone(i));

// Add one to dhikr i. For the Quls, s is the surah (0, 1, 2) or undefined for all three.
function addCount(i, s) {
  const a = list[i];
  if (isDone(i)) return false;
  if (a.suras) {
    const sub = subOf(i);
    let changed = false;
    sub.forEach((c, k) => {
      if ((s === undefined || s === k) && c < a.count) { sub[k] = c + 1; changed = true; }
    });
    if (!changed) return false;
    state.counts[i] = Math.min(...sub); // the dhikr is complete only when all three are
  } else state.counts[i] += 1;
  return true;
}
function fill(i) {
  state.counts[i] = list[i].count;
  if (list[i].suras) subOf(i).fill(list[i].count);
}
function fraction(i) {
  const a = list[i];
  if (!a.suras) return Math.min(1, state.counts[i] / a.count);
  const sub = subOf(i);
  return sub.reduce((t, c) => t + Math.min(c, a.count), 0) / (a.count * sub.length);
}
// The next unfinished dhikr after `from`, going round to the start; -1 if none.
function nextOpen(from) {
  for (let k = 1; k <= list.length; k++) {
    const j = (from + k) % list.length;
    if (!isDone(j)) return j;
  }
  return -1;
}

// ---------- Theme ----------
function applyTheme() {
  const systemDark = matchMedia("(prefers-color-scheme: dark)").matches;
  const theme = settings.theme || (systemDark ? "dark" : "light");
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#0e1311" : "#f7f7f4";
  $("menu-theme-label").textContent = theme === "dark" ? "الوضع النهاري" : "الوضع الليلي";
}
// Adhkar text size: one scale used by the card and the list (style.css --fz)
const FONT_SCALE = { s: 0.85, m: 1, l: 1.15, xl: 1.3 };
function applyFontSize() {
  document.documentElement.style.setProperty("--fz", FONT_SCALE[settings.fontSize] || 1);
}
function applySound() {
  document.body.classList.toggle("muted", !settings.sound);
  $("menu-sound-label").textContent = settings.sound ? "إطفاء الصوت" : "تشغيل الصوت";
}

// ---------- Tap sounds (made with Web Audio, no files) ----------
let audio = null;
let noise = null;
function audioCtx() {
  audio = audio || new (window.AudioContext || window.webkitAudioContext)();
  if (audio.state === "suspended") audio.resume();
  if (!noise) {
    const len = Math.floor(audio.sampleRate * 0.25);
    noise = audio.createBuffer(1, len, audio.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }
  return audio;
}
function envelope(g, t, peak, attack, decay) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}
// A short burst of filtered noise (the "click" part of a sound)
function noiseHit(t, type, freq, q, peak, decay) {
  const src = audio.createBufferSource();
  src.buffer = noise;
  const f = audio.createBiquadFilter();
  f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = audio.createGain();
  envelope(g, t, peak, 0.001, decay);
  src.connect(f).connect(g).connect(audio.destination);
  src.start(t, Math.random() * 0.15);
  src.stop(t + decay + 0.03);
}
// A short tone, optionally gliding from f0 to f1
function tone(t, f0, f1, peak, decay, type = "sine") {
  const o = audio.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + decay);
  const g = audio.createGain();
  envelope(g, t, peak, 0.002, decay);
  o.connect(g).connect(audio.destination);
  o.start(t);
  o.stop(t + decay + 0.03);
}
const SOUNDS = {
  // Plain soft click
  click: (t) => tone(t, 1100, 600, 0.18, 0.065),
  // Mechanical keyboard: switch click, keycap body, bottom-out thock, small release rattle
  keys: (t) => {
    const r = 1 + (Math.random() - 0.5) * 0.08;
    noiseHit(t, "bandpass", 3800 * r, 1.2, 0.35, 0.012);
    noiseHit(t, "lowpass", 900 * r, 0.7, 0.5, 0.035);
    tone(t, 190 * r, 110, 0.22, 0.04);
    noiseHit(t + 0.045, "bandpass", 2500 * r, 2, 0.08, 0.015);
  },
  // Misbaha: a hard bead hits the next one, then a lighter second touch
  beads: (t) => {
    const r = 1 + (Math.random() - 0.5) * 0.12;
    tone(t, 3100 * r, 2900 * r, 0.12, 0.035, "triangle");
    noiseHit(t, "bandpass", 5200 * r, 6, 0.4, 0.018);
    tone(t + 0.03, 3400 * r, 3200 * r, 0.06, 0.03, "triangle");
    noiseHit(t + 0.03, "bandpass", 5600 * r, 6, 0.18, 0.014);
  },
};
function click() {
  if (!settings.sound) return;
  try {
    audioCtx();
    (SOUNDS[settings.soundType] || SOUNDS.click)(audio.currentTime + 0.005);
  } catch { /* no audio: ignore */ }
}
function buzz(ms) {
  if (navigator.vibrate) navigator.vibrate(ms);
}

// ---------- Screens and routing (#morning, #evening, #calendar, empty = home) ----------
const screens = ["home", "counter", "list", "finish", "calendar", "mushaf", "page", "khatma"];
let backTo = "home"; // where the back button goes from this screen
const visible = (name) => !$("screen-" + name).hidden;
const inSession = () => visible("counter") || visible("list");

function show(name, title) {
  screens.forEach((s) => ($("screen-" + s).hidden = s !== name));
  $("btn-back").hidden = name === "home";
  $("brand").textContent =
    name === "counter" || name === "list" || name === "finish" ? PERIOD_NAME[period] : name === "calendar" ? "الجدول" : title || "ذِكر";
  const session = name === "counter" || name === "list";
  $("btn-view").hidden = !session;
  $("menu-view").hidden = !session;
  document.body.classList.toggle("view-list", settings.view === "list");
  $("menu-view-label").textContent = settings.view === "list" ? "عرض ذكر ذكر" : "عرض القائمة";
  document.body.dataset.screen = name;
  closeMenu();
}

function route() {
  const h = location.hash.replace(/^#\/?/, "");
  if (h === "morning" || h === "evening") openSession(h);
  else if (h === "calendar") openCalendar();
  else if (h === "mushaf") Quran.openIndex();                          // free reading: index, search, bookmarks
  else if (/^page\/\d+$/.test(h)) Quran.openPage(Number(h.slice(5)));   // free reading: one page
  else if (h === "khatma") Khatma.open();                              // khatma home or setup
  else if (h === "wird") Khatma.read();                                // reading today's pages
  else openHome();
  backTo = h.startsWith("page/") ? "mushaf" : h === "wird" ? "khatma" : "home";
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
  $("state-khatma").textContent = Khatma.summary();
  $("state-khatma").classList.toggle("done", Khatma.doneToday());
  $("state-mushaf").textContent = Quran.summary();
  show("home");
}

// ---------- Session ----------
function openSession(p) {
  period = p;
  list = sessionList(p);
  const key = dayKey();
  progress[key] = progress[key] || {};
  const fresh = () => ({ index: 0, counts: list.map(() => 0), sub: {}, status: "started" });
  state = progress[key][p] || fresh();
  // If the adhkar list changed since this was saved, start the session again.
  if (state.counts.length !== list.length) state = fresh();
  if (state.status === "finished") return showFinish(false);
  showSession();
}

// Show the session in the chosen view (one dhikr at a time, or the list)
function showSession() {
  painted = "";
  if (settings.view === "list") {
    show("list");
    renderList();
  } else {
    show("counter");
    render(false);
  }
}

function persist() {
  const key = dayKey();
  state.updatedAt = new Date().toISOString();
  progress[key] = progress[key] || {};
  progress[key][period] = state;
  save(STORE_KEY, progress);
  DhikrApp.onChange?.(key, period); // sync.js sends it to the account, if signed in
}

// When every dhikr is done: mark the session finished and show the end screen.
function finishIfAll() {
  if (!allDone() || state.status === "finished") return false;
  state.status = "finished";
  state.finishedAt = new Date().toISOString();
  persist();
  showFinish(true);
  return true;
}

function updateProgress() {
  const finished = list.filter((_, i) => isDone(i)).length;
  const w = (finished / list.length) * 100 + "%";
  $("progress-fill").style.width = w;
  $("list-progress-fill").style.width = w;
}

// ---------- Card view: one dhikr at a time ----------
function lengthClass(t) {
  if (isCompact()) return t.length < 45 ? "c-s" : "c-m";
  if (t.length < 60) return "";
  if (t.length < 150) return "len-m";
  if (t.length < 320) return "len-l";
  return "len-xl";
}

function surasHTML(i) {
  const a = list[i];
  const sub = subOf(i);
  const compact = isCompact();
  return a.suras
    .map((s, k) => {
      const c = Math.min(sub[k], a.count);
      const body = compact ? "" : `<span class="sura-basmala">بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ</span>﴿${s.first}﴾ …`;
      return `<span class="sura${c >= a.count ? " done" : ""}" data-s="${k}"><span class="sura-name">${s.name}<b class="sura-count">${num(c)}/${num(a.count)}</b></span>${body}</span>`;
    })
    .join("");
}

let painted = ""; // which dhikr the card shows now, so taps don't reset the scroll
function render(animate, dir = 1) {
  const i = state.index;
  const a = list[i];
  const target = a.count;
  const done = Math.min(state.counts[i], target);
  const text = textOf(a, period);
  const key = `${period}|${i}|${isCompact()}`;

  const paint = () => {
    const el = $("dhikr-text");
    if (a.suras) {
      el.innerHTML = surasHTML(i);
      el.className = "dhikr quls " + (isCompact() ? "c-m" : "len-m");
    } else if (key !== painted) {
      el.textContent = isCompact() ? firstSentence(text) : text;
      el.className = "dhikr " + lengthClass(isCompact() ? firstSentence(text) : text);
    }
    if (key !== painted) $("tap-area").scrollTop = 0;
    painted = key;
  };
  if (animate) {
    const card = $("card");
    card.classList.toggle("back", dir < 0);
    card.classList.add("leaving");
    setTimeout(() => {
      paint();
      card.classList.remove("leaving");
      card.classList.add("entering");
      requestAnimationFrame(() => requestAnimationFrame(() => card.classList.remove("entering")));
    }, 240);
  } else paint();

  $("count").textContent = num(done);
  $("left").textContent = isDone(i) ? "اكتمل" : `تبقّى ${num(target - done)} من ${num(target)}`;
  $("ring-fill").style.strokeDashoffset = 326.7 * (1 - fraction(i));
  $("position").textContent = `${num(i + 1)} / ${num(list.length)}`;
  $("btn-prev").disabled = i === 0;
  $("btn-next").disabled = i === list.length - 1;
  updateProgress();
}

function tap(x, y, s) {
  if (!state || state.status === "finished" || advancing) return;
  const i = state.index;
  if (!addCount(i, s)) return;
  click();
  buzz(8);
  ripple(x, y);

  const c = $("count");
  c.classList.remove("bump");
  void c.offsetWidth; // restart the animation
  c.classList.add("bump");

  persist();
  render(false);
  if (isDone(i)) completeCurrent();
}

// "تم ✓": complete the current dhikr at once (all three surahs for the Quls)
function markDone() {
  if (!state || state.status === "finished" || advancing) return;
  fill(state.index);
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
    if (finishIfAll()) return;
    state.index = nextOpen(state.index);
    persist();
    render(true);
  }, 420);
}

// Previous / next arrows (and the arrow keys)
function go(delta) {
  if (!state || advancing || !visible("counter")) return;
  const i = Math.max(0, Math.min(list.length - 1, state.index + delta));
  if (i === state.index) return;
  state.index = i;
  persist();
  render(true, delta);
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

// ---------- List view: all adhkar as equal boxes ----------
function countLabel(i) {
  const a = list[i];
  return isDone(i) ? "تمّ ✓" : `${num(Math.min(state.counts[i], a.count))} / ${num(a.count)}`;
}

function itemHTML(a, i) {
  const text = esc(textOf(a, period));
  let body;
  if (a.suras) {
    const sub = subOf(i);
    const chips = a.suras
      .map((s, k) => {
        const c = Math.min(sub[k], a.count);
        return `<button class="item-sura${c >= a.count ? " done" : ""}" data-s="${k}">${s.name.replace("سورة ", "")}<b>${num(c)}/${num(a.count)}</b></button>`;
      })
      .join("");
    body = `<div class="item-suras">${chips}</div><p class="item-text item-full">${text}</p>`;
  } else body = `<p class="item-text">${text}</p>`;
  return `<div class="item${isDone(i) ? " done" : ""}${a.suras ? " quls" : ""}" data-i="${i}">
    <div class="item-head"><span class="item-num">${num(i + 1)}</span><span class="item-count">${countLabel(i)}</span>
    <button class="item-arrow" aria-label="عرض الذكر كامل"><svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></button></div>
    <div class="item-body">${body}</div></div>`;
}

function renderList() {
  const box = $("list");
  box.innerHTML = list.map(itemHTML).join("");
  updateProgress();
  requestAnimationFrame(() => {
    markOverflow();
    box.children[state.index]?.scrollIntoView({ block: "center" });
  });
}

// Hide the arrow on boxes whose whole text already fits
function markOverflow() {
  document.querySelectorAll(".item:not(.quls):not(.open)").forEach((item) => {
    const p = item.querySelector(".item-text");
    item.classList.toggle("fits", p.scrollHeight <= p.clientHeight + 2);
  });
}

function updateItem(i) {
  const item = $("list").children[i];
  if (!item) return;
  item.classList.toggle("done", isDone(i));
  item.querySelector(".item-count").textContent = countLabel(i);
  if (list[i].suras) {
    const a = list[i];
    item.querySelectorAll(".item-sura").forEach((b, k) => {
      const c = Math.min(subOf(i)[k], a.count);
      b.classList.toggle("done", c >= a.count);
      b.querySelector("b").textContent = `${num(c)}/${num(a.count)}`;
    });
  }
}

function listTap(i, s, item) {
  if (!state || state.status === "finished") return;
  state.index = i;
  if (!addCount(i, s)) return;
  click();
  buzz(8);
  item.classList.remove("bump");
  void item.offsetWidth;
  item.classList.add("bump");
  persist();
  updateItem(i);
  updateProgress();
  if (isDone(i)) {
    buzz(25);
    if (allDone()) setTimeout(finishIfAll, 500);
  }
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
  state = { index: 0, counts: list.map(() => 0), sub: {}, status: "started", finishedBefore: true };
  persist();
  showSession();
}

// ---------- Calendar ----------
const WEEKDAYS = ["سبت", "أحد", "اثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة"];

function dotState(s) {
  if (!s) return null;
  if (s.status === "finished" || s.finishedBefore) return "full";
  return s.counts?.some((c) => c > 0) || Object.values(s.sub || {}).some((v) => v.some((c) => c > 0)) ? "faded" : null;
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

// ---------- Appearance and settings ----------
function syncPrefs() {
  const value = {
    theme: settings.theme || "auto",
    soundType: settings.sound ? settings.soundType : "off",
    fontSize: settings.fontSize,
    view: settings.view,
    mode: isCompact() ? "compact" : "normal",
  };
  document.querySelectorAll(".seg[data-key]").forEach((seg) =>
    seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === value[seg.dataset.key]))
  );
  $("pref-mode").hidden = !canCompact();
  $("btn-mode").hidden = !canCompact();
}

function setPref(key, v) {
  if (key === "theme") {
    settings.theme = v === "auto" ? null : v;
    applyTheme();
  } else if (key === "soundType") {
    settings.sound = v !== "off";
    if (v !== "off") settings.soundType = v;
    applySound();
    click(); // let the user hear the choice
  } else if (key === "fontSize") {
    settings.fontSize = v;
    applyFontSize();
    if (visible("list")) requestAnimationFrame(markOverflow);
  } else if (key === "view") {
    settings.view = v;
    if (inSession()) showSession();
  } else if (key === "mode") {
    setMode(v);
  }
  saveSettings();
  syncPrefs();
}

function toggleView() {
  setPref("view", settings.view === "list" ? "card" : "list");
}

// ---------- Normal and compact mode ----------
function applyMode() {
  document.body.classList.toggle("compact", isCompact());
  syncPrefs();
  if (visible("counter")) { painted = ""; render(false); }
  if (visible("list")) requestAnimationFrame(markOverflow);
  Quran.onLayout(); // the page size depends on the mode
}

async function setMode(v) {
  const before = isCompact();
  settings.mode = v;
  saveSettings();
  applyMode();
  if (IS_DESKTOP && before !== isCompact()) await resizeWindow(isCompact());
}

// Desktop app: the compact mode is a small square window
async function resizeWindow(compact) {
  try {
    const win = T.window.getCurrentWindow();
    const { LogicalSize } = T.dpi;
    if (compact) {
      const size = (await win.innerSize()).toLogical(await win.scaleFactor());
      settings.normalSize = { w: Math.round(size.width), h: Math.round(size.height) };
      saveSettings();
      await win.setSize(new LogicalSize(COMPACT_SIZE, COMPACT_SIZE));
    } else {
      const n = settings.normalSize || NORMAL_SIZE;
      await win.setSize(new LogicalSize(Math.max(n.w, 360), Math.max(n.h, 520)));
    }
  } catch { /* old permissions or no window: ignore */ }
}

// ---------- Compact-mode menu ----------
function openMenu() { $("menu").hidden = false; $("btn-menu").classList.add("on"); }
function closeMenu() { $("menu").hidden = true; $("btn-menu").classList.remove("on"); }

function menuAction(act) {
  closeMenu();
  if (act === "view") toggleView();
  else if (act === "calendar") location.hash = "calendar";
  else if (act === "sound") { settings.sound = !settings.sound; saveSettings(); applySound(); syncPrefs(); click(); }
  else if (act === "theme") setPref("theme", document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  else if (act === "prefs") openSheet("sheet-prefs");
  else if (act === "account") openSheet("sheet-account");
}

function openSheet(id) {
  closeMenu();
  if (id === "sheet-prefs") syncPrefs();
  $(id).hidden = false;
}
const anySheetOpen = () => !$("sheet-prefs").hidden || !$("sheet-account").hidden;

// ---------- Events ----------
function bind() {
  document.querySelectorAll(".choice").forEach((b) =>
    b.addEventListener("click", () => (location.hash = b.dataset.period || b.dataset.go))
  );
  $("tap-area").addEventListener("click", (e) => {
    const s = e.target.closest(".sura")?.dataset.s;
    tap(e.clientX, e.clientY, s === undefined ? undefined : Number(s));
  });
  $("btn-done").addEventListener("click", markDone);
  $("btn-prev").addEventListener("click", () => go(-1));
  $("btn-next").addEventListener("click", () => go(1));
  $("list").addEventListener("click", (e) => {
    const item = e.target.closest(".item");
    if (!item) return;
    if (e.target.closest(".item-arrow")) {
      item.classList.toggle("open");
      if (!item.classList.contains("open")) markOverflow();
      return;
    }
    const chip = e.target.closest(".item-sura");
    listTap(Number(item.dataset.i), chip ? Number(chip.dataset.s) : undefined, item);
  });

  $("btn-back").addEventListener("click", () => { if (!Khatma.back()) location.hash = backTo; });
  $("btn-calendar").addEventListener("click", () => (location.hash = "calendar"));
  $("btn-view").addEventListener("click", toggleView);
  $("btn-to-calendar").addEventListener("click", () => (location.hash = "calendar"));
  $("btn-to-home").addEventListener("click", () => (location.hash = "home"));
  $("btn-restart").addEventListener("click", restart);
  $("cal-prev").addEventListener("click", () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1); drawCalendar(); });
  $("cal-next").addEventListener("click", () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1); drawCalendar(); });

  $("btn-mode").addEventListener("click", () => setPref("mode", isCompact() ? "normal" : "compact"));
  $("btn-menu").addEventListener("click", () => ($("menu").hidden ? openMenu() : closeMenu()));
  $("menu").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-act]");
    if (b) menuAction(b.dataset.act);
  });
  // While the menu is open, a click outside it only closes it (it must not count).
  document.addEventListener("click", (e) => {
    if ($("menu").hidden || e.target.closest("#menu, #btn-menu")) return;
    e.stopPropagation();
    e.preventDefault();
    closeMenu();
  }, true);

  $("btn-prefs").addEventListener("click", () => openSheet("sheet-prefs"));
  $("prefs-close").addEventListener("click", () => ($("sheet-prefs").hidden = true));
  document.querySelectorAll(".seg[data-key]").forEach((seg) =>
    seg.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (b) setPref(seg.dataset.key, b.dataset.v);
    })
  );

  $("btn-account").addEventListener("click", () => openSheet("sheet-account"));
  $("sheet-close").addEventListener("click", () => ($("sheet-account").hidden = true));
  for (const id of ["sheet-account", "sheet-prefs"]) {
    $(id).addEventListener("click", (e) => { if (e.target.id === id) e.currentTarget.hidden = true; });
  }

  // Keyboard on the PC: space or Enter counts; the arrow keys move between adhkar
  document.addEventListener("keydown", (e) => {
    if (anySheetOpen() || e.target.matches("input")) return;
    if (e.key === "Escape") return closeMenu();
    if (!visible("counter")) return;
    if (e.code === "Space" || e.key === "Enter") { e.preventDefault(); tap(); }
    else if (e.key === "ArrowLeft") go(1);   // right-to-left: left is forward
    else if (e.key === "ArrowRight") go(-1);
  });

  let resizeTimer = null;
  addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (visible("list")) markOverflow(); }, 150);
  });
  wideScreen.addEventListener("change", applyMode);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
  addEventListener("hashchange", route);
}

// ---------- Desktop app (Tauri) only ----------
function bindDesktop() {
  if (!IS_DESKTOP) return;
  document.body.classList.add("tauri");
  const win = T.window.getCurrentWindow();
  const invoke = T.core.invoke;

  // Pin: keep the window above all other windows
  const pin = $("btn-pin");
  pin.hidden = false;
  const setPin = (on) => { pin.classList.toggle("on", on); settings.pinned = on; saveSettings(); };
  win.setAlwaysOnTop(!!settings.pinned).then(() => setPin(!!settings.pinned)).catch(() => {});
  pin.addEventListener("click", async () => {
    const on = !(await win.isAlwaysOnTop());
    await win.setAlwaysOnTop(on);
    setPin(on);
  });

  // Start with Windows
  $("prefs-desktop").hidden = false;
  const box = $("toggle-autostart");
  invoke("plugin:autostart|is_enabled").then((on) => (box.checked = on)).catch(() => {});
  box.addEventListener("change", () =>
    invoke(box.checked ? "plugin:autostart|enable" : "plugin:autostart|disable").catch(() => (box.checked = !box.checked))
  );

  // Updates from the GitHub Release
  T.app?.getVersion?.().then((v) => { version = v; setUpdate(`النسخة ${v}`); }).catch(() => {});
  $("btn-update").addEventListener("click", () => (pendingUpdate ? installUpdate() : checkUpdate(true)));
  setTimeout(() => checkUpdate(false), 5000);
}

let version = "";
let pendingUpdate = null;
const setUpdate = (text) => ($("update-status").textContent = text);

async function checkUpdate(manual) {
  const updater = T?.updater;
  if (!updater) { if (manual) setUpdate("التحديث مش متاح بهالنسخة."); return; }
  if (manual) setUpdate("بفحص…");
  try {
    const up = await updater.check();
    if (!up) { if (manual) setUpdate(`عندك آخر نسخة${version ? ` (${version})` : ""} ✓`); return; }
    pendingUpdate = up;
    setUpdate(`في نسخة جديدة: ${up.version}`);
    $("btn-update").textContent = "نزّل وثبّت";
    document.body.classList.add("has-update");
  } catch {
    if (manual) setUpdate("ما قدرت أفحص هسا. تأكد من النت.");
  }
}

async function installUpdate() {
  const btn = $("btn-update");
  btn.disabled = true;
  let total = 0;
  let got = 0;
  try {
    setUpdate("بنزّل…");
    await pendingUpdate.downloadAndInstall((ev) => {
      if (ev.event === "Started") total = ev.data.contentLength || 0;
      else if (ev.event === "Progress") {
        got += ev.data.chunkLength;
        if (total) setUpdate(`بنزّل… ${num(Math.round((got / total) * 100))}٪`);
      } else if (ev.event === "Finished") setUpdate("بثبّت…");
    });
    await T.process?.relaunch();
  } catch {
    setUpdate("ما زبط التحديث. جرب كمان مرة.");
    btn.disabled = false;
  }
}

// ---------- Start ----------
async function start() {
  applyTheme();
  applySound();
  applyFontSize();
  document.body.classList.toggle("compact", isCompact());
  ADHKAR = window.ADHKAR_DATA || (await fetch("data/adhkar.json").then((r) => r.json()));
  Quran.init();
  Khatma.init();
  bind();
  bindDesktop();
  syncPrefs();
  route();
  if ("serviceWorker" in navigator && location.protocol === "https:" && !window.ADHKAR_DATA && !IS_TAURI) {
    // When a new version of the site takes over, reload once so it shows at once
    // (otherwise the old cached copy stays on screen until the app is opened again).
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!hadController || reloaded) return;
      reloaded = true;
      location.reload();
    });
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" })
      .then((reg) => {
        // Check for a new version whenever the app comes back to the screen.
        document.addEventListener("visibilitychange", () => { if (!document.hidden) reg.update().catch(() => {}); });
      })
      .catch(() => {});
  }
}
start();
