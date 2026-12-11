// BR-02: a patient may reschedule only while fewer than 5 reschedules fall
// within a rolling 30-day window. The 6th inside the window is refused and
// the account is flagged (handled by the caller).
//
// RescheduleLog is the authoritative store (OQ-03). The window is rolling:
// rescheduled_at > now - 30 days, exclusive lower bound, evaluated in UTC
// instants so the Asia/Kuala_Lumpur clinic clock does not affect the count.

export const RESCHEDULE_LIMIT = 5;
// Defines the maximum number of reschedules permitted inside the rolling policy window.
export const RESCHEDULE_WINDOW_DAYS = 30;
// Defines the rolling window as 30 elapsed 24-hour periods.

export function rescheduleWindowStart(now: Date): Date {
  // Calculates the timestamp at which older reschedule records stop counting.
  return new Date(now.getTime() - RESCHEDULE_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  // Subtracts 30 days from the current instant using milliseconds.
}
// Completes the rolling-window start calculation.

export function isWithinRescheduleWindow(rescheduledAt: Date, windowStart: Date): boolean {
  // Determines whether a reschedule timestamp is newer than the exclusive window boundary.
  return rescheduledAt > windowStart;
  // A timestamp equal to or older than the boundary is outside the counted window.
}
// Completes the window-membership helper.

export function remainingReschedules(used: number): number {
  // Converts the consumed reschedule count into the number that remains.
  return Math.max(0, RESCHEDULE_LIMIT - used);
  // The lower bound of zero prevents negative availability for over-limit accounts.
}
// Completes the remaining-count helper.

export function isRescheduleBudgetExhausted(used: number): boolean {
  // Evaluates whether the patient has reached or exceeded the configured limit.
  return used >= RESCHEDULE_LIMIT;
  // The budget is exhausted once the consumed count reaches the limit.
}
// Completes the exhausted-budget helper.
