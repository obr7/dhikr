// ذِكر · saved Quran state (last page, bookmarks, khatmas): one object in localStorage.
// quran.js and khatma.js read and change it only through QuranStore; sync.js merges it.
"use strict";

(() => {
  const KEY = "dhikr.quran.v1";
  const empty = () => ({ last: null, marks: {}, khatmas: {} });
  // last:    { page, at }                       last page opened in free reading
  // marks:   { "255": { at, off? } }            bookmarked pages (off: true = removed)
  // khatmas: { id: { ...see khatma.js, updatedAt } }

  function read() {
    try { return Object.assign(empty(), JSON.parse(localStorage.getItem(KEY)) || {}); } catch { return empty(); }
  }
  let state = read();
  const listeners = new Set();

  function write(source) {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode: ignore */ }
    listeners.forEach((fn) => fn(state, source));
  }

  // Same time on both sides: "paused" wins, so two devices agree which khatma is active.
  const newer = (a, b, key) =>
    !a ? b : !b ? a : (b[key] || "") > (a[key] || "") || (b[key] === a[key] && b.status === "paused") ? b : a;
  const mergeMap = (a, b, key) => {
    const out = {};
    for (const id of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) out[id] = newer(a?.[id], b?.[id], key);
    return out;
  };

  // Two copies (this device and the account): the newest version of each item wins.
  function merge(a, b) {
    const m = {
      last: newer(a.last, b.last, "at"),
      marks: mergeMap(a.marks, b.marks, "at"),
      khatmas: mergeMap(a.khatmas, b.khatmas, "updatedAt"),
    };
    // Only one khatma can be active: the most recently started stays, others pause.
    const active = Object.values(m.khatmas).filter((k) => k.status === "active").sort((x, y) => (y.createdAt > x.createdAt ? 1 : -1));
    active.slice(1).forEach((k) => (m.khatmas[k.id] = { ...k, status: "paused" }));
    return m;
  }

  // Another tab of the app saved a change: show it here too.
  window.addEventListener?.("storage", (e) => {
    if (e.key !== KEY) return;
    state = merge(state, read());
    listeners.forEach((fn) => fn(state, "remote"));
  });

  window.QuranStore = {
    get: () => state,
    // Change the state: update(s => { s.last = ... }). Saves and tells the listeners.
    // Another tab may have saved something since: take its changes first.
    update(fn) { state = merge(state, read()); fn(state); write("local"); },
    // Called by sync.js with the account's copy. Returns the merged state.
    mergeRemote(remote) { state = merge(state, Object.assign(empty(), remote || {})); write("remote"); return state; },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }, // fn(state, "local" | "remote")
    merge,
  };
})();
