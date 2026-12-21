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
