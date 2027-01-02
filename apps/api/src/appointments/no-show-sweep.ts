// OQ-24 / FR-CHKIN-07: a booked appointment nobody checks in becomes a no-show when its check-in
// window ends (BR-03), without anyone acting. The API process runs the sweep at startup and every
// minute (server.ts). The late check-in attempt in routes.ts makes the same move for the minute
// between sweeps.
import { Prisma } from "@prisma/client";
import { recordAudit, SYSTEM_ACTOR } from "../audit";
import { prisma } from "../db";

/**
 * Check-in opens this long before the slot. Slots are 30 minutes apart, so neighbouring windows overlap
 * and the queue follows check-in order, not slot order.
 */
export const CHECKIN_OPENS_BEFORE_MINUTES = 30;
/** Check-in closes, and the visit becomes a no-show, this long after the slot. */
export const CHECKIN_WINDOW_MINUTES = 15;
export const NO_SHOW_SWEEP_INTERVAL_MS = 60_000;

/** Postgres literal for a UTC instant, for `timestamp without time zone` columns. */
const utcLiteral = (instant: Date) => instant.toISOString().replace("Z", "");

/**
 * Moves every `pending` or `confirmed` appointment whose window ended before `now` to
 * `no_show`, and audits each move. One guarded statement: a check-in that commits first leaves the
 * row `checked_in`, and the sweep skips it. Returns the ids it moved.
 *
 * `onlyPatientIds` limits the sweep to those patients. Production never passes it; tests do, so a
 * test clock far in the future can't mark the rest of a shared database.
 */
export async function sweepMissedCheckins(now: Date, onlyPatientIds?: string[]): Promise<string[]> {
  // The window is [scheduled, scheduled + 15 min]; a check-in at exactly +15 min is still on time.
  const latestScheduled = utcLiteral(new Date(now.getTime() - CHECKIN_WINDOW_MINUTES * 60_000));
  const moved = await prisma.$queryRaw<{ appointment_id: string }[]>(Prisma.sql`
    UPDATE "Appointment"
    SET "status" = 'no_show', "updated_at" = ${utcLiteral(now)}::timestamp
    WHERE "status" IN ('pending', 'confirmed')
      AND "scheduled_datetime" < ${latestScheduled}::timestamp
      ${onlyPatientIds ? Prisma.sql`AND "patient_id"::text IN (${Prisma.join(onlyPatientIds.length ? onlyPatientIds : [""])})` : Prisma.empty}
    RETURNING "appointment_id"::text AS appointment_id`);
  for (const { appointment_id: appointmentId } of moved) {
    await recordAudit(SYSTEM_ACTOR, "appointment.no_show", "SYSTEM", `/appointments/${appointmentId}`, {
      appointment_id: appointmentId,
      outcome: "no_show",
      reason: "missed_checkin",
    });
  }
  return moved.map((row) => row.appointment_id);
}

/**
 * Runs the sweep now and then every `intervalMs`. A run never overlaps the previous one, and a failed
 * run is logged and retried on the next tick. Returns a function that stops the timer.
 */
export function startNoShowSweep(
  clock: () => Date,
  intervalMs = NO_SHOW_SWEEP_INTERVAL_MS,
  sweep: (now: Date) => Promise<string[]> = sweepMissedCheckins,
): () => void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const moved = await sweep(clock());
      if (moved.length > 0) console.info(`No-show sweep: ${moved.length} appointment(s) marked no_show`);
    } catch (error) {
      console.error("No-show sweep failed", error);
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(() => void run(), intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
