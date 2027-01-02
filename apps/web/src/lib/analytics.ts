import { apiRequest } from "./api";

// F-13 analytics dashboard (docs/api/analytics.md). Formulas live server-side; this file only
// fetches and formats.

export type Dashboard = {
  date: string;
  week: { start: string; end: string };
  window: { start: string; end: string };
  kpis: {
    walk_ins: { count: number; baseline_avg: number; delta_pct: number | null };
    no_show: { rate: number; no_shows: number; due: number; target: number };
    avg_wait: { minutes: number | null; compare_date: string | null; compare_minutes: number | null; delta_minutes: number | null };
    suggested_accounts: { count: number };
  };
  daily_volume: { date: string; weekday: number; total: number; online: number; walk_in: number; no_shows: number }[];
  visits_by_doctor: { total: number; doctors: { doctor_id: string; name: string; visits: number }[] };
  cancel_vs_reschedule: { week_start: string; cancellations: number; reschedules: number }[];
  peak_hours: { hours: number[]; max: number; rows: { weekday: number; counts: number[] }[] };
  overrides: { staff_id: string; name: string; count: number; last_override_date: string }[];
};

export function getDashboard(date: string): Promise<Dashboard> {
  return apiRequest<Dashboard>(`/analytics/dashboard?date=${encodeURIComponent(date)}`, { method: "GET" });
}

/** Today on the clinic clock (Asia/Kuala_Lumpur), as YYYY-MM-DD. */
export function clinicToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEKDAY_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export const weekdayShort = (weekday: number) => WEEKDAY_SHORT[weekday - 1];
export const weekdayLong = (weekday: number) => WEEKDAY_LONG[weekday - 1];

/** "Wed 13 Feb 2030". Dates are calendar days, so they are formatted in UTC to avoid shifting. */
export function formatDay(day: string, withYear = true): string {
  const date = new Date(`${day}T00:00:00Z`);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
  }).format(date).replace(",", "");
}

/** "21 Jan – 17 Feb 2030". */
export function formatRange(start: string, end: string): string {
  const short = (day: string) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }).format(new Date(`${day}T00:00:00Z`));
  return `${short(start)} – ${short(end)} ${end.slice(0, 4)}`;
}

/** "8:00 – 9:00 AM", "12:00 – 1:00 PM", "4:00 – 5:00 PM". */
export function hourLabel(hour: number): string {
  const twelve = (value: number) => ((value + 11) % 12) + 1;
  const suffix = hour + 1 >= 12 ? "PM" : "AM";
  return `${twelve(hour)}:00 – ${twelve(hour + 1)}:00 ${suffix}`;
}

/** "−3m from yesterday" / "+2m from Mon 11 Feb". */
export function waitComparison(date: string, compareDate: string, deltaMinutes: number): string {
  const sign = deltaMinutes > 0 ? "+" : deltaMinutes < 0 ? "−" : "±";
  const day = compareDate === addDays(date, -1) ? "yesterday" : formatDay(compareDate, false);
  return `${sign}${Math.abs(deltaMinutes)}m from ${day}`;
}

/** The heatmap's five teal steps, palest first; the last two carry white text. */
export const HEAT_STEPS = ["#e7f3f1", "#b8ddd7", "#7fc0b6", "#2f978a", "#0f5b52"] as const;

export function heatStep(count: number, max: number): number {
  if (max <= 0 || count <= 0) return 0;
  return Math.min(4, Math.ceil((count / max) * 4));
}

/** Series colours, validated with the dataviz palette checks (light surface). */
export const SERIES = {
  total: "#0a8f7f",
  noShows: "#f2a600",
  cancel: "#0a8f7f",
  reschedule: "#8a94a3",
} as const;

/** Donut slots in fixed order; the sixth ("Others") is a neutral grey. */
export const DOCTOR_SLOTS = ["#0a8f7f", "#f47230", "#257de0", "#f2a600", "#6a4ce2"] as const;
export const OTHERS_COLOR = "#8a94a3";

export function doctorSlices(doctors: Dashboard["visits_by_doctor"]["doctors"]) {
  const top = doctors.slice(0, 5).map((doctor, index) => ({ key: doctor.doctor_id, name: doctor.name, visits: doctor.visits, color: DOCTOR_SLOTS[index] }));
  const rest = doctors.slice(5).reduce((sum, doctor) => sum + doctor.visits, 0);
  return rest > 0 ? [...top, { key: "others", name: "Others", visits: rest, color: OTHERS_COLOR }] : top;
}
