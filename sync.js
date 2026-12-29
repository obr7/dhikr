// ذِكر · sign-in with an email code and sync through Supabase.
// Works only when config.js has the project URL and key; otherwise the app stays local.
"use strict";

(() => {
  const cfg = window.DHIKR_CONFIG || {};
  const app = window.DhikrApp;
  const $ = (id) => document.getElementById(id);
  const DIRTY_KEY = "dhikr.dirty.v1";
  const QURAN_DIRTY_KEY = "dhikr.quran.dirty.v1";
  // The Quran state (last page, bookmarks, khatmas) lives in one reserved row of the
  // sessions table. The date is so old that no adhkar query ever reaches it.
  const QURAN_ROW = { day: "1970-01-01", period: "morning" };

  if (!cfg.supabaseUrl || !cfg.supabaseKey || !window.supabase) {
    $("account-off").hidden = false;
    return;
  }

  const db = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey);
  let user = null;
  let email = "";
  let timer = null;
  const OTP_LENGTH = cfg.otpLength || 6;

  // ---------- Dirty list: sessions changed locally and not sent yet ----------
  const loadDirty = () => { try { return new Set(JSON.parse(localStorage.getItem(DIRTY_KEY)) || []); } catch { return new Set(); } };
  const saveDirty = (s) => { try { localStorage.setItem(DIRTY_KEY, JSON.stringify([...s])); } catch {} };

  function queue(day, period) {
    const d = loadDirty();
    d.add(`${day}|${period}`);
    saveDirty(d);
    clearTimeout(timer);
    timer = setTimeout(flush, 1500);
  }

  async function flush() {
    if (!user || !navigator.onLine) return;
    const dirty = loadDirty();
    if (!dirty.size) return;
    const rows = [...dirty].map((k) => {
      const [day, period] = k.split("|");
      const s = app.progress[day]?.[period];
      if (!s) return null;
      return {
        user_id: user.id,
        day,
        period,
        progress: s,
        status: s.status === "finished" || s.finishedBefore ? "finished" : "started",
        updated_at: s.updatedAt || new Date().toISOString(),
      };
    }).filter(Boolean);
    const { error } = await db.from("sessions").upsert(rows, { onConflict: "user_id,day,period" });
    if (error) return status("ما قدرت أزامن هسا، رح أحاول بعدين.");
    saveDirty(new Set());
    status("متزامن ✓");
  }

  // ---------- Pull from the server and merge ----------
  const total = (s) => (s?.counts || []).reduce((a, b) => a + b, 0);
  const done = (s) => s?.status === "finished" || s?.finishedBefore;

  // Keep whichever copy is further along: finished beats started, then more taps, then newer.
  function better(local, remote) {
    if (!local) return remote;
    if (!remote) return local;
    if (done(local) !== done(remote)) return done(remote) ? remote : local;
    if (total(local) !== total(remote)) return total(remote) > total(local) ? remote : local;
    return (remote.updatedAt || "") > (local.updatedAt || "") ? remote : local;
  }

  async function pull() {
    if (!user) return;
    const since = new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10);
    const { data, error } = await db.from("sessions").select("day, period, progress").gte("day", since);
    if (error) return status("ما قدرت أجيب بياناتك هسا.");
    const dirty = loadDirty();
    for (const row of data) {
      if (row.day === QURAN_ROW.day) continue; // the Quran row is not a day of adhkar
      const local = app.progress[row.day]?.[row.period];
      const pick = better(local, row.progress);
      if (pick !== local) {
        app.progress[row.day] = app.progress[row.day] || {};
        app.progress[row.day][row.period] = pick;
      } else if (local) dirty.add(`${row.day}|${row.period}`);
    }
    // Local sessions the server doesn't have yet
    for (const day of Object.keys(app.progress)) {
      if (day < since) continue;
      for (const p of ["morning", "evening"]) {
        if (app.progress[day][p] && !data.some((r) => r.day === day && r.period === p)) dirty.add(`${day}|${p}`);
      }
    }
    saveDirty(dirty);
    app.saveProgress();
    if (!onQuranScreen()) app.refresh(); // adhkar changes are not shown there, and a refresh would lose the place
    await flush();
    status("متزامن ✓");
  }

  // ---------- Quran state: read the account's copy, merge, send back if different ----------
  const store = window.QuranStore;
  const QURAN_RETRY = 60000;
  let quranTimer = null;
  let quranBusy = false;
  let quranAgain = false;

  const onQuranScreen = () => ["mushaf", "page", "khatma"].includes(document.body.dataset.screen);
  const quranDirty = () => { try { return localStorage.getItem(QURAN_DIRTY_KEY) === "1"; } catch { return false; } };
  const setQuranDirty = (on) => {
    try { on ? localStorage.setItem(QURAN_DIRTY_KEY, "1") : localStorage.removeItem(QURAN_DIRTY_KEY); } catch {}
  };

  // The same text for equal states: the database changes the order of the keys.
  function fingerprint(value) {
    const sorted = (v) => {
      if (!v || typeof v !== "object") return v;
      if (Array.isArray(v)) return v.map(sorted);
      return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])]));
    };
    return JSON.stringify(sorted(value));
  }

  function queueQuran(wait) {
    clearTimeout(quranTimer);
    quranTimer = setTimeout(flushQuran, wait);
  }

  async function syncQuran() {
    if (!store || !user || !navigator.onLine) return;
    if (quranBusy) { quranAgain = true; return; } // one at a time; run once more after it
    quranBusy = true;
    clearTimeout(quranTimer);
    let ok = false;
    try {
      do {
        quranAgain = false;
        ok = await syncQuranOnce();
      } while (ok && quranAgain);
    } catch { ok = false; }
    quranBusy = false;
    if (ok || !user) return;
    status("ما قدرت أزامن هسا، رح أحاول بعدين.");
    setQuranDirty(true);
    queueQuran(QURAN_RETRY);
  }

  async function syncQuranOnce() {
    const id = user.id;
    const { data, error } = await db.from("sessions").select("progress")
      .eq("user_id", id).eq("day", QURAN_ROW.day).eq("period", QURAN_ROW.period);
    if (error) return false;
    if (user?.id !== id) return true; // signed out or changed account while waiting

    const empty = { last: null, marks: {}, khatmas: {} };
    const remote = { ...empty, ...(data[0]?.progress || {}) };
    const before = fingerprint(store.get());
    if (before !== fingerprint(store.merge(store.get(), remote))) {
      store.mergeRemote(remote);
      if (!onQuranScreen()) app.refresh(); // the home cards; the Quran screens listen to the store themselves
    }

    const merged = store.get();
    const sent = fingerprint(merged);
    if (sent !== fingerprint(remote)) {
      const { error: e } = await db.from("sessions").upsert([{
        user_id: id, ...QURAN_ROW, progress: JSON.parse(sent), status: "started", updated_at: new Date().toISOString(),
      }], { onConflict: "user_id,day,period" });
      if (e) return false;
    }
    if (fingerprint(store.get()) === sent) setQuranDirty(false);
    else quranAgain = true; // changed while sending: go round again
    return true;
  }

  const flushQuran = () => { if (quranDirty()) return syncQuran(); };

  // Only the user's own changes are sent; a merge from the account ("remote") is not a change.
  store?.subscribe((_state, source) => {
    if (source !== "local") return;
    setQuranDirty(true);
    queueQuran(1500);
  });

  const flushAll = async () => { await Promise.all([flush(), flushQuran()]); };
  const pullAll = async () => { await pull(); await syncQuran(); };

  // ---------- Account sheet ----------
  function status(text) {
    const el = $("sync-status");
    if (el) el.textContent = text;
  }
  function showStep(step) {
    for (const s of ["email", "code", "in"]) $("account-" + s).hidden = s !== step;
    $("account-off").hidden = true;
    $("account-error").textContent = "";
  }
  function error(text) { $("account-error").textContent = text; }

  async function sendCode() {
    email = $("input-email").value.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) return error("اكتب إيميل صحيح.");
    $("btn-send-code").disabled = true;
    const { error: e } = await db.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
    $("btn-send-code").disabled = false;
    if (e) return error(e.status === 429 ? "استنى دقيقة وجرب مرة ثانية." : "ما قدرت أبعث الكود. جرب بعد شوي.");
    $("code-to").textContent = email;
    $("input-code").maxLength = OTP_LENGTH;
    $("input-code").placeholder = "•".repeat(OTP_LENGTH);
    showStep("code");
    $("input-code").focus();
  }

  async function verifyCode() {
    const token = $("input-code").value.replace(/\D/g, "");
    if (token.length < OTP_LENGTH) return error(`الكود ${OTP_LENGTH} أرقام.`);
    $("btn-verify").disabled = true;
    const { error: e } = await db.auth.verifyOtp({ email, token, type: "email" });
    $("btn-verify").disabled = false;
    if (e) return error("الكود غلط أو انتهى. اطلب كود جديد.");
  }

  async function signOut() {
    await flushAll();
    await db.auth.signOut();
  }

  function onUser(u) {
    const changed = (u?.id || null) !== (user?.id || null);
    user = u;
    document.body.classList.toggle("signed-in", !!u);
    $("cal-note").textContent = u
      ? "الجدول متزامن مع حسابك على كل أجهزتك."
      : "الجدول محفوظ على هذا الجهاز. سجّل دخول عشان يتزامن بين أجهزتك.";
    if (u) {
      $("signed-email").textContent = u.email;
      showStep("in");
      if (changed) pullAll();
    } else {
      showStep("email");
    }
  }

  $("btn-send-code").addEventListener("click", sendCode);
  $("input-email").addEventListener("keydown", (e) => e.key === "Enter" && sendCode());
  $("btn-verify").addEventListener("click", verifyCode);
  $("input-code").addEventListener("input", (e) => e.target.value.replace(/\D/g, "").length === OTP_LENGTH && verifyCode());
  $("btn-change-email").addEventListener("click", () => showStep("email"));
  $("btn-signout").addEventListener("click", signOut);
  addEventListener("online", flushAll);
  document.addEventListener("visibilitychange", () => (document.hidden ? flushAll() : pullAll()));

  db.auth.onAuthStateChange((_event, session) => onUser(session?.user || null));
  app.onChange = queue;
})();
