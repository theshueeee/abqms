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
  };
  daily_volume: { date: string; weekday: number; total: number; online: number; walk_in: number; no_shows: number }[];
  visits_by_doctor: { total: number; doctors: { doctor_id: string; name: string; visits: number }[] };
  cancel_vs_reschedule: { week_start: string; cancellations: number; reschedules: number }[];
};

export function getDashboard(date: string): Promise<Dashboard> {
  return apiRequest<Dashboard>(`/analytics/dashboard?date=${encodeURIComponent(date)}`, { method: "GET" });
}

/** Today on the clinic clock (Asia/Kuala_Lumpur), as YYYY-MM-DD. */
export function clinicToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export const weekdayShort = (weekday: number) => WEEKDAY_SHORT[weekday - 1];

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
