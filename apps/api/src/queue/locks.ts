import { Prisma } from "@prisma/client";

const clinicDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kuala_Lumpur",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The clinic-local calendar day of an instant, as YYYY-MM-DD. */
export function clinicDateString(date: Date): string {
  return clinicDay.format(date);
}

/**
 * The value to store in, and filter, `QueueTicket.queue_date` (a `@db.Date`): UTC midnight of the
 * clinic-local calendar day. Prisma keeps a `@db.Date`'s UTC date, so this stores the clinic's date.
 * (Local midnight, 16:00 UTC the day before, stored the previous day until 2026-12-22.)
 */
export function queueDateFor(date: Date): Date {
  return new Date(`${clinicDateString(date)}T00:00:00.000Z`);
}

/**
 * Serialises work on one doctor's queue for one clinic-local day: booking, check-in, walk-in
 * registration and call-next all take this lock, so none of them sees the queue half-changed.
 * Take it before any row lock (see clinic-resources/locks.ts).
 */
export async function lockDoctorDay(
  transaction: Prisma.TransactionClient,
  doctorId: string,
  date: Date,
): Promise<void> {
  const key = `${doctorId}:${clinicDateString(date)}`;
  await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}
