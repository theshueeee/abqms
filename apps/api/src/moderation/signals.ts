// F-19 behaviour signals: pure rules for classifying a patient's cancellations
// and the 90-day window the mediation portal counts them over.

export const SIGNAL_WINDOW_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const LATE_WINDOW_MS = DAY_MS;
// BR-03: the check-in window closes 15 minutes after the slot starts.
export const CHECKIN_WINDOW_MS = 15 * 60 * 1000;

export type CancellationKind = "late_cancellation" | "cancellation" | "no_show";

export function signalWindowStart(now: Date): Date {
  return new Date(now.getTime() - SIGNAL_WINDOW_DAYS * DAY_MS);
}

// Decision 3 + FR-MED-18. A cancellation is late when it was made less than
// 24 hours before the slot and no later than the end of the check-in window.
// One made after the window closed is a no-show in substance; this always
// includes the FR-CHKIN-03 decline path, which only applies once the visit
// became a no-show. A null cancelled_at (cancelled before F-19) is never late.
export function classifyCancellation(scheduled: Date, cancelledAt: Date | null): CancellationKind {
  if (!cancelledAt) return "cancellation";
  const lead = scheduled.getTime() - cancelledAt.getTime();
  if (lead < -CHECKIN_WINDOW_MS) return "no_show";
  if (lead < LATE_WINDOW_MS) return "late_cancellation";
  return "cancellation";
}

// Whole minutes between the cancellation and the slot start; negative when the
// cancellation came after the slot started. Null without a timestamp.
export function minutesBefore(scheduled: Date, cancelledAt: Date | null): number | null {
  if (!cancelledAt) return null;
  return Math.round((scheduled.getTime() - cancelledAt.getTime()) / 60000);
}

export type SignalCounts = { late_cancellations: number; no_shows: number; reschedules: number };

export type ConcernLevel = "low" | "medium" | "high";

// FR-AIR-01 (F-20): a fixed rule over the 90-day counts. Reschedules are left out; BR-02 limits them.
export function concernLevel({ no_shows, late_cancellations }: SignalCounts): ConcernLevel {
  const combined = no_shows + late_cancellations;
  if (no_shows >= 3 || combined >= 5) return "high";
  if (no_shows >= 2 || combined >= 3) return "medium";
  return "low";
}

// FR-MED-06: the highest non-zero count wins; ties rank late cancellations,
// then no-shows, then reschedules. Null when every count is zero.
export function strongestSignal(counts: SignalCounts): keyof SignalCounts | null {
  const order: (keyof SignalCounts)[] = ["late_cancellations", "no_shows", "reschedules"];
  let best: keyof SignalCounts | null = null;
  for (const key of order) {
    if (counts[key] > 0 && (best === null || counts[key] > counts[best])) best = key;
  }
  return best;
}

/** "3 no-shows, 1 late cancellation in 90 days": the reason saved with a suspension. */
export function signalReason({ no_shows, late_cancellations }: SignalCounts): string {
  const parts: string[] = [];
  if (no_shows) parts.push(`${no_shows} ${no_shows === 1 ? "no-show" : "no-shows"}`);
  if (late_cancellations) parts.push(`${late_cancellations} ${late_cancellations === 1 ? "late cancellation" : "late cancellations"}`);
  return `${parts.join(", ")} in ${SIGNAL_WINDOW_DAYS} days`;
}
