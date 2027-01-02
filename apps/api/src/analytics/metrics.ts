// F-13: pure date arithmetic and formulas for the analytics dashboard. No database access, so every
// rule in features/F-13-analytics.md § Definitions can be unit-tested directly.
import { clinicDateString } from "../queue/locks";

/** A clinic-local calendar day, YYYY-MM-DD (Asia/Kuala_Lumpur, UTC+8, no daylight saving). */
export type ClinicDay = string;

export const NO_SHOW_TARGET_PCT = 5;
export const WINDOW_WEEKS = 4;
export const BASELINE_WEEKS = 4;

const DAY_MS = 24 * 60 * 60 * 1000;
const CLINIC_OFFSET_MS = 8 * 60 * 60 * 1000;
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
const WORKDAYS = [1, 2, 3, 4, 5];

/** True for a real calendar date written as YYYY-MM-DD (2030-02-30 is refused). */
export function isClinicDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

export function addDays(day: ClinicDay, days: number): ClinicDay {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function isoWeekday(day: ClinicDay): number {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

export function mondayOf(day: ClinicDay): ClinicDay {
  return addDays(day, 1 - isoWeekday(day));
}

/** The UTC instant at which a clinic day starts (local midnight). */
export function dayStartUtc(day: ClinicDay): Date {
  return new Date(Date.parse(`${day}T00:00:00Z`) - CLINIC_OFFSET_MS);
}

export function clinicDayOf(instant: Date): ClinicDay {
  return clinicDateString(instant);
}

export type DashboardPeriods = {
  date: ClinicDay;
  week: { start: ClinicDay; end: ClinicDay };
  window: { start: ClinicDay; end: ClinicDay };
  /** The Monday of each window week, oldest first. */
  weekStarts: ClinicDay[];
  /** D−7, D−14, D−21, D−28. */
  baselineDays: ClinicDay[];
  /** The earliest day any visit query needs: the window start or the oldest baseline day. */
  visitsFrom: ClinicDay;
};

export function dashboardPeriods(date: ClinicDay): DashboardPeriods {
  const weekStart = mondayOf(date);
  const weekEnd = addDays(weekStart, 6);
  const windowStart = addDays(weekStart, -7 * (WINDOW_WEEKS - 1));
  const baselineDays = Array.from({ length: BASELINE_WEEKS }, (_, index) => addDays(date, -7 * (index + 1)));
  const oldestBaseline = baselineDays[baselineDays.length - 1];
  return {
    date,
    week: { start: weekStart, end: weekEnd },
    window: { start: windowStart, end: weekEnd },
    weekStarts: Array.from({ length: WINDOW_WEEKS }, (_, index) => addDays(windowStart, 7 * index)),
    baselineDays,
    visitsFrom: oldestBaseline < windowStart ? oldestBaseline : windowStart,
  };
}

/** Percentage to one decimal place, half up; 0 when there is nothing to divide by. */
export function ratePct(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator * 1000) / denominator) / 10;
}

export function roundTo1dp(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Whole-percent change from a baseline; null when the baseline is 0. */
export function deltaPct(count: number, baseline: number): number | null {
  if (baseline === 0) return null;
  return Math.round(((count - baseline) / baseline) * 100);
}

/** Monday to Friday always; Saturday and Sunday only when they have data. */
export function weekdaysToShow(hasData: (weekday: number) => boolean): number[] {
  return WEEKDAYS.filter((weekday) => WORKDAYS.includes(weekday) || hasData(weekday));
}

/** Postgres literal for a UTC instant, for `timestamp without time zone` columns. */
export function utcTimestampLiteral(instant: Date): string {
  return instant.toISOString().replace("Z", "");
}
