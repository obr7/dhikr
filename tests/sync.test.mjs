// sync.js with a fake Supabase: several "devices" share one fake server.
// Run: node --test tests/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const storeCode = read("quran-store.js");
const syncCode = read("sync.js");
const QDAY = "1970-01-01";
const DIRTY = "dhikr.quran.dirty.v1";

// Like Postgres jsonb: a stored copy whose keys come back in another order.
const jsonb = (v) => {
  if (!v || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(jsonb);
  return Object.fromEntries(Object.keys(v).sort((a, b) => a.length - b.length || (a < b ? 1 : -1)).map((k) => [k, jsonb(v[k])]));
};
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

class Server {
  rows = new Map(); // "user|day|period" -> row
  quranWrites = 0;
  broken = false;
  beforeWrite = null; // runs once, just before the next Quran write
  from(table, device) {
    assert.equal(table, "sessions");
    const server = this;
    const down = () => server.broken || !device.navigator.onLine;
    const fail = { data: null, error: { message: "failed" } };
    return {
      select() {
        const tests = [(r) => r.user_id === device.userId]; // row level security
        const query = {
          eq(k, v) { tests.push((r) => r[k] === v); return query; },
          gte(k, v) { tests.push((r) => r[k] >= v); return query; },
          then(ok, no) {
            const data = [...server.rows.values()].filter((r) => tests.every((t) => t(r))).map((r) => structuredClone(r));
            return Promise.resolve(down() ? fail : { data, error: null }).then(ok, no);
          },
        };
        return query;
      },
      async upsert(rows) {
        if (down()) return fail;
        for (const r of JSON.parse(JSON.stringify(rows))) {
          if (r.day === QDAY) {
            server.quranWrites++;
            const hook = server.beforeWrite;
            server.beforeWrite = null;
            hook?.();
          }
          assert.equal(r.user_id, device.userId);
          assert.ok(["morning", "evening"].includes(r.period) && ["started", "finished"].includes(r.status));
          server.rows.set(`${r.user_id}|${r.day}|${r.period}`, { ...r, progress: jsonb(r.progress) });
        }
        return { error: null };
      },
    };
  }
  quran(user = "u1") { return this.rows.get(`${user}|${QDAY}|morning`)?.progress; }
}

class Device {
  timers = new Map();
  events = {};
  refreshes = 0;
  userId = null;
  constructor(server, { saved = {}, progress = {}, now } = {}) {
    this.saved = saved;
    this.navigator = { onLine: true };
    const elements = {};
    const element = () => ({ hidden: false, value: "", addEventListener() {}, focus() {} });
    this.document = {
      hidden: false,
      body: { dataset: { screen: "home" }, classList: { toggle() {} } },
      getElementById: (id) => (elements[id] ??= element()),
      addEventListener: (name, fn) => (this.events[name] = fn),
    };
    this.elements = elements;
    this.app = { progress, saveProgress() {}, refresh: () => this.refreshes++, onChange: null };
    let nextTimer = 1;
    const RealDate = Date;
    const FakeDate = class extends RealDate { static now() { return now ?? RealDate.now(); } };
    const box = {
      document: this.document, navigator: this.navigator, Date: FakeDate,
      localStorage: {
        getItem: (k) => saved[k] ?? null, setItem: (k, v) => (saved[k] = String(v)), removeItem: (k) => delete saved[k],
      },
      addEventListener: (name, fn) => (this.events[name] = fn),
      setTimeout: (fn, ms) => { this.timers.set(nextTimer, { fn, ms }); return nextTimer++; },
      clearTimeout: (id) => this.timers.delete(id),
      DhikrApp: this.app,
      DHIKR_CONFIG: { supabaseUrl: "https://x", supabaseKey: "k" },
      supabase: {
        createClient: () => ({
          from: (t) => server.from(t, this),
          auth: { onAuthStateChange: (fn) => (this.auth = fn), signOut: async () => this.signIn(null) },
        }),
      },
    };
    box.window = box;
    vm.createContext(box);
    vm.runInContext(storeCode, box);
    vm.runInContext(syncCode, box);
    this.store = box.QuranStore;
  }
  async signIn(id = "u1") { this.userId = id; this.auth("SIGNED_IN", id ? { user: { id, email: "a@b.c" } } : null); await settle(); }
  async runTimers() { const all = [...this.timers.values()]; this.timers.clear(); all.forEach((t) => t.fn()); await settle(); }
  async show() { this.document.hidden = false; this.events.visibilitychange(); await settle(); }
  async hide() { this.document.hidden = true; this.events.visibilitychange(); await settle(); }
  async online(on) { this.navigator.onLine = on; if (on) this.events.online(); await settle(); }
  lastPage(page, at) { this.store.update((s) => { s.last = { page, at }; }); }
  mark(page, at, off) { this.store.update((s) => { s.marks[page] = off ? { at, off } : { at }; }); }
}

test("a local change reaches the account and the other device", async () => {
  const server = new Server();
  const a = new Device(server), b = new Device(server);
  await a.signIn(); await b.signIn();
  assert.equal(server.quranWrites, 0, "nothing to send for an empty state");
  a.lastPage(50, "2026-12-01T00:00:00Z");
  a.lastPage(51, "2026-12-01T00:01:00Z");
  assert.equal(a.timers.size, 1, "two quick changes are one push");
  await a.runTimers();
  assert.equal(server.quranWrites, 1);
  assert.equal(server.quran().last.page, 51);
  await b.show();
  assert.equal(b.store.get().last.page, 51);
  assert.equal(a.saved[DIRTY], undefined);
});

test("no push loop: opening the app again and again writes nothing", async () => {
  const server = new Server();
  const a = new Device(server), b = new Device(server);
  await a.signIn(); await b.signIn();
  a.store.update((s) => { s.khatmas.k1 = { id: "k1", status: "active", next: 5, log: { "2026-12-29": 2 }, createdAt: "1", updatedAt: "1" }; });
  await a.runTimers();
  for (let i = 0; i < 4; i++) { await a.show(); await b.show(); await a.runTimers(); await b.runTimers(); }
  assert.equal(server.quranWrites, 1);
  assert.equal(b.timers.size, 0, "a merge from the account does not queue a push");
});

test("two devices: a push first reads and merges, so nothing newer is lost", async () => {
  const server = new Server();
  const a = new Device(server), b = new Device(server);
  await a.signIn(); await b.signIn();
  a.mark(10, "2026-12-02"); a.lastPage(10, "2026-12-02");
  b.mark(20, "2026-12-01"); b.lastPage(20, "2026-12-01"); // older, but sent later
  await a.runTimers(); await b.runTimers();
  assert.deepEqual(Object.keys(server.quran().marks).sort(), ["10", "20"]);
  assert.equal(server.quran().last.page, 10);
  b.mark(10, "2026-12-03", true); // removed on b
  await b.runTimers(); await a.show();
  assert.equal(a.store.get().marks[10].off, true);
});

test("a write between our read and our write is repaired on the next visit", async () => {
  const server = new Server();
  const a = new Device(server), b = new Device(server);
  await a.signIn(); await b.signIn();
  a.mark(1, "1"); b.mark(2, "1");
  server.beforeWrite = () => b.runTimers(); // b reads and writes at the same moment as a
  await a.runTimers();
  await a.show(); await b.show(); await a.show();
  for (const s of [server.quran(), a.store.get(), b.store.get()]) assert.deepEqual(Object.keys(s.marks).sort(), ["1", "2"]);
});

test("offline: the change waits (also after a restart) and goes out when online", async () => {
  const server = new Server();
  const a = new Device(server);
  await a.signIn();
  await a.online(false);
  a.lastPage(77, "2026-12-01");
  await a.runTimers();
  assert.equal(server.quranWrites, 0);
  assert.equal(a.saved[DIRTY], "1");
  const again = new Device(server, { saved: a.saved }); // the app was closed and opened
  again.navigator.onLine = false;
  await again.signIn();
  assert.equal(server.quranWrites, 0);
  await again.online(true);
  assert.equal(server.quran().last.page, 77);
  assert.equal(again.saved[DIRTY], undefined);
});

test("server error: stays dirty and tries again by itself", async () => {
  const server = new Server();
  const a = new Device(server);
  await a.signIn();
  server.broken = true;
  a.lastPage(8, "1");
  await a.runTimers();
  assert.equal(a.saved[DIRTY], "1");
  assert.equal(a.timers.size, 1, "one retry is waiting");
  server.broken = false;
  await a.runTimers();
  assert.equal(server.quran().last.page, 8);
  assert.equal(a.timers.size, 0);
});

test("hiding the app sends the change at once", async () => {
  const server = new Server();
  const a = new Device(server);
  await a.signIn();
  a.lastPage(8, "1");
  await a.hide();
  assert.equal(server.quran().last.page, 8);
  await a.runTimers();
  assert.equal(server.quranWrites, 1);
});

test("a change made while sending is sent too", async () => {
  const server = new Server();
  const a = new Device(server);
  await a.signIn();
  a.lastPage(8, "1");
  server.beforeWrite = () => a.lastPage(9, "2");
  await a.runTimers();
  assert.equal(server.quran().last.page, 9);
  assert.equal(a.saved[DIRTY], undefined);
});

test("first sign-in: local data goes up, account data comes down, both are kept", async () => {
  const server = new Server();
  const a = new Device(server);
  a.mark(3, "1"); // before signing in
  await a.runTimers();
  assert.equal(server.quranWrites, 0);
  await a.signIn();
  assert.deepEqual(Object.keys(server.quran().marks), ["3"]);

  const fresh = new Device(server); // new phone, nothing local
  await fresh.signIn();
  assert.ok(fresh.store.get().marks[3]);
  assert.equal(server.quranWrites, 1);

  const both = new Device(server);
  both.mark(4, "1");
  await both.signIn();
  assert.deepEqual(Object.keys(both.store.get().marks).sort(), ["3", "4"]);
  assert.deepEqual(Object.keys(server.quran().marks).sort(), ["3", "4"]);
});

test("the Quran row never enters the adhkar, even with a wrong clock", async () => {
  const server = new Server();
  const a = new Device(server);
  await a.signIn();
  a.lastPage(5, "1");
  await a.runTimers();
  for (const now of [undefined, Date.UTC(1970, 5, 1)]) { // now, and a phone whose clock is back in 1970
    const b = new Device(server, { now });
    await b.signIn();
    assert.equal(b.store.get().last.page, 5);
    assert.deepEqual(Object.keys(b.app.progress), []);
  }
});

test("adhkar sync still works next to the Quran row", async () => {
  const server = new Server();
  const day = new Date().toISOString().slice(0, 10);
  const a = new Device(server), b = new Device(server);
  await a.signIn(); await b.signIn();
  a.app.progress[day] = { evening: { index: 1, counts: [3, 1], status: "started", updatedAt: "1" } };
  a.app.onChange(day, "evening");
  a.lastPage(12, "1");
  await a.runTimers();
  assert.deepEqual([...server.rows.keys()].sort(), [`u1|${QDAY}|morning`, `u1|${day}|evening`]);
  await b.show();
  assert.deepEqual(b.app.progress[day].evening.counts, [3, 1]);
  assert.equal(b.store.get().last.page, 12);
});

test("coming back while reading does not redraw the page", async () => {
  const server = new Server();
  const a = new Device(server), b = new Device(server);
  await a.signIn(); await b.signIn();
  a.lastPage(12, "1");
  await a.runTimers();
  b.document.body.dataset.screen = "page";
  b.refreshes = 0;
  await b.show();
  assert.equal(b.store.get().last.page, 12);
  assert.equal(b.refreshes, 0);
});

test("two active khatmas on two devices settle on the same answer", async () => {
  const server = new Server();
  const a = new Device(server), b = new Device(server);
  await a.signIn(); await b.signIn();
  const start = (d, id, createdAt) => d.store.update((s) => { s.khatmas[id] = { id, status: "active", next: 1, createdAt, updatedAt: createdAt }; });
  start(a, "k1", "1"); start(b, "k2", "2");
  await a.runTimers(); await b.runTimers();
  await a.show(); await b.show();
  const writes = server.quranWrites;
  await a.show(); await b.show();
  assert.equal(server.quranWrites, writes);
  for (const d of [a, b]) assert.deepEqual([d.store.get().khatmas.k1.status, d.store.get().khatmas.k2.status], ["paused", "active"]);
});
