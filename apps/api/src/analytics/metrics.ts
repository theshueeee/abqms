// F-13: pure date arithmetic and formulas for the analytics dashboard. No database access, so every
// rule in features/F-13-analytics.md § Definitions can be unit-tested directly.
import { clinicDateString } from "../queue/locks";

/** A clinic-local calendar day, YYYY-MM-DD (Asia/Kuala_Lumpur, UTC+8, no daylight saving). */
export type ClinicDay = string;

export const NO_SHOW_TARGET_PCT = 5;
/** Peak-hour columns: clinic hours 08:00–16:59, one per hour. */
export const PEAK_HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16] as const;
export const WINDOW_WEEKS = 4;
export const BASELINE_WEEKS = 4;
/** How far back the average-wait comparison looks for a day with called tickets. */
export const WAIT_LOOKBACK_DAYS = 28;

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

/** The clinic-local hour (0–23) of an instant. */
export function clinicHourOf(instant: Date): number {
  return new Date(instant.getTime() + CLINIC_OFFSET_MS).getUTCHours();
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
  waitLookbackFrom: ClinicDay;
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
    waitLookbackFrom: addDays(date, -WAIT_LOOKBACK_DAYS),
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

/**
 * Mean wait in whole minutes. `totalSeconds` is the sum of the tickets' waits with negative waits
 * already counted as 0 (the SQL clamps them); null when no ticket was called.
 */
export function meanWaitMinutes(totalSeconds: number, calledTickets: number): number | null {
  if (calledTickets === 0) return null;
  return Math.round(totalSeconds / calledTickets / 60);
}

/** Monday to Friday always; Saturday and Sunday only when they have data. */
export function weekdaysToShow(hasData: (weekday: number) => boolean): number[] {
  return WEEKDAYS.filter((weekday) => WORKDAYS.includes(weekday) || hasData(weekday));
}

export type HourCount = { weekday: number; hour: number; count: number };

/** The weekday × hour grid; hours outside PEAK_HOURS are dropped. */
export function peakHourGrid(cells: HourCount[]): { hours: number[]; max: number; rows: { weekday: number; counts: number[] }[] } {
  const inGrid = cells.filter((cell) => (PEAK_HOURS as readonly number[]).includes(cell.hour) && cell.count > 0);
  const weekdays = weekdaysToShow((weekday) => inGrid.some((cell) => cell.weekday === weekday));
  const rows = weekdays.map((weekday) => ({
    weekday,
    counts: PEAK_HOURS.map((hour) =>
      inGrid.filter((cell) => cell.weekday === weekday && cell.hour === hour).reduce((sum, cell) => sum + cell.count, 0),
    ),
  }));
  const max = Math.max(0, ...rows.flatMap((row) => row.counts));
  return { hours: [...PEAK_HOURS], max, rows };
}

/** Postgres literal for a UTC instant, for `timestamp without time zone` columns. */
export function utcTimestampLiteral(instant: Date): string {
  return instant.toISOString().replace("Z", "");
}
