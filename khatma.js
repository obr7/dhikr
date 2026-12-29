// ذِكر · khatma: a full reading of the Quran, a few pages every day.
// Part 1 is pure logic (no DOM, no clock), tested in tests/khatma.test.mjs.
// Part 2 draws #screen-khatma and opens the reader (Quran.openRange).
"use strict";

// ================= Part 1: logic =================
const KhatmaLogic = (() => {
  const PAGES = 604;
  const END = PAGES + 1; // value of `next` when everything is read
  const DAY_MS = 86400000;

  // ---------- Days are keys like "2026-12-29". UTC is used so that DST never matters. ----------
  const toUTC = (key) => { const [y, m, d] = key.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  const addDays = (key, n) => new Date(toUTC(key) + n * DAY_MS).toISOString().slice(0, 10);
  const daysBetween = (from, to) => Math.round((toUTC(to) - toUTC(from)) / DAY_MS);

  // Read a whole number typed with 123, ١٢٣ or ۱۲۳. Returns null when it is not between min and max.
  function parseNum(text, min, max) {
    const s = String(text ?? "").trim()
      .replace(/[٠-٩]/g, (c) => c.charCodeAt(0) - 0x660)
      .replace(/[۰-۹]/g, (c) => c.charCodeAt(0) - 0x6f0);
    if (!/^\d{1,6}$/.test(s)) return null;
    const n = Number(s);
    return n >= min && n <= max ? n : null;
  }

  // goal: { type: "daily", perDay } or { type: "deadline", endDay }
  const goalFields = (goal) => ({
    type: goal.type,
    perDay: goal.type === "daily" ? goal.perDay : null,
    endDay: goal.type === "deadline" ? goal.endDay : null,
  });

  function create({ id, start, now, ...goal }) {
    return { id, ...goalFields(goal), next: start, startPage: start, status: "active", log: {}, createdAt: now, updatedAt: now, finishedAt: null };
  }

  // What to read on `day`.
  // count = pages still to read that day (from..to), read = pages already read that day.
  // late = the deadline has passed: all the rest is due.
  function plan(k, day) {
    const left = END - k.next;
    const read = k.log[day] || 0;
    let share = k.perDay;
    let daysLeft = null;
    let late = false;
    if (k.type === "deadline") {
      daysLeft = daysBetween(day, k.endDay) + 1; // today counts
      late = daysLeft < 1 && left > 0;
      // Pages left when the day started, spread over the days left
      share = daysLeft < 1 ? left + read : Math.ceil((left + read) / daysLeft);
    }
    const count = Math.min(left, Math.max(0, share - read));
    return { from: k.next, to: k.next + count - 1, count, read, share, left, daysLeft, late, percent: Math.floor(((PAGES - left) / PAGES) * 100) };
  }

  // Pages for "one more share" after today's share is done
  function extra(k, day) {
    const count = Math.min(END - k.next, Math.max(1, plan(k, day).share));
    return { from: k.next, to: k.next + count - 1, count };
  }

  // The day it is expected to end, if every share is read from `day` on
  function finishDay(k, day) {
    const p = plan(k, day);
    if (p.late) return day;
    const rest = p.left - p.count; // after today
    const days = rest === 0 ? 0 : k.type === "daily" ? Math.ceil(rest / k.perDay) : Math.min(rest, p.daysLeft - 1);
    return addDays(day, days);
  }

  // Everything up to and including `page` is read now.
  function markRead(k, page, day, now) {
    const n = Math.min(page, PAGES) + 1 - k.next;
    if (n <= 0) return k;
    const out = { ...k, next: k.next + n, log: { ...k.log, [day]: (k.log[day] || 0) + n }, updatedAt: now };
    return out.next === END ? { ...out, status: "done", finishedAt: now } : out;
  }

  // Change the goal and/or the next page (start = null keeps the page).
  // Going back also takes pages off today's log, so a tick made by mistake can be undone.
  function edit(k, { start = null, day, now, ...goal }) {
    const out = { ...k, ...goalFields(goal), updatedAt: now };
    if (start === null || start === k.next) return out;
    out.next = start;
    out.startPage = Math.min(k.startPage, start);
    if (start < k.next && k.log[day]) {
      const read = Math.max(0, k.log[day] - (k.next - start));
      out.log = { ...k.log };
      if (read) out.log[day] = read;
      else delete out.log[day];
    }
    return out;
  }

  const setEndDay = (k, endDay, now) => ({ ...k, endDay, updatedAt: now });
  const pause = (k, now) => ({ ...k, status: "paused", updatedAt: now });
  const complete = (k, now) => ({ ...k, next: END, status: "done", finishedAt: now, updatedAt: now });
  // A deleted khatma leaves this small mark; without it the sync would bring it back.
  const remove = (k, now) => ({ id: k.id, status: "deleted", updatedAt: now });

  // Put k in the map as the active one; any other active khatma is paused. Returns a new map.
  function activate(map, k, now) {
    const out = { ...map };
    for (const o of Object.values(map)) if (o.id !== k.id && o.status === "active") out[o.id] = pause(o, now);
    out[k.id] = { ...k, status: "active", updatedAt: now };
    return out;
  }

  // The last 7 days, oldest first
  const week = (k, day) => [6, 5, 4, 3, 2, 1, 0].map((n) => ({ day: addDays(day, -n), read: (k.log[addDays(day, -n)] || 0) > 0 }));

  return { PAGES, END, addDays, daysBetween, parseNum, create, plan, extra, finishDay, markRead, edit, setEndDay, pause, complete, remove, activate, week };
})();
if (typeof module !== "undefined") module.exports = KhatmaLogic;

// ================= Part 2: screens =================
if (typeof window !== "undefined") (() => {
  const L = KhatmaLogic;
  const PER_DAY = [1, 2, 4, 5, 10, 20];
  const DAYS = [7, 15, 30];
  const CHECK = `<svg class="check" viewBox="0 0 120 120"><circle cx="60" cy="60" r="50"/><path d="M38 62l15 15 30-32"/></svg>`;

  let box = null;         // #screen-khatma
  let quran = null;       // data of quran.json, once loaded
  let view = "home";      // "home" | "form" | "finish"
  let form = null;        // values of the setup form
  let menuOpen = false;   // the options under the khatma
  let confirming = null;  // "delete" | "complete": which option waits for a yes
  let finishedId = null;  // khatma shown on the finish screen
  let extraOn = false;    // reading more after today's share
  let reading = null;     // { id, next } while the reader is open for the khatma
  let shownDay = null;    // the day on screen, to notice a new day

  // ---------- Small helpers ----------
  const App = () => window.DhikrApp;
  const num = (n) => App().num(n);
  const today = () => App().dayKey(new Date());
  const now = () => new Date().toISOString();
  const el = (id) => document.getElementById(id);
  const onScreen = () => !box.hidden;

  // Arabic plurals: صفحة، صفحتين، ٣ صفحات، ١١ صفحة
  function plural(n, one, two, few) {
    if (n === 1) return one;
    if (n === 2) return two;
    const r = n % 100;
    return `${num(n)} ${r >= 3 && r <= 10 ? few : one}`;
  }
  const pagesText = (n) => plural(n, "صفحة", "صفحتين", "صفحات");
  const daysText = (n) => plural(n, "يوم", "يومين", "أيام");
  const span = (r) => (r.from === r.to ? num(r.from) : `${num(r.from)}–${num(r.to)}`);
  const spanText = (r) => (r.from === r.to ? "صفحة " : "صفحات ") + span(r);

  function dateText(day, weekday = false) {
    const [y, m, d] = day.split("-").map(Number);
    const opts = { day: "numeric", month: "long" };
    if (weekday) opts.weekday = "long";
    if (y !== Number(today().slice(0, 4))) opts.year = "numeric";
    return new Intl.DateTimeFormat("ar-EG", opts).format(new Date(y, m - 1, d, 12));
  }
  const weekdayName = (day) => {
    const [y, m, d] = day.split("-").map(Number);
    return ["أحد", "اثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة", "سبت"][new Date(y, m - 1, d, 12).getDay()];
  };

  // "البقرة" or "البقرة – آل عمران"; empty until the Quran data is loaded
  function surahText(r) {
    if (!quran) return "";
    const a = Quran.surahAt(r.from).name;
    const b = Quran.surahAt(r.to).name;
    return App().esc(a === b ? a : `${a} – ${b}`);
  }

  // ---------- Khatmas in the store ----------
  const all = () => Object.values(QuranStore.get().khatmas);
  const byNewest = (key) => (a, b) => ((b[key] || "") > (a[key] || "") ? 1 : -1);
  const active = () => all().filter((k) => k.status === "active").sort(byNewest("createdAt"))[0] || null;
  const pausedList = () => all().filter((k) => k.status === "paused").sort(byNewest("updatedAt"));
  const doneList = () => all().filter((k) => k.status === "done").sort(byNewest("finishedAt"));
  const current = () => active() || pausedList()[0] || null; // the one on the khatma home
  const put = (k) => QuranStore.update((s) => { s.khatmas[k.id] = k; });
  const activate = (k) => QuranStore.update((s) => { s.khatmas = L.activate(s.khatmas, k, now()); });
  const finishedToday = () => doneList().some((k) => App().dayKey(new Date(k.finishedAt)) === today());

  // ---------- Setup and edit form ----------
  // k = the khatma to edit, or null for a new one
  function newForm(k) {
    const f = { id: k?.id || null, dirty: false, type: k?.type || "daily", per: 2, perText: "", days: 30, daysText: "", where: "start", page: "", surah: 1, juz: 1, was: null };
    if (!k) return f;
    f.was = k.next;
    f.where = "page";
    f.page = String(num(k.next));
    if (k.perDay) {
      f.per = PER_DAY.includes(k.perDay) ? k.perDay : 0; // 0 = custom number
      if (!f.per) f.perText = String(num(k.perDay));
    }
    if (k.endDay) {
      const days = Math.max(1, L.plan(k, today()).daysLeft);
      f.days = DAYS.includes(days) ? days : 0;
      if (!f.days) f.daysText = String(num(days));
    }
    return f;
  }

  // Check the form. Returns { start, goal } or { error }.
  function readForm() {
    const f = form;
    const goal = { type: f.type };
    if (f.type === "daily") {
      goal.perDay = f.per || L.parseNum(f.perText, 1, L.PAGES);
      if (!goal.perDay) return { error: `اكتب عدد الصفحات، من ${num(1)} لـ${num(604)}` };
    } else {
      const days = f.days || L.parseNum(f.daysText, 1, 1000);
      if (!days) return { error: `اكتب عدد الأيام، من ١ لـ١٠٠٠` };
      goal.endDay = L.addDays(today(), days - 1); // today is the first day
    }
    let start = 1;
    if (f.where === "page") start = L.parseNum(f.page, 1, L.PAGES);
    if (f.where === "surah") start = quran?.surahs[f.surah - 1].page;
    if (f.where === "juz") start = quran?.juz[f.juz - 1];
    if (!start) return { error: f.where === "page" ? `اكتب رقم الصفحة، من ${num(1)} لـ${num(604)}` : "لحظة، بحمّل السور…" };
    return { start, goal };
  }

  // The khatma as it would be after saving
  function formResult(r) {
    const old = QuranStore.get().khatmas[form.id];
    if (!old || old.status === "deleted") return L.create({ id: form.id || "preview", start: r.start, now: now(), ...r.goal });
    // Change the page only if the user changed it: another device may have moved on meanwhile
    return L.edit(old, { start: r.start === form.was ? null : r.start, day: today(), now: now(), ...r.goal });
  }

  const chip = (key, value, label) => `<button type="button" class="kh-chip" data-set="${key}" data-v="${value}">${label}</button>`;
  const input = (key, label) =>
    `<input class="field kh-num" id="kh-${key}" data-input="${key}" inputmode="numeric" autocomplete="off" maxlength="6" placeholder="${label}" aria-label="${label}">`;

  function drawForm() {
    view = "form";
    const editing = !!form.id;
    const surahs = (quran?.surahs || []).map((s) => `<option value="${s.n}">${num(s.n)}. ${App().esc(s.name)}</option>`).join("");
    const juz = (quran?.juz || []).map((_, i) => `<option value="${i + 1}">الجزء ${num(i + 1)}</option>`).join("");
    box.innerHTML = `<div class="kh">
      <h2 class="kh-title">${editing ? "عدّل الختمة" : "ختمة جديدة"}</h2>
      ${!editing && active() ? `<p class="kh-note">ختمتك الحالية بتتوقف وبتضل محفوظة.</p>` : ""}
      <div class="kh-types">
        <button type="button" class="kh-type" data-set="type" data-v="daily"><b>ورد يومي</b><small>كم صفحة كل يوم، بدون موعد</small></button>
        <button type="button" class="kh-type" data-set="type" data-v="deadline"><b>ختمة بموعد</b><small>بنقسمها على الأيام، مثل رمضان</small></button>
      </div>
      <div class="kh-group" data-for="daily">
        <span class="pref-label">كم صفحة باليوم؟</span>
        <div class="kh-chips">${PER_DAY.map((n) => chip("per", n, num(n))).join("")}${chip("per", 0, "غيره")}</div>
        ${input("perText", "عدد الصفحات")}
      </div>
      <div class="kh-group" data-for="deadline">
        <span class="pref-label">بكم يوم بدك تختم؟</span>
        <div class="kh-chips">${DAYS.map((n) => chip("days", n, daysText(n))).join("")}${chip("days", 0, "غيره")}</div>
        ${input("daysText", "عدد الأيام")}
      </div>
      <div class="kh-group">
        <span class="pref-label">وين وصلت؟</span>
        <div class="kh-chips">${chip("where", "start", "من البداية")}${chip("where", "page", "صفحة")}${chip("where", "surah", "سورة")}${chip("where", "juz", "جزء")}</div>
        ${input("page", "الصفحة الجاي عليها الدور")}
        <select class="field" id="kh-surah" data-input="surah" aria-label="السورة">${surahs}</select>
        <select class="field" id="kh-juz" data-input="juz" aria-label="الجزء">${juz}</select>
      </div>
      <p class="kh-preview" id="kh-preview" role="status"></p>
      <button type="button" class="primary-btn" id="kh-save" data-act="save">${editing ? "احفظ" : "ابدأ"}</button>
      ${current() ? `<button type="button" class="link-btn" data-act="cancel">إلغاء</button>` : pastHTML()}
    </div>`;
    box.querySelectorAll("[data-input]").forEach((i) => (i.value = form[i.dataset.input]));
    paintForm();
  }

  // Update the chosen chips, the fields shown and the preview, without redrawing (keeps the focus)
  function paintForm() {
    const f = form;
    box.querySelectorAll("[data-set]").forEach((b) => {
      const on = String(f[b.dataset.set]) === b.dataset.v;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on);
    });
    box.querySelectorAll("[data-for]").forEach((g) => (g.hidden = g.dataset.for !== f.type));
    el("kh-perText").hidden = f.per !== 0;
    el("kh-daysText").hidden = f.days !== 0;
    for (const w of ["page", "surah", "juz"]) el("kh-" + w).hidden = f.where !== w;

    const r = readForm();
    el("kh-save").disabled = !!r.error;
    el("kh-preview").classList.toggle("error", !!r.error);
    if (r.error) { el("kh-preview").textContent = r.error; return; }
    const day = today();
    const k = formResult(r);
    const p = L.plan(k, day);
    const share = p.count ? `اليوم: ${spanText(p)}` : "ورد اليوم تمام";
    el("kh-preview").innerHTML = `<b>${share}</b><span>بتختم ${dateText(L.finishDay(k, day), true)}</span>`;
  }

  function setField(key, value) {
    form[key] = typeof form[key] === "number" ? Number(value) : value;
    form.dirty = true;
    paintForm();
  }

  function saveForm() {
    const r = readForm();
    if (r.error) return;
    const k = formResult(r);
    if (k.id === "preview") k.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const old = QuranStore.get().khatmas[k.id];
    if (old && old.status !== "deleted") put(k); // editing: a paused khatma stays paused
    else activate(k);
    form = null;
    goHome();
  }

  // ---------- Khatma home ----------
  function cardHTML(k, p) {
    if (k.status === "paused") {
      return `<span class="kh-label">الختمة متوقفة</span>
        <p class="kh-pages">صفحة ${num(k.next)}</p>
        <p class="kh-surah">${surahText({ from: k.next, to: k.next })}</p>
        <button class="primary-btn" data-act="resume" data-id="${App().esc(k.id)}">كمّل الختمة</button>`;
    }
    if (p.late) {
      return `<span class="kh-label">وصل الموعد</span>
        <p class="kh-pages">باقي ${pagesText(p.left)}</p>
        <p class="kh-hint">كم يوم كمان بدك؟</p>
        <div class="kh-chips">${[3, 7, 15].map((n) => `<button class="kh-chip" data-act="extend" data-days="${n}">${daysText(n)}</button>`).join("")}</div>
        <button class="link-btn" data-act="read">اقرأ الباقي هسا</button>`;
    }
    if (!p.count) {
      const next = L.plan(k, L.addDays(shownDay, 1));
      return `<p class="kh-done">تم ورد اليوم ✓</p>
        <p class="kh-hint">بكرا ${spanText(next)}</p>
        <button class="link-btn" data-act="more">زيد كمان</button>`;
    }
    return `<span class="kh-label">${p.read ? "باقي من ورد اليوم" : "ورد اليوم"}</span>
      <p class="kh-pages">${spanText(p)}</p>
      <p class="kh-surah">${surahText(p)}</p>
      <button class="primary-btn" data-act="read">اقرأ وردك</button>
      <button class="link-btn" data-act="tick" data-to="${p.to}">قرأتها من المصحف</button>`;
  }

  function optionsHTML(k) {
    const ask = (what, text, yes) =>
      confirming === what
        ? `<div class="kh-ask"><p>${text}</p><div><button class="ghost-btn" data-act="yes-${what}">${yes}</button><button class="link-btn" data-act="no">لا، خليها</button></div></div>`
        : "";
    const row = (act, label) => `<button class="kh-row" data-act="${act}">${label}</button>`;
    return `<button class="link-btn kh-more" data-act="menu" aria-expanded="${menuOpen}">خيارات الختمة</button>
      <div class="kh-menu" ${menuOpen ? "" : "hidden"}>
        ${row("edit", k.type === "daily" ? "عدّل وين وصلت أو عدد الصفحات" : "عدّل وين وصلت أو الموعد")}
        ${k.status === "active" ? row("pause", "وقّفها مؤقتاً") : ""}
        ${ask("complete", "نسجّل إنك ختمت القرآن كامل؟", "آه، ختمت") || row("complete", "ختمتها كاملة")}
        ${row("new", "ابدأ ختمة جديدة")}
        ${ask("delete", "بتنحذف الختمة وتقدمها، وما بترجع.", "احذفها") || row("delete", "احذف الختمة")}
      </div>`;
  }

  function othersHTML(k) {
    const list = pausedList().filter((o) => o.id !== k.id);
    if (!list.length) return "";
    return `<h3 class="kh-sub">ختمات متوقفة</h3><div class="kh-list">${list
      .map((o) => `<div><span>${o.type === "daily" ? "ورد يومي" : "ختمة بموعد"} · صفحة ${num(o.next)}</span><button class="link-btn" data-act="resume" data-id="${App().esc(o.id)}">كمّلها</button></div>`)
      .join("")}</div>`;
  }

  const lengthOf = (k) => L.daysBetween(App().dayKey(new Date(k.createdAt)), App().dayKey(new Date(k.finishedAt))) + 1;
  function pastHTML() {
    const list = doneList();
    if (!list.length) return "";
    return `<h3 class="kh-sub">ختمات خلصت</h3><div class="kh-list">${list
      .map((k) => `<div><span>${dateText(App().dayKey(new Date(k.finishedAt)))}</span><small>${k.startPage === 1 ? daysText(lengthOf(k)) : ""}</small></div>`)
      .join("")}</div>`;
  }

  function drawHome() {
    const k = current();
    if (!k) { form = form && !form.id ? form : { ...newForm(null), auto: true }; return drawForm(); }
    view = "home";
    const p = L.plan(k, shownDay);
    const on = k.status === "active";
    let when = "";
    if (on && !p.late) {
      when = `بتختم ${dateText(L.finishDay(k, shownDay))}`;
      if (k.type === "deadline") when = `باقي ${daysText(p.daysLeft)} · ${when}`;
    }
    const strip = L.week(k, shownDay)
      .map((d) => `<span class="${d.read ? "read" : ""}${d.day === shownDay ? " today" : ""}" title="${dateText(d.day)}"><i></i>${weekdayName(d.day)}</span>`)
      .join("");
    box.innerHTML = `<div class="kh">
      <div class="kh-card">${cardHTML(k, p)}</div>
      <div class="kh-progress">
        <div class="kh-line"><span>${num(k.next - 1)} من ${num(L.PAGES)}</span><span>${num(p.percent)}٪</span></div>
        <div class="progress"><div class="progress-fill" style="width:${((k.next - 1) / L.PAGES) * 100}%"></div></div>
        <p class="kh-when">${when}</p>
      </div>
      ${on ? `<div class="kh-week" role="img" aria-label="آخر ٧ أيام: قرأت ${daysText(L.week(k, shownDay).filter((d) => d.read).length)}">${strip}</div>` : ""}
      ${optionsHTML(k)}
      ${othersHTML(k)}
      ${pastHTML()}
    </div>`;
  }

  function drawFinish() {
    view = "finish";
    const k = QuranStore.get().khatmas[finishedId];
    box.innerHTML = `<div class="finish-inner">${CHECK}
      <h2 class="finish-title">تقبّل الله</h2>
      <p class="finish-sub">ختمت القرآن${k.startPage === 1 ? ` بـ${daysText(lengthOf(k))}` : ""}</p>
      <div class="finish-actions">
        <button class="primary-btn" data-act="new">ابدأ ختمة جديدة</button>
        <button class="ghost-btn" data-act="app-home">الرئيسية</button>
      </div></div>`;
  }

  function draw() {
    shownDay = today();
    if (view === "form" && form) drawForm();
    else if (view === "finish" && QuranStore.get().khatmas[finishedId]?.status === "done") drawFinish();
    else drawHome();
  }

  function goHome() {
    view = "home";
    menuOpen = false;
    confirming = null;
    draw();
    box.scrollTop = 0;
  }

  // Save pages as read, then show the result (the finish screen after page 604)
  function record(k, page) {
    const out = L.markRead(k, page, today(), now());
    if (out === k) return;
    put(out);
    App().click();
    App().buzz(25);
    if (out.status === "done") showFinish(out.id);
  }
  function showFinish(id) { finishedId = id; view = "finish"; menuOpen = false; confirming = null; }

  // ---------- Buttons ----------
  function act(b) {
    const k = current();
    const what = b.dataset.act;
    if (what === "save") return saveForm();
    if (what === "cancel") { form = null; return goHome(); }
    if (what === "app-home") { location.hash = "home"; return; }
    if (what === "new") { form = newForm(null); drawForm(); box.scrollTop = 0; return; }
    if (!k) return goHome();
    if (what === "read") { location.hash = "wird"; return; }
    if (what === "more") { extraOn = true; location.hash = "wird"; return; }
    if (what === "edit") { form = newForm(k); drawForm(); box.scrollTop = 0; return; }
    if (what === "resume") { activate(QuranStore.get().khatmas[b.dataset.id]); return goHome(); }
    if (what === "pause") { put(L.pause(k, now())); return goHome(); }
    if (what === "extend") { put(L.setEndDay(k, L.addDays(today(), Number(b.dataset.days) - 1), now())); return goHome(); }
    if (what === "yes-delete") { put(L.remove(k, now())); return goHome(); }

    if (what === "tick") { record(k, Number(b.dataset.to)); menuOpen = false; }
    else if (what === "yes-complete") { put(L.complete(k, now())); showFinish(k.id); }
    else if (what === "menu") { menuOpen = !menuOpen; confirming = null; }
    else if (what === "delete" || what === "complete") confirming = what;
    else if (what === "no") confirming = null;
    draw();
    if (what === "menu" && menuOpen) box.querySelector(".kh-menu").scrollIntoView({ block: "nearest" });
    else if (confirming) box.querySelector(".kh-ask").scrollIntoView({ block: "nearest" });
  }

  // ---------- Used by app.js ----------
  // #khatma
  function open() {
    const opened = box.hidden;
    App().show("khatma", "الختمة");
    if (opened) box.scrollTop = 0;
    // The app may call this again after a sync: a form the user opened or started to fill stays as it is.
    // The automatic form of an empty app gives way when a khatma arrives from the account.
    if (view === "form" && form) {
      if (form.dirty || !form.auto) { shownDay = today(); return paintForm(); }
      if (current()) view = "home";
    }
    draw();
  }

  // The page reached inside today's share, kept on this device only,
  // so leaving the reader before finishing does not lose the place.
  const PLACE_KEY = "dhikr.wird.v1";
  function placeIn(k, range) {
    try {
      const p = JSON.parse(localStorage.getItem(PLACE_KEY));
      if (p?.id === k.id && p.page > range.from && p.page <= range.to) return p.page;
    } catch { /* nothing saved */ }
    return range.from;
  }
  function savePlace(k, page) {
    try { localStorage.setItem(PLACE_KEY, JSON.stringify({ id: k.id, page })); } catch { /* private mode: ignore */ }
  }

  // The back button while the form is open over a khatma: act like "إلغاء". Returns true if used.
  function back() {
    if (!onScreen() || view !== "form" || !current()) return false;
    form = null;
    goHome();
    return true;
  }

  // #wird
  function read() {
    const k = active();
    const day = today();
    const range = k && (extraOn ? L.extra(k, day) : L.plan(k, day));
    // Called again while the reader is open (after a sync): leave the reader where it is
    if (reading && k && reading.id === k.id && reading.next === k.next && document.body.dataset.screen === "page") return;
    reading = null;
    if (!range?.count) { location.replace("#khatma"); return; }
    reading = { id: k.id, next: k.next };
    const save = (page) => {
      const fresh = QuranStore.get().khatmas[k.id]; // it may have changed while reading
      if (fresh?.status === "active") record(fresh, page);
      location.replace("#khatma");
    };
    Quran.openRange({ from: range.from, to: range.to, page: placeIn(k, range), title: "ورد اليوم", doneLabel: "تم ✓",
      onPage: (page) => savePlace(k, page), onDone: save, onStop: save });
  }

  function doneToday() {
    const k = active();
    return k ? L.plan(k, today()).count === 0 : finishedToday();
  }

  // Short text for the card on the home screen
  function summary() {
    const k = active();
    if (k) {
      const p = L.plan(k, today());
      if (p.late) return `باقي ${pagesText(p.left)}`;
      return p.count ? `وردك: ${span(p)}` : "تم ورد اليوم ✓";
    }
    if (finishedToday()) return "ختمت القرآن ✓";
    return pausedList().length ? "متوقفة" : "ابدأ ختمة";
  }

  // The day changes at 4 AM, maybe while the app is open
  function checkDay() {
    if (document.hidden || shownDay === null || shownDay === today()) return;
    shownDay = today();
    if (!onScreen()) { if (document.body.dataset.screen === "home") App().refresh(); }
    else if (view === "form") paintForm();
    else draw();
  }

  function init() {
    box = el("screen-khatma");
    shownDay = today();
    box.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (b?.dataset.act) act(b);
      else if (b?.dataset.set) {
        setField(b.dataset.set, b.dataset.v);
        // "غيره" and "صفحة" show an empty field: go to it
        const field = { per: "kh-perText", days: "kh-daysText", page: "kh-page" }[b.dataset.v === "page" ? "page" : b.dataset.v === "0" ? b.dataset.set : ""];
        if (field) el(field).focus();
      }
    });
    box.addEventListener("input", (e) => { if (e.target.dataset.input) setField(e.target.dataset.input, e.target.value); });
    box.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("input")) saveForm(); });

    QuranStore.subscribe((_, source) => {
      if (source !== "remote" || !onScreen()) return;
      open();
    });
    addEventListener("hashchange", () => {
      const h = location.hash.replace(/^#\/?/, "");
      if (h !== "wird") { reading = null; extraOn = false; }
      if (h !== "wird" && h !== "khatma") { // left the khatma: next time start from its home
        view = "home"; menuOpen = false; confirming = null;
        if (form?.id || !form?.dirty) form = null;
      }
    });
    document.addEventListener("visibilitychange", checkDay);
    setInterval(checkDay, 60000); // a pinned window on the PC never becomes hidden

    // Names of the surahs. The khatma works without them; they appear once loaded.
    Quran.load().then((data) => {
      quran = data;
      if (!onScreen() || view === "finish") return;
      if (view === "form") {
        const active = document.activeElement?.id;
        drawForm();
        if (active) el(active)?.focus();
      } else draw();
    }).catch(() => {});
  }

  window.Khatma = { init, summary, doneToday, open, read, back, logic: L };
})();
