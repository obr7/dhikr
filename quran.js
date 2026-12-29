// ذِكر · the Quran: page reader (#screen-page) and index (#screen-mushaf)
// A page is drawn like the printed Madinah mushaf: every word is one glyph of that page's own font.
"use strict";

(() => {
  const LAST_PAGE = 604;
  const el = (id) => document.getElementById(id);
  const app = () => window.DhikrApp; // exists only after app.js has run
  const num = (n) => app().num(n);
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const isOpen = (name) => !el("screen-" + name).hidden;

  const ICON = {
    right: '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
    left: '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
    mark: '<svg viewBox="0 0 24 24"><path d="M7 4h10a1 1 0 011 1v15l-6-4.5L6 20V5a1 1 0 011-1z"/></svg>',
    close: '<svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17"/></svg>',
    star: '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12"/><rect x="6" y="6" width="12" height="12" transform="rotate(45 12 12)"/><circle cx="12" cy="12" r="2"/></svg>',
  };

  // ---------- Data ----------
  let data = null;
  let loading = null;
  function load() {
    loading = loading || fetch("data/quran.json")
      .then((r) => { if (!r.ok) throw new Error("quran.json " + r.status); return r.json(); })
      .then((d) => (data = d))
      .catch((e) => { loading = null; throw e; }); // so the next call tries again
    return loading;
  }

  // "2:255" of the first ayah on a page
  const firstAyah = (page) => data.pages[page - 1].l.find((line) => line.a).a[0][0];
  const surahAt = (page) => data.surahs[Number(firstAyah(page).split(":")[0]) - 1];
  // Like the printed mushaf: a page where a juz begins already carries the new juz number
  const juzAt = (page) => data.juz.filter((start) => start <= page).length;

  // ---------- Page fonts ----------
  // Only the fonts near the current page stay in memory (and page 1, which draws the basmala).
  const fonts = new Map(); // page -> { face, ready, promise }
  const family = (page) => "QCF_P" + page;

  function loadFont(page) {
    if (fonts.has(page)) return fonts.get(page).promise;
    const face = new FontFace(family(page), `url("fonts/quran/p${page}.woff2") format("woff2")`);
    const font = { face, ready: false };
    fonts.set(page, font);
    font.promise = face.load().then(
      () => {
        if (fonts.get(page) !== font) return; // dropped while it was loading
        document.fonts.add(face);
        font.ready = true;
      },
      (e) => {
        if (fonts.get(page) === font) fonts.delete(page); // so "retry" starts again
        throw e;
      }
    );
    return font.promise;
  }

  function dropFarFonts(page) {
    for (const [p, font] of fonts) {
      if (p === 1 || Math.abs(p - page) <= 1) continue;
      document.fonts.delete(font.face);
      fonts.delete(p);
    }
  }

  const hasBasmala = (page) => data.pages[page - 1].l.some((line) => line.b);
  const fontsFor = (page) => (hasBasmala(page) ? [page, 1] : [page]);

  // ---------- Reader: state ----------
  let page = 0;      // the page the reader is on
  let drawn = 0;     // the page whose lines are on screen now (0 = none)
  let range = null;  // openRange options, or null in free reading
  let ticket = 0;    // grows with every page change; late answers with an old ticket are ignored
  const firstPage = () => (range ? range.from : 1);
  const lastPage = () => (range ? range.to : LAST_PAGE);

  function buildReader() {
    el("screen-page").innerHTML = `
      <div class="q-head">
        <span class="q-where"><b id="q-surah"></b><span id="q-juz"></span></span>
        <button class="icon-btn" id="q-prev" aria-label="الصفحة السابقة">${ICON.right}</button>
        <span class="q-num" id="q-num"></span>
        <button class="icon-btn" id="q-next" aria-label="الصفحة التالية">${ICON.left}</button>
        <button class="icon-btn" id="q-mark" aria-label="علامة على الصفحة" aria-pressed="false">${ICON.mark}</button>
      </div>
      <div class="q-stage" id="q-stage"></div>
      <div class="q-bar" id="q-bar" hidden>
        <div class="progress"><div class="progress-fill" id="q-fill"></div></div>
        <div class="q-bar-row">
          <span class="q-step" id="q-step"></span>
          <button class="ghost-btn" id="q-stop">قرأت لهون</button>
          <button class="primary-btn" id="q-done"></button>
        </div>
      </div>`;
    el("q-prev").addEventListener("click", () => turn(-1));
    el("q-next").addEventListener("click", () => turn(1));
    el("q-mark").addEventListener("click", () => toggleMark(page));
    el("q-stop").addEventListener("click", () => leaveRange("onStop"));
    el("q-done").addEventListener("click", () => leaveRange("onDone"));
    bindSwipe(el("q-stage"));
    new ResizeObserver(fit).observe(el("q-stage"));
  }

  function openPage(n) {
    n = clamp(Math.round(Number(n)) || 1, 1, LAST_PAGE);
    // A sync refresh can open the page we are already on: keep it as it is
    if (isOpen("page") && !range && page === n) return;
    range = null;
    app().show("page", "المصحف");
    goTo(n);
  }

  function openRange(options) {
    const same = isOpen("page") && range && range.from === options.from && range.to === options.to;
    range = { ...options, left: false };
    if (same) return paintBar(); // a refresh while reading: stay on the current page
    app().show("page", range.title || "ورد اليوم");
    goTo(clamp(range.page || range.from, range.from, range.to));
  }

  // The two khatma buttons. A double tap must not count the pages twice.
  function leaveRange(callback) {
    if (!range || range.left) return;
    range.left = true;
    range[callback]?.(callback === "onDone" ? range.to : page);
  }

  function turn(step) {
    const n = page + step;
    if (!data || n < firstPage() || n > lastPage()) return;
    goTo(n, step);
  }

  // Go to a page: the header changes at once, the lines when the font is ready.
  async function goTo(n, step = 0) {
    const mine = ++ticket;
    page = n;
    if (!range) {
      QuranStore.update((s) => { s.last = { page: n, at: new Date().toISOString() }; });
      try { history.replaceState(null, "", "#page/" + n); } catch { /* too many changes in a short time */ }
    } else range.onPage?.(n); // the khatma remembers the place
    paintBar();
    if (data) {
      paintHead();
      if (fontsFor(n).every((p) => fonts.get(p)?.ready)) { // the usual case: it was preloaded
        draw(step);
        return preload();
      }
    }
    message("لحظة…", false);
    try {
      await load();
      if (mine !== ticket) return;
      paintHead();
      dropFarFonts(n);
      await Promise.all(fontsFor(n).map(loadFont));
      if (mine !== ticket) return;
      draw(step);
      preload();
    } catch {
      if (mine === ticket) message("ما قدرت أحمّل الصفحة. تأكد من النت وجرّب كمان مرة.", true);
    }
  }

  function preload() {
    dropFarFonts(page);
    for (const p of [page + 1, page - 1]) {
      if (p >= firstPage() && p <= lastPage()) loadFont(p).catch(() => { /* it is tried again when opened */ });
    }
  }

  // ---------- Reader: drawing ----------
  function paintHead() {
    el("q-surah").textContent = "سورة " + surahAt(page).name;
    el("q-juz").textContent = "الجزء " + num(juzAt(page));
    paintMark();
  }

  function paintMark() {
    const on = isMarked(page);
    el("q-mark").classList.toggle("on", on);
    el("q-mark").setAttribute("aria-pressed", on);
  }

  function paintBar() {
    el("q-num").textContent = num(page);
    el("q-prev").disabled = page <= firstPage();
    el("q-next").disabled = page >= lastPage();
    el("q-bar").hidden = !range;
    if (!range) return;
    const total = range.to - range.from + 1;
    const step = page - range.from + 1;
    el("q-step").textContent = `${num(step)} من ${num(total)}`;
    el("q-fill").style.width = (step / total) * 100 + "%";
    el("q-stop").hidden = page === range.to;
    el("q-done").hidden = page !== range.to;
    el("q-done").textContent = range.doneLabel || "تم ✓";
  }

  function message(text, retry) {
    drawn = 0;
    el("q-stage").innerHTML = `<div class="q-msg${retry ? "" : " wait"}"><p>${text}</p>${retry ? '<button class="ghost-btn" id="q-retry">جرّب كمان مرة</button>' : ""}</div>`;
    if (retry) el("q-retry").addEventListener("click", () => goTo(page));
  }

  // One <i> per glyph, so the space is shared between the words and both edges line up
  const glyphs = (text) => [...text].map((g) => `<i>${g}</i>`).join("");

  function linesHTML(n) {
    const lines = data.pages[n - 1].l;
    // The last piece of each ayah on the page: its last glyph is the ayah number
    const lastPiece = new Map();
    lines.forEach((line) => line.a?.forEach((piece) => lastPiece.set(piece[0], piece)));
    const pieceHTML = (piece) => {
      if (lastPiece.get(piece[0]) !== piece) return glyphs(piece[1]);
      const all = [...piece[1]];
      return glyphs(all.slice(0, -1).join("")) + `<i class="n">${all.at(-1)}</i>`;
    };
    return lines.map((line) => {
      if (line.s) return `<div class="q-line q-sura"><div>${ICON.star}<span>سورة ${data.surahs[line.s - 1].name}</span>${ICON.star}</div></div>`;
      if (line.b) {
        const basmala = [...data.pages[0].l.find((l) => l.a).a[0][1]].slice(0, -1).join("");
        return `<div class="q-line short q-basmala" style="font-family:${family(1)}">${glyphs(basmala)}</div>`;
      }
      return `<div class="q-line${line.c ? " short" : ""}">${line.a.map(pieceHTML).join("")}</div>`;
    }).join("");
  }

  function draw(step) {
    if (!isOpen("page")) return;
    const stage = el("q-stage");
    const from = step > 0 ? " from-left" : step < 0 ? " from-right" : "";
    stage.innerHTML = `<div class="q-page${from}" id="q-page" role="img" aria-label="سورة ${surahAt(page).name}، صفحة ${num(page)}">
      <div class="q-lines" aria-hidden="true" style="font-family:${family(page)}">${linesHTML(page)}</div></div>`;
    stage.scrollTop = 0;
    drawn = page;
    fit();
  }

  // Choose the text size: the widest line fills the column, and the whole page fits the height.
  // Where that would be too small (compact window, phone on its side) the page fills the width and scrolls.
  const MIN_PITCH = 1.5;     // smallest line height, in em
  const NARROWEST = 13.5;    // width in em of the page with the biggest letters
  function fit() {
    const box = el("q-page");
    if (!drawn || !box || !isOpen("page")) return;
    const stage = el("q-stage");
    const W = Math.min(stage.clientWidth - (app().isCompact() ? 16 : 20), 640);
    const H = stage.clientHeight - 14;
    if (W <= 0 || H <= 0) return;
    const { w, l } = data.pages[drawn - 1];

    const byHeight = (H / 15 / MIN_PITCH) * NARROWEST;
    const scroll = app().isCompact() || byHeight < Math.min(W, 270);
    let column = scroll ? W : Math.min(W, byHeight);
    let row = scroll ? (column / 14) * 1.8 : Math.min(H / 15, (column / 14) * 2.1);
    if (l.length < 15) { // pages 1 and 2: few lines, bigger letters
      column *= 0.84;
      if (!scroll) column = Math.min(column, (H / l.length / 1.8) * w);
      row = (column / w) * (scroll ? 1.8 : 2);
      if (!scroll) row = Math.min(row, H / l.length);
    }
    stage.classList.toggle("scroll", scroll);
    box.style.width = column + "px";
    box.style.setProperty("--row", row + "px");
    let size = (column - 0.4) / w;
    box.style.fontSize = size + "px";

    // Some phones enlarge all text by a system setting: measure the lines and correct the size
    const widths = [...box.querySelectorAll(".q-line:not(.q-sura)")].map((line) =>
      [...line.children].reduce((sum, g) => sum + g.getBoundingClientRect().width, 0));
    const real = Math.max(...widths);
    if (real > column || real < column * 0.985) box.style.fontSize = (size * (column - 0.4)) / real + "px";
  }

  // ---------- Reader: swipe, side taps, keyboard ----------
  function bindSwipe(stage) {
    let start = null; // { x, y, id }
    let moved = false;
    const slide = (dx) => { const p = el("q-page"); if (p) p.style.transform = dx ? `translateX(${dx}px)` : ""; };
    stage.addEventListener("pointerdown", (e) => {
      if (!e.isPrimary || e.button) return;
      start = { x: e.clientX, y: e.clientY, id: e.pointerId };
      moved = false;
    });
    stage.addEventListener("pointermove", (e) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x;
      if (!moved && (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(e.clientY - start.y))) return;
      if (!moved) stage.setPointerCapture(e.pointerId);
      moved = true;
      slide(dx * 0.4);
    });
    const end = (e) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x;
      start = null;
      slide(0);
      if (e.type !== "pointerup") return;
      if (moved) {
        if (Math.abs(dx) > 40) turn(dx > 0 ? 1 : -1); // finger to the right = next page
        return;
      }
      // A tap near the left edge = next page, near the right edge = previous page
      if (e.target.closest("button") || !el("menu").hidden) return; // with the menu open, a tap only closes it
      const r = stage.getBoundingClientRect();
      const at = (e.clientX - r.left) / r.width;
      if (at < 0.18) turn(1);
      else if (at > 0.82) turn(-1);
    };
    stage.addEventListener("pointerup", end);
    stage.addEventListener("pointercancel", end);
  }

  function onKey(e) {
    if (!isOpen("page") || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.target.matches?.("input, textarea, select") || document.querySelector(".sheet:not([hidden])")) return;
    if (e.key === "ArrowLeft") turn(1); // right-to-left: left is forward
    else if (e.key === "ArrowRight") turn(-1);
    else return;
    e.preventDefault();
  }

  // ---------- Bookmarks ----------
  const isMarked = (n) => { const m = QuranStore.get().marks[n]; return !!m && !m.off; };
  function toggleMark(n) {
    const on = !isMarked(n);
    // A removed mark stays as "off", so the sync removes it on the other devices too
    QuranStore.update((s) => { s.marks[n] = on ? { at: new Date().toISOString() } : { at: new Date().toISOString(), off: true }; });
  }

  // ---------- Index ----------
  let tab = "surahs";
  let query = "";
  let indexScroll = 0;

  // Search ignores diacritics, hamza, and ة/ه and ى/ي differences
  function plain(text) {
    return text
      .replace(/[\u064B-\u065F\u0670\u0640ء]/g, "")
      .replace(/[أإآٱ]/g, "ا").replace(/ؤ/g, "و").replace(/[ئى]/g, "ي").replace(/ة/g, "ه")
      .replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x660)
      .replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 0x6f0)
      .trim().replace(/^سوره\s+/, "").replace(/\s+/g, "");
  }
  const withoutAl = (text) => text.replace(/^ال/, "");

  function findSurahs(text) {
    const q = plain(text);
    if (!q) return data.surahs;
    if (/^\d+$/.test(q)) return data.surahs.filter((s) => String(s.n).startsWith(String(Number(q))));
    const bare = withoutAl(q);
    const starts = (s) => plain(s.name).startsWith(q) || (bare && withoutAl(plain(s.name)).startsWith(bare));
    const first = data.surahs.filter(starts);
    return first.concat(data.surahs.filter((s) => !first.includes(s) && plain(s.name).includes(q)));
  }

  const ayahCount = (n) => `${num(n)} ${n >= 3 && n <= 10 ? "آيات" : "آية"}`;
  const rowHTML = (n, title, sub, target) => `
    <button class="q-row" data-page="${target}">
      <span class="q-row-num">${num(n)}</span>
      <span class="q-row-main"><b>${title}</b><small>${sub}</small></span>
      <span class="q-row-page">صفحة ${num(target)}</span>
    </button>`;

  function listHTML() {
    if (tab === "juz") {
      return data.juz.map((start, i) => {
        const [s, a] = data.juzAyah[i].split(":");
        return rowHTML(i + 1, "الجزء " + num(i + 1), `${data.surahs[s - 1].name} · آية ${num(Number(a))}`, start);
      }).join("");
    }
    if (tab === "marks") {
      const pages = Object.keys(QuranStore.get().marks).map(Number).filter(isMarked).sort((a, b) => a - b);
      if (!pages.length) return `<p class="q-empty">ما في علامات لسا. افتح صفحة واكبس العلامة اللي فوق.</p>`;
      return pages.map((p) => `<div class="q-mark-row">
        <button class="q-row" data-page="${p}"><span class="q-row-icon">${ICON.mark}</span>
          <span class="q-row-main"><b>سورة ${surahAt(p).name}</b><small>الجزء ${num(juzAt(p))}</small></span>
          <span class="q-row-page">صفحة ${num(p)}</span></button>
        <button class="icon-btn" data-unmark="${p}" aria-label="شيل العلامة">${ICON.close}</button></div>`).join("");
    }
    const found = findSurahs(query);
    if (!found.length) return `<p class="q-empty">ما لقيت سورة بهالاسم.</p>`;
    return found.map((s) => rowHTML(s.n, s.name, `${s.makki ? "مكية" : "مدنية"} · ${ayahCount(s.ayahs)}`, s.page)).join("");
  }

  function buildIndex() {
    const screen = el("screen-mushaf");
    screen.innerHTML = `
      <div class="q-index">
        <div id="q-continue"></div>
        <input class="field" id="q-search" type="search" placeholder="دوّر على سورة: اسمها أو رقمها" aria-label="بحث عن سورة" autocomplete="off" spellcheck="false">
        <div class="q-tabs" role="tablist">
          <button role="tab" data-tab="surahs">السور</button><button role="tab" data-tab="juz">الأجزاء</button><button role="tab" data-tab="marks">العلامات</button>
        </div>
        <div class="q-list" id="q-list"></div>
        <p class="q-credit">خط المصحف: مجمع الملك فهد · البيانات: quran.com و tanzil.net</p>
      </div>`;
    screen.addEventListener("scroll", () => { if (!screen.hidden) indexScroll = screen.scrollTop; });
    screen.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.page) location.hash = "page/" + b.dataset.page;
      else if (b.dataset.unmark) toggleMark(Number(b.dataset.unmark));
      else if (b.dataset.tab) { tab = b.dataset.tab; query = el("q-search").value = ""; paintIndex(); }
      else if (b.dataset.retry) openIndex();
    });
    el("q-search").addEventListener("input", (e) => {
      query = e.target.value;
      if (query) tab = "surahs"; // the search is only for surah names
      if (data) paintIndex();
    });
    el("q-search").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && query) el("q-list").querySelector(".q-row")?.click();
    });
  }

  function paintIndex() {
    const last = QuranStore.get().last;
    el("q-continue").innerHTML = last ? `
      <button class="choice" data-page="${last.page}">
        <svg viewBox="0 0 24 24"><path d="M12 6.5C10 5 7 4.5 3.5 4.5v14C7 18.5 10 19 12 20.5c2-1.5 5-2 8.5-2v-14C17 4.5 14 5 12 6.5zM12 6.5v14"/></svg>
        <span class="choice-title">كمّل القراءة</span>
        <span class="choice-state">سورة ${surahAt(last.page).name} · صفحة ${num(last.page)}</span>
      </button>` : "";
    document.querySelectorAll(".q-tabs button").forEach((b) => {
      b.classList.toggle("on", b.dataset.tab === tab);
      b.setAttribute("aria-selected", b.dataset.tab === tab);
    });
    el("q-list").innerHTML = listHTML();
  }

  async function openIndex() {
    const refresh = isOpen("mushaf"); // a sync refresh: keep the search text
    app().show("mushaf", "المصحف");
    if (!refresh) query = el("q-search").value = "";
    const top = indexScroll;
    try {
      if (!data) await load();
      paintIndex();
      el("screen-mushaf").scrollTop = top; // back from a page: same place in the list
    } catch {
      el("q-list").innerHTML = `<p class="q-empty">ما قدرت أحمّل الفهرس. تأكد من النت.</p><button class="ghost-btn" data-retry="1">جرّب كمان مرة</button>`;
    }
  }

  // ---------- Start ----------
  function init() {
    buildReader();
    buildIndex();
    document.addEventListener("keydown", onKey);
    addEventListener("online", () => { if (isOpen("page") && el("q-retry")) goTo(page); });
    QuranStore.subscribe(() => {
      if (!data) return;
      if (isOpen("mushaf")) paintIndex();
      if (isOpen("page")) paintMark();
    });
  }

  // One line for the card on the home screen
  function summary() {
    const last = QuranStore.get().last;
    return last ? `وصلت لصفحة ${num(last.page)}` : "اقرأ من وين ما بدك";
  }

  window.Quran = { init, summary, onLayout: fit, load, surahAt, juzAt, openIndex, openPage, openRange };
})();
