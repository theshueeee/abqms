import assert from "node:assert/strict";
import { test } from "node:test";
import { SuspensionOutcome } from "@prisma/client";
import { mapStatusFromOutcome } from "../src/moderation/mapping";
import { classifyCancellation, concernLevel, minutesBefore, signalReason, strongestSignal } from "../src/moderation/signals";

const slot = new Date("2030-04-10T07:00:00.000Z"); // 15:00 Asia/Kuala_Lumpur
const at = (offsetMs: number) => new Date(slot.getTime() - offsetMs);
const MIN = 60_000;
const HOUR = 60 * MIN;

test("warned maps to an active account (OQ-10, F-19)", () => {
  assert.equal(mapStatusFromOutcome(SuspensionOutcome.warned), "active");
});

test("late cancellation boundary is strictly under 24 hours", () => {
  assert.equal(classifyCancellation(slot, at(24 * HOUR)), "cancellation");
  assert.equal(classifyCancellation(slot, at(24 * HOUR - 1)), "late_cancellation");
  assert.equal(classifyCancellation(slot, at(15 * MIN)), "late_cancellation");
  assert.equal(classifyCancellation(slot, at(2 * 24 * HOUR)), "cancellation");
});

test("a missing cancelled_at is a plain cancellation", () => {
  assert.equal(classifyCancellation(slot, null), "cancellation");
  assert.equal(minutesBefore(slot, null), null);
});

test("cancellations after the check-in window, including the decline path, are no-shows", () => {
  assert.equal(classifyCancellation(slot, at(-15 * MIN)), "late_cancellation");
  assert.equal(classifyCancellation(slot, at(-15 * MIN - 1)), "no_show");
  assert.equal(classifyCancellation(slot, at(-2 * HOUR)), "no_show");
});

test("minutes before the slot", () => {
  assert.equal(minutesBefore(slot, at(15 * MIN)), 15);
  assert.equal(minutesBefore(slot, at(-5 * MIN)), -5);
});

test("FR-AIR-01: concern level at every threshold", () => {
  const level = (no_shows: number, late_cancellations: number, reschedules = 0) =>
    concernLevel({ no_shows, late_cancellations, reschedules });
  assert.deepEqual([level(0, 0), level(1, 0), level(1, 1), level(0, 2)], ["low", "low", "low", "low"]);
  assert.deepEqual([level(2, 0), level(1, 2), level(0, 3), level(0, 4), level(2, 2)], Array(5).fill("medium"));
  assert.deepEqual([level(3, 0), level(1, 4), level(0, 5), level(2, 3)], Array(4).fill("high"));
  assert.equal(level(1, 1, 5), "low", "reschedules do not count");
});

test("strongest signal ranks counts, then late > no-show > reschedule on ties", () => {
  assert.equal(strongestSignal({ late_cancellations: 4, no_shows: 0, reschedules: 2 }), "late_cancellations");
  assert.equal(strongestSignal({ late_cancellations: 1, no_shows: 3, reschedules: 2 }), "no_shows");
  assert.equal(strongestSignal({ late_cancellations: 2, no_shows: 2, reschedules: 2 }), "late_cancellations");
  assert.equal(strongestSignal({ late_cancellations: 0, no_shows: 1, reschedules: 1 }), "no_shows");
  assert.equal(strongestSignal({ late_cancellations: 0, no_shows: 0, reschedules: 0 }), null);
});

test("the suspension reason lists only the non-zero counts", () => {
  assert.equal(signalReason({ no_shows: 3, late_cancellations: 1, reschedules: 2 }), "3 no-shows, 1 late cancellation in 90 days");
  assert.equal(signalReason({ no_shows: 0, late_cancellations: 4, reschedules: 0 }), "4 late cancellations in 90 days");
});
