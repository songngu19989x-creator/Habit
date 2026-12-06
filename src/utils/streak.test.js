import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateStreaks, completionRate } from "./streak.ts";

test("current streak includes today, or stays alive through yesterday", () => {
  assert.deepEqual(calculateStreaks(["2026-12-03", "2026-12-04", "2026-12-05"], "2026-12-06"), {
    current: 3,
    best: 3,
  });
  assert.deepEqual(calculateStreaks(["2026-12-03", "2026-12-04", "2026-12-05"], "2026-12-07"), {
    current: 0,
    best: 3,
  });
});

test("streaks use calendar dates and ignore duplicate completions", () => {
  assert.deepEqual(calculateStreaks(
    ["2026-03-07", "2026-03-08", "2026-03-08", "2026-03-10"],
    "2026-03-10",
  ), { current: 1, best: 2 });
});

test("completion rate excludes dates before start and after today", () => {
  assert.equal(completionRate(
    ["2026-12-01", "2026-12-03", "2026-12-04"],
    "2026-12-02",
    "2026-12-01",
    "2026-12-10",
    "2026-12-04",
  ), 67);
  assert.equal(completionRate([], "2026-12-05", "2026-12-01", "2026-12-04", "2026-12-04"), null);
});
