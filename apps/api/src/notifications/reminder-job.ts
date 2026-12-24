// F-14 (FR-NOTIF-02/04/07): the day-before reminder. The API process runs it at startup and every
// minute (server.ts). From 08:00 clinic time (OQ-14) it reminds every confirmed or pending visit on the
// next clinic day that has not been reminded yet, so a run missed while the server slept is caught up
// later the same day. Each visit is claimed by setting `reminder_sent_at` in one guarded statement before
// it is sent, so repeated or overlapping runs never remind twice (OQ-12: no delivery table).
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { doctorSelection } from "../clinic-resources/service";
import { clinicDateString } from "../queue/locks";
import { dayBeforeReminder } from "./templates";
import { notifyPatient, pushEnabled } from "./service";

export const REMINDER_HOUR = 8;
export const REMINDER_INTERVAL_MS = 60_000;
// Asia/Kuala_Lumpur is a fixed UTC+8 with no daylight saving (OQ-14).
const CLINIC_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Postgres literal for a UTC instant, for `timestamp without time zone` columns. */
const utcLiteral = (instant: Date) => instant.toISOString().replace("Z", "");

/** UTC start of the clinic day `daysAhead` after the clinic day of `now`. */
function clinicDayStart(now: Date, daysAhead: number): Date {
  const midnightAsUtc = new Date(`${clinicDateString(now)}T00:00:00.000Z`).getTime();
  return new Date(midnightAsUtc - CLINIC_OFFSET_MS + daysAhead * DAY_MS);
}

/** True from 08:00 clinic time until the end of the clinic day. */
export function remindersDue(now: Date): boolean {
  return now.getTime() >= clinicDayStart(now, 0).getTime() + REMINDER_HOUR * 60 * 60 * 1000;
}

/**
 * Claims and sends the reminders due at `now`. Returns the ids it claimed. `onlyPatientIds` limits the run
 * to those patients; production never passes it, tests do, so a test clock can't touch other rows.
 */
export async function sendDueReminders(now: Date, onlyPatientIds?: string[]): Promise<string[]> {
  // With push off nothing is claimed, so turning it on later the same day still reminds tomorrow's visits.
  if (!pushEnabled() || !remindersDue(now)) return [];
  const from = clinicDayStart(now, 1);
  const to = clinicDayStart(now, 2);
  // A cancelled, no-show or rescheduled-away visit falls outside the status or date filter (FR-NOTIF-07).
  const claimed = await prisma.$queryRaw<{ appointment_id: string }[]>(Prisma.sql`
    UPDATE "Appointment"
    SET "reminder_sent_at" = ${utcLiteral(now)}::timestamp
    WHERE "reminder_sent_at" IS NULL
      AND "status" IN ('pending', 'confirmed')
      AND "scheduled_datetime" >= ${utcLiteral(from)}::timestamp
      AND "scheduled_datetime" < ${utcLiteral(to)}::timestamp
      ${onlyPatientIds ? Prisma.sql`AND "patient_id"::text IN (${Prisma.join(onlyPatientIds.length ? onlyPatientIds : [""])})` : Prisma.empty}
    RETURNING "appointment_id"::text AS appointment_id`);
  if (claimed.length === 0) return [];

  const visits = await prisma.appointment.findMany({
    where: { appointment_id: { in: claimed.map((row) => row.appointment_id) } },
    select: {
      appointment_id: true,
      patient_id: true,
      scheduled_datetime: true,
      doctor: { select: doctorSelection },
      appointment_type: { select: { appointment_type: true } },
    },
  });
  for (const visit of visits) {
    try {
      await notifyPatient(visit.patient_id, dayBeforeReminder(visit));
    } catch (error) {
      // Claimed but not sent: logged, not retried (OQ-12).
      console.error("Reminder failed", { appointment_id: visit.appointment_id }, error);
    }
  }
  return claimed.map((row) => row.appointment_id);
}

/**
 * Runs the reminder job now and then every `intervalMs`. A run never overlaps the previous one, and a
 * failed run is logged and retried on the next tick. Returns a function that stops the timer.
 */
export function startReminderJob(
  clock: () => Date,
  intervalMs = REMINDER_INTERVAL_MS,
  run: (now: Date) => Promise<string[]> = sendDueReminders,
): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const sent = await run(clock());
      if (sent.length > 0) console.info(`Reminder job: ${sent.length} reminder(s) sent`);
    } catch (error) {
      console.error("Reminder job failed", error);
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
