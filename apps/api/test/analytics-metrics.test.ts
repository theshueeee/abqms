import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addDays,
  clinicDayOf,
  dashboardPeriods,
  dayStartUtc,
  deltaPct,
  isClinicDay,
  isoWeekday,
  mondayOf,
  ratePct,
  utcTimestampLiteral,
  weekdaysToShow,
} from "../src/analytics/metrics";

test("isClinicDay accepts real dates only", () => {
  assert.ok(isClinicDay("2041-03-13"));
  assert.ok(isClinicDay("2040-02-29"));
  for (const bad of ["2041-02-29", "2041-02-30", "2041-13-01", "2041-3-1", "", "13/03/2041"]) {
    assert.equal(isClinicDay(bad), false, bad);
  }
});

test("day arithmetic crosses month and year ends", () => {
  assert.equal(addDays("2041-02-28", 1), "2041-03-01");
  assert.equal(addDays("2041-01-01", -1), "2040-12-31");
  assert.equal(isoWeekday("2041-03-13"), 3);
  assert.equal(isoWeekday("2041-03-17"), 7);
  assert.equal(mondayOf("2041-03-17"), "2041-03-11");
  assert.equal(mondayOf("2041-03-11"), "2041-03-11");
});

test("a clinic day starts at 16:00 UTC the day before", () => {
  assert.equal(dayStartUtc("2041-03-13").toISOString(), "2041-03-12T16:00:00.000Z");
  assert.equal(clinicDayOf(new Date("2041-03-12T15:59:59.999Z")), "2041-03-12");
  assert.equal(clinicDayOf(new Date("2041-03-12T16:00:00.000Z")), "2041-03-13");
  assert.equal(utcTimestampLiteral(new Date("2041-03-12T16:00:00.000Z")), "2041-03-12T16:00:00.000");
});

test("periods: week, 4-week window, baseline days", () => {
  const periods = dashboardPeriods("2041-03-13");
  assert.deepEqual(periods.week, { start: "2041-03-11", end: "2041-03-17" });
  assert.deepEqual(periods.window, { start: "2041-02-18", end: "2041-03-17" });
  assert.deepEqual(periods.weekStarts, ["2041-02-18", "2041-02-25", "2041-03-04", "2041-03-11"]);
  assert.deepEqual(periods.baselineDays, ["2041-03-06", "2041-02-27", "2041-02-20", "2041-02-13"]);
  assert.equal(periods.visitsFrom, "2041-02-13");
  // On a Sunday the oldest baseline day is still inside the window.
  assert.equal(dashboardPeriods("2041-03-17").visitsFrom, "2041-02-17");
});

test("rates round half up to 1 dp and are 0 without a denominator", () => {
  assert.equal(ratePct(1, 4), 25);
  assert.equal(ratePct(1, 12), 8.3);
  assert.equal(ratePct(1, 8), 12.5);
  assert.equal(ratePct(1, 6), 16.7);
  assert.equal(ratePct(0, 0), 0);
});

test("delta % is whole and null without a baseline", () => {
  assert.equal(deltaPct(47, 42), 12);
  assert.equal(deltaPct(3, 2), 50);
  assert.equal(deltaPct(1, 2), -50);
  assert.equal(deltaPct(5, 0), null);
});

test("weekend days appear only with data", () => {
  assert.deepEqual(weekdaysToShow(() => false), [1, 2, 3, 4, 5]);
  assert.deepEqual(weekdaysToShow((weekday) => weekday === 7), [1, 2, 3, 4, 5, 7]);
});
