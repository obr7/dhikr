// QuranStore.merge: two copies of the saved Quran state become one.
// Run: node --test tests/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const code = readFileSync(new URL("../quran-store.js", import.meta.url), "utf8");
function newStore(saved = {}) {
  const box = { window: {}, localStorage: { getItem: (k) => saved[k] ?? null, setItem: (k, v) => (saved[k] = v) } };
  vm.runInNewContext(code, box);
  return box.window.QuranStore;
}
const plain = (v) => JSON.parse(JSON.stringify(v)); // objects from the vm have other prototypes
const state = (s) => ({ last: null, marks: {}, khatmas: {}, ...s });
const khatma = (id, status, createdAt, updatedAt, extra = {}) => ({ id, status, createdAt, updatedAt, ...extra });

test("the newer last page wins, from either side", () => {
  const { merge } = newStore();
  const old = state({ last: { page: 5, at: "2026-12-01T10:00:00Z" } });
  const recent = state({ last: { page: 3, at: "2026-12-02T10:00:00Z" } });
  assert.equal(merge(old, recent).last.page, 3);
  assert.equal(merge(recent, old).last.page, 3);
  assert.equal(merge(state(), old).last.page, 5);
  assert.equal(merge(old, state()).last.page, 5);
});

test("a removed bookmark stays removed, and can be added again later", () => {
  const { merge } = newStore();
  const added = state({ marks: { 255: { at: "2026-12-01" }, 7: { at: "2026-12-01" } } });
  const removed = state({ marks: { 255: { at: "2026-12-02", off: true } } });
  for (const m of [merge(added, removed), merge(removed, added)]) {
    assert.equal(m.marks[255].off, true);
    assert.equal(m.marks[7].at, "2026-12-01"); // the other bookmark is kept
  }
  const again = state({ marks: { 255: { at: "2026-12-03" } } });
  assert.equal(merge(removed, again).marks[255].off, undefined);
});

test("the newer copy of a khatma wins, different khatmas are all kept", () => {
  const { merge } = newStore();
  const a = state({ khatmas: { k1: khatma("k1", "active", "1", "5", { next: 40 }), k2: khatma("k2", "done", "0", "1") } });
  const b = state({ khatmas: { k1: khatma("k1", "active", "1", "9", { next: 60 }), k3: khatma("k3", "paused", "0", "1") } });
  const m = merge(a, b);
  assert.equal(m.khatmas.k1.next, 60);
  assert.deepEqual(Object.keys(m.khatmas).sort(), ["k1", "k2", "k3"]);
});

test("two active khatmas: the one started last stays active, the other pauses with its progress", () => {
  const { merge } = newStore();
  const a = state({ khatmas: { k1: khatma("k1", "active", "2026-12-01", "2026-12-20", { next: 90 }) } });
  const b = state({ khatmas: { k2: khatma("k2", "active", "2026-12-10", "2026-12-11") } });
  for (const m of [merge(a, b), merge(b, a)]) {
    assert.equal(m.khatmas.k2.status, "active");
    assert.equal(m.khatmas.k1.status, "paused");
    assert.equal(m.khatmas.k1.next, 90);
  }
});

test("merging again changes nothing", () => {
  const { merge } = newStore();
  const a = state({ last: { page: 1, at: "1" }, khatmas: { k1: khatma("k1", "active", "1", "1") } });
  const b = state({ marks: { 2: { at: "2" } }, khatmas: { k2: khatma("k2", "active", "2", "2") } });
  const m = plain(merge(a, b));
  assert.deepEqual(plain(merge(m, b)), m);
  assert.deepEqual(plain(merge(m, a)), m);
});

test("mergeRemote saves, tells the source, and accepts an empty account", () => {
  const saved = {};
  const store = newStore(saved);
  const sources = [];
  store.subscribe((_s, source) => sources.push(source));
  store.update((s) => { s.last = { page: 9, at: "1" }; });
  store.mergeRemote(null);
  assert.deepEqual(sources, ["local", "remote"]);
  assert.equal(JSON.parse(saved["dhikr.quran.v1"]).last.page, 9);
});
