// Run: node --test tests/khatma.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const L = createRequire(import.meta.url)("../khatma.js");

const D = "2026-12-29";
const NOW = "2026-12-29T10:00:00.000Z";
const daily = (start = 1, perDay = 2) => L.create({ id: "a", type: "daily", perDay, start, now: NOW });
const deadline = (days, start = 1) => L.create({ id: "b", type: "deadline", endDay: L.addDays(D, days - 1), start, now: NOW });
const read = (k, n, day) => L.markRead(k, k.next + n - 1, day, NOW);
const pages = (p) => [p.from, p.to, p.count];

test("day arithmetic over month, year, leap day and DST", () => {
  assert.equal(L.addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(L.addDays("2027-01-01", -1), "2026-12-31");
  assert.equal(L.addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(L.addDays("2027-02-28", 1), "2027-03-01");
  assert.equal(L.daysBetween("2027-03-01", "2027-04-30"), 60); // clocks change in between
  assert.equal(L.daysBetween("2026-10-01", "2026-11-30"), 60);
});

test("numbers typed with any digits, with limits", () => {
  assert.equal(L.parseNum("23", 1, 604), 23);
  assert.equal(L.parseNum(" ٦٠٤ ", 1, 604), 604);
  assert.equal(L.parseNum("۵", 1, 604), 5);
  for (const bad of ["", "0", "605", "2.5", "-3", "abc", null]) assert.equal(L.parseNum(bad, 1, 604), null);
});

test("daily: start at page 23, tick, tomorrow the next two", () => {
  let k = daily(23);
  assert.deepEqual(pages(L.plan(k, D)), [23, 24, 2]);
  k = L.markRead(k, 24, D, NOW);
  assert.equal(L.plan(k, D).count, 0);
  assert.deepEqual(pages(L.plan(k, L.addDays(D, 1))), [25, 26, 2]);
});

test("daily: after missed days the same pages wait", () => {
  assert.deepEqual(pages(L.plan(daily(23), L.addDays(D, 9))), [23, 24, 2]);
});

test("daily: a partial stop leaves the rest for today only", () => {
  let k = read(daily(1, 5), 2, D);
  assert.deepEqual(pages(L.plan(k, D)), [3, 5, 3]);
  assert.deepEqual(pages(L.plan(k, L.addDays(D, 1))), [3, 7, 5]);
  k = read(read(k, 1, D), 2, D); // the same day adds up
  assert.equal(k.log[D], 5);
  assert.equal(L.plan(k, D).count, 0);
});

test("daily: extra pages do not change tomorrow's amount", () => {
  let k = read(daily(), 2, D);
  assert.deepEqual(pages(L.extra(k, D)), [3, 4, 2]);
  k = read(k, 2, D);
  assert.equal(k.log[D], 4);
  assert.equal(L.plan(k, D).count, 0);
  assert.deepEqual(pages(L.plan(k, L.addDays(D, 1))), [5, 6, 2]);
});

test("the last share is shorter, and page 604 finishes", () => {
  let k = daily(603, 5);
  assert.deepEqual(pages(L.plan(k, D)), [603, 604, 2]);
  assert.equal(L.finishDay(k, D), D);
  k = L.markRead(k, 604, D, NOW);
  assert.equal(k.next, 605);
  assert.equal(k.status, "done");
  assert.equal(k.finishedAt, NOW);
  assert.equal(L.plan(k, D).percent, 100);
  assert.equal(L.plan(k, D).count, 0);
});

test("starting at 604: one page", () => {
  for (const k of [daily(604, 10), deadline(30, 604)]) {
    assert.deepEqual(pages(L.plan(k, D)), [604, 604, 1]);
    assert.equal(L.finishDay(k, D), D);
    assert.equal(read(k, 1, D).status, "done");
  }
});

test("a page already read changes nothing", () => {
  const k = daily(23);
  assert.equal(L.markRead(k, 22, D, NOW), k);
});

test("the expected finish of a daily khatma is the real one", () => {
  for (const [start, per] of [[1, 2], [23, 2], [1, 20], [600, 4], [7, 604]]) {
    let k = daily(start, per), day = D;
    if (start === 23) k = read(k, 1, D); // also in the middle of a share
    const expected = L.finishDay(k, D);
    for (;;) {
      const p = L.plan(k, day);
      if (p.count) k = L.markRead(k, p.to, day, NOW);
      if (k.status === "done") break;
      day = L.addDays(day, 1);
    }
    assert.equal(day, expected);
  }
});

test("deadline: read every day and it ends exactly on the last day", () => {
  for (const days of [1, 7, 15, 30, 604]) {
    let k = deadline(days), day = D, most = 0;
    assert.equal(L.finishDay(k, D), k.endDay);
    while (k.status !== "done") {
      const p = L.plan(k, day);
      most = Math.max(most, p.count);
      k = L.markRead(k, p.to, day, NOW);
      assert.equal(L.plan(k, day).count, 0, "nothing more on the same day");
      if (k.status !== "done") day = L.addDays(day, 1);
    }
    assert.equal(day, k.endDay);
    assert.equal(most, Math.ceil(604 / days));
  }
});

test("deadline: missed days are spread over the days left", () => {
  const k = deadline(30);
  assert.equal(L.plan(k, D).count, 21);
  assert.equal(L.plan(k, L.addDays(D, 10)).count, Math.ceil(604 / 20));
  assert.equal(L.plan(k, k.endDay).count, 604);
});

test("deadline: partial stop and extra", () => {
  let k = read(deadline(30), 5, D);
  assert.deepEqual(pages(L.plan(k, D)), [6, 21, 16]);
  k = read(k, 100, D);
  assert.equal(L.plan(k, D).count, 0);
  assert.equal(L.plan(k, L.addDays(D, 1)).count, Math.ceil(499 / 29));
});

test("deadline: fewer pages than days", () => {
  const k = deadline(30, 600);
  assert.equal(L.plan(k, D).count, 1);
  assert.equal(L.finishDay(k, D), L.addDays(D, 4));
});

test("deadline passed: the rest is due, and a new date spreads it again", () => {
  let k = deadline(7, 595);
  const after = L.addDays(k.endDay, 3);
  let p = L.plan(k, after);
  assert.equal(p.late, true);
  assert.deepEqual(pages(p), [595, 604, 10]);
  assert.equal(L.finishDay(k, after), after);
  k = read(k, 4, after);
  assert.equal(L.plan(k, after).count, 6);
  k = L.setEndDay(k, L.addDays(after, 2), NOW);
  p = L.plan(k, L.addDays(after, 1));
  assert.equal(p.late, false);
  assert.equal(p.count, 3);
});

test("edit back: today's tick is undone, older days stay", () => {
  const y = L.addDays(D, -1);
  let k = read(read(daily(23), 2, y), 2, D);
  k = L.edit(k, { type: "daily", perDay: 2, start: 25, day: D, now: NOW });
  assert.deepEqual(k.log, { [y]: 2 });
  assert.deepEqual(pages(L.plan(k, D)), [25, 26, 2]);
  k = L.edit(k, { type: "daily", perDay: 2, start: 10, day: D, now: NOW });
  assert.equal(k.startPage, 10);
  assert.deepEqual(k.log, { [y]: 2 });
});

test("edit forward or only the goal: the log does not change", () => {
  let k = read(daily(1, 2), 2, D);
  k = L.edit(k, { type: "daily", perDay: 5, start: null, day: D, now: NOW });
  assert.deepEqual(pages(L.plan(k, D)), [3, 5, 3]);
  k = L.edit(k, { type: "deadline", endDay: L.addDays(D, 9), start: 105, day: D, now: NOW });
  assert.equal(k.perDay, null);
  assert.equal(k.log[D], 2);
  assert.equal(L.plan(k, D).count, Math.ceil(502 / 10) - 2);
});

test("pause for a week, then resume", () => {
  const later = L.addDays(D, 7);
  for (const k of [daily(23), deadline(30, 23)]) {
    const p = L.pause(k, NOW);
    assert.equal(p.status, "paused");
    const map = L.activate({ [p.id]: p }, p, NOW);
    assert.equal(map[p.id].next, 23);
    assert.equal(L.plan(map[p.id], later).count, k.type === "daily" ? 2 : Math.ceil(582 / 23));
  }
});

test("only one active khatma; the other is paused with its progress", () => {
  const a = read(daily(), 2, D);
  const map = L.activate({ a }, deadline(30), NOW);
  assert.equal(map.a.status, "paused");
  assert.equal(map.a.next, 3);
  assert.deepEqual(map.a.log, { [D]: 2 });
  assert.equal(map.b.status, "active");
  assert.equal(a.status, "active", "the input does not change");
});

test("delete leaves a mark, complete finishes, week shows 7 days", () => {
  assert.deepEqual(L.remove(daily(), NOW), { id: "a", status: "deleted", updatedAt: NOW });
  assert.equal(L.complete(daily(), NOW).next, 605);
  const w = L.week(read(daily(), 1, L.addDays(D, -2)), D);
  assert.deepEqual(w.map((d) => d.read), [false, false, false, false, true, false, false]);
  assert.equal(w[6].day, D);
});
