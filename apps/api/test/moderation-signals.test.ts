import assert from "node:assert/strict";
import { test } from "node:test";
import { SuspensionOutcome } from "@prisma/client";
import { mapStatusFromOutcome } from "../src/moderation/mapping";
import { classifyCancellation, minutesBefore, strongestSignal } from "../src/moderation/signals";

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

test("strongest signal ranks counts, then late > no-show > reschedule on ties", () => {
  assert.equal(strongestSignal({ late_cancellations: 4, no_shows: 0, reschedules: 2 }), "late_cancellations");
  assert.equal(strongestSignal({ late_cancellations: 1, no_shows: 3, reschedules: 2 }), "no_shows");
  assert.equal(strongestSignal({ late_cancellations: 2, no_shows: 2, reschedules: 2 }), "late_cancellations");
  assert.equal(strongestSignal({ late_cancellations: 0, no_shows: 1, reschedules: 1 }), "no_shows");
  assert.equal(strongestSignal({ late_cancellations: 0, no_shows: 0, reschedules: 0 }), null);
});
