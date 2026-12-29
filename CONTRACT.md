# ذِكر · Quran and khatma: contract between the modules (v1.2.0)

Plain JavaScript and CSS, no framework, no build step, no new dependencies. Classic scripts (IIFE), loaded in this order:
quran-store.js, quran.js, khatma.js, app.js, sync.js. app.js runs start() after all are defined and calls Quran.init(), Khatma.init().
At the time quran.js and khatma.js load, window.DhikrApp does not exist yet: use it only inside functions.

## Style of the app
Light, simple, tidy. Few elements on screen. Colours and shadows only from the CSS variables in style.css (light and dark).
Tajawal for the interface, Amiri for surah names. Reuse .choice, .primary-btn, .ghost-btn, .link-btn, .icon-btn, .field, .seg, .progress, .sheet.
Interface text is Jordanian Arabic like the rest of the app (بعدين، هسا، كمّل), short. Arabic-Indic digits through DhikrApp.num().
RTL. In a mushaf the NEXT page is to the LEFT: ArrowLeft = next, swipe finger left-to-right = next.
Code comments in simple English; code readable by a student.
Compact mode (body.compact): app window is 340x340. Every screen must work there (scroll is fine).

## Data: data/quran.json (533 KB; checked, NEVER edit its text or glyphs)
{ pages: [604 x { w, l }], surahs: [{ n, name, ayahs, page, makki }], juz: [30 start pages], juzAyah: ["1:1", ...] }
page.w = width in em of the widest line. page.l = lines, top to bottom (15 per page; 8 on pages 1 and 2). A line is one of:
  { a: [["2:255", "<glyphs>"], ...], c?: 1 }   text; c = short line, centre it. Otherwise it fills the full width.
  { s: 2 }   surah header (surah number)
  { b: 1 }   basmala: draw glyphs of ayah 1:1 (pages[0], without its last glyph, the ayah number) with the page 1 font
Glyphs only work with that page's own font: fonts/quran/p<page>.woff2, family name "QCF_P<page>". Load with the FontFace API.
Show the page only after its font has loaded (otherwise wrong shapes appear). Glyphs are private codes: aria-hidden.

## State: only through QuranStore (quran-store.js, read it)

## window.Quran (quran.js + quran.css) — owns #screen-mushaf and #screen-page
init(); summary() -> text for the home card; onLayout() -> re-fit the page after a size or mode change
load() -> Promise of the data (cached). Meta helpers after load: surahAt(page) -> surah object of the page's first ayah, juzAt(page)
openIndex()            #mushaf : continue card, surah search, surah list, juz list, bookmarks
openPage(page)         #page/N : free reading. Saves state.last = {page, at}. Turning a page updates the hash with history.replaceState
openRange({ from, to, page, doneLabel, onDone(page), onStop(page), title })   reading for the khatma (does NOT touch state.last).
   Shows progress "١ من ٢"; on page `to` a "تم ✓" button calls onDone(to); on earlier pages a quiet "وقفت هون" calls onStop(current page).
   The reader can move only inside from..to.

## window.Khatma (khatma.js + khatma.css) — owns #screen-khatma
init(); summary(); doneToday() -> boolean; open() (#khatma); read() (#wird, uses Quran.openRange)
Khatma.logic = pure functions with no DOM, testable in node (module.exports when `module` exists).

Khatma object:
{ id, type: "daily" | "deadline", next, perDay, endDay, startPage, status: "active" | "paused" | "done" | "deleted",
  log: { "2026-12-29": pagesReadThatDay }, createdAt, updatedAt, finishedAt }
next = next unread page (1..605; 605 = finished). Days are DhikrApp.dayKey() (the day changes at 4 AM).
- daily (ورد يومي بدون قيود): perDay pages. A missed day changes nothing: the same pages wait. Nothing piles up.
- deadline (ختمة بموعد، مثل رمضان): endDay. Today's share = ceil(pages left at the start of today / days left including today), so a missed day is spread out.
Both start from any page ("وين وصلت؟"): by page, or surah, or juz.
Every change sets updatedAt = ISO time.
