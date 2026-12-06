import assert from "node:assert/strict";
import { test } from "node:test";
import { dateInTimezone, isValidDate, isValidTimezone, shiftDate } from "./dates.js";

test("calendar dates reject impossible days and accept leap days", () => {
  assert.equal(isValidDate("2024-02-29"), true);
  assert.equal(isValidDate("2026-02-29"), false);
  assert.equal(isValidDate("2026-13-01"), false);
  assert.equal(isValidDate("2026-2-01"), false);
});

test("timezone date follows the profile timezone around local midnight", () => {
  assert.equal(dateInTimezone("Asia/Ho_Chi_Minh", new Date("2026-12-06T16:30:00Z")), "2026-12-06");
  assert.equal(dateInTimezone("Asia/Ho_Chi_Minh", new Date("2026-12-06T17:30:00Z")), "2026-12-07");
});

test("date arithmetic moves by calendar days across month and leap-year boundaries", () => {
  assert.equal(shiftDate("2024-03-01", -1), "2024-02-29");
  assert.equal(shiftDate("2026-12-31", 1), "2027-01-01");
});

test("only valid IANA timezone identifiers are accepted", () => {
  assert.equal(isValidTimezone("America/New_York"), true);
  assert.equal(isValidTimezone("Invalid/Timezone"), false);
});
