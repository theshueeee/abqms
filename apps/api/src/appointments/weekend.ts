// Asia/Kuala_Lumpur is UTC+8 all year, with no daylight saving.
const CLINIC_OFFSET_MS = 8 * 60 * 60_000;

/** FR-BOOK-12: whether an instant falls on a Saturday or Sunday in clinic time. */
export function isWeekend(instant: Date): boolean {
  const day = new Date(instant.getTime() + CLINIC_OFFSET_MS).getUTCDay();
  return day === 0 || day === 6;
}
