// ذِكر · website only: downloads the 604 mushaf page fonts (47 MB) in the background,
// so every page opens without internet. It starts after the first visit to a Quran screen,
// continues on the next visits, and does nothing in the Tauri apps (the fonts are inside them).
"use strict";

(() => {
  const FONT_CACHE = "dhikr-quran-fonts-v1"; // same name as in sw.js
  const STARTED_KEY = "dhikr.quran.offline.v1";
  const QURAN_SCREENS = ["mushaf", "page", "khatma"];
  const PAGES = 604;
  const AT_ONCE = 4;
  const FONT_SIZE = 82000;     // average bytes of one font, to check the free space
  const SPARE = 20e6;          // leave this much free for the app itself
  const FIRST_RETRY = 30000;   // wait after a failure; doubles each time up to MAX_RETRY
  const MAX_RETRY = 10 * 60000;

  let running = false;
  let finished = false;        // all pages are saved
  let full = false;            // no space: stop until the next visit
  let retryTimer = null;
  let retryWait = FIRST_RETRY;
  let bar = null;
  let hideTimer = null;

  const fontUrl = (page) => new URL(`fonts/quran/p${page}.woff2`, document.baseURI).href;
  const num = (n) => new Intl.NumberFormat("ar-EG").format(n);
  const wasStarted = () => { try { return localStorage.getItem(STARTED_KEY) === "1"; } catch { return false; } };
  const canRun = () => navigator.onLine && !document.hidden && !navigator.connection?.saveData;

  // ---------- Small status at the bottom, seen only on the mushaf screen ----------
  function say(text, hideAfter) {
    if (!bar) {
      const style = document.createElement("style");
      style.textContent = `
        #quran-offline { display: none; position: fixed; z-index: 5; bottom: calc(env(safe-area-inset-bottom) + 10px);
          left: 50%; transform: translateX(-50%); padding: 6px 14px; border-radius: 99px; white-space: nowrap; pointer-events: none;
          background: var(--surface); color: var(--muted); border: 1px solid var(--line); box-shadow: var(--shadow); font-size: .8rem; }
        body[data-screen="mushaf"] #quran-offline { display: block; }`;
      document.head.appendChild(style);
      bar = document.createElement("div");
      bar.id = "quran-offline";
      document.body.appendChild(bar);
    }
    clearTimeout(hideTimer);
    bar.hidden = !text;
    bar.textContent = text;
    if (hideAfter) hideTimer = setTimeout(() => (bar.hidden = true), hideAfter);
  }

  // ---------- Download ----------
  async function missingPages(cache) {
    const saved = new Set((await cache.keys()).map((r) => r.url));
    const pages = [];
    for (let p = 1; p <= PAGES; p++) if (!saved.has(fontUrl(p))) pages.push(p);
    return pages;
  }

  async function hasSpace(count) {
    try {
      const { quota, usage } = await navigator.storage.estimate();
      return quota - usage > count * FONT_SIZE + SPARE;
    } catch { return true; } // unknown: just try
  }

  // One pass over the missing pages. Returns "done", "paused", "failed" or "full".
  async function download() {
    const cache = await caches.open(FONT_CACHE);
    const queue = await missingPages(cache);
    if (!queue.length) return "done";
    if (!(await hasSpace(queue.length))) return "full";

    let saved = PAGES - queue.length;
    const added = [];
    let result = "done";
    let skipped = 0;           // files the server does not have: go on with the others
    const progress = () => say(`بنزّل المصحف للقراءة بدون نت… ${num(Math.floor((saved / PAGES) * 100))}٪`);
    progress();

    async function worker() {
      while (queue.length && result === "done") {
        if (!canRun()) { result = "paused"; return; }
        const url = fontUrl(queue.shift());
        let res;
        try {
          res = await fetch(url, { cache: "no-store" }); // no second copy in the HTTP cache
          if (res.status === 404) { skipped++; continue; }
          if (res.status !== 200) throw new Error("status " + res.status);
          res = new Response(await res.arrayBuffer(), { headers: { "Content-Type": "font/woff2" } }); // the whole file arrived
        } catch {
          result = canRun() ? "failed" : "paused";
          return;
        }
        try {
          await cache.put(url, res);
        } catch {
          result = "full";
          return;
        }
        added.push(url);
        saved++;
        progress();
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, worker));

    // Storage is full: give some space back, or app updates could not be saved.
    if (result === "full") await Promise.all(added.slice(-100).map((url) => cache.delete(url)));
    if (result === "done" && skipped) return "failed";
    if (result === "done") say("المصحف جاهز بدون نت ✓", 5000);
    return result;
  }

  // Start or continue. Safe to call at any time.
  async function run() {
    if (running || finished || full || !canRun()) return;
    running = true;
    clearTimeout(retryTimer);
    let result = "failed";
    try {
      // With two open tabs, only one downloads (the other gets no lock).
      result = navigator.locks
        ? await navigator.locks.request("dhikr-quran-fonts", { ifAvailable: true }, (lock) => (lock ? download() : "failed"))
        : await download();
    } catch { /* cache not available: try again later */ }
    running = false;

    if (result === "done") { finished = true; return; }
    if (result === "full") {
      full = true;
      return say("مساحة الجهاز ما بتكفي لتنزيل المصحف. بتقدر تقرأ مع نت.", 6000);
    }
    say("");
    if (result === "failed") {
      retryTimer = setTimeout(run, retryWait);
      retryWait = Math.min(retryWait * 2, MAX_RETRY);
    } else run(); // paused, but maybe the reason is already gone
  }

  // ---------- When to start ----------
  function begin() {
    if (!wasStarted()) {
      try { localStorage.setItem(STARTED_KEY, "1"); } catch { /* private mode: ignore */ }
      navigator.storage?.persist?.().catch(() => {}); // ask the browser not to delete it
    }
    run();
  }

  function init() {
    const usable = !window.__TAURI__ && !window.ADHKAR_DATA && "serviceWorker" in navigator && "caches" in window;
    if (!usable) return;
    const check = () => { if (QURAN_SCREENS.includes(document.body.dataset.screen)) begin(); };
    new MutationObserver(check).observe(document.body, { attributes: true, attributeFilter: ["data-screen"] });
    check();
    const resume = () => { if (wasStarted()) run(); };
    setTimeout(resume, 5000); // started on an earlier visit: continue after the app has settled
    addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    navigator.connection?.addEventListener?.("change", resume);
  }

  window.QuranOffline = { init, run };
  init();
})();
