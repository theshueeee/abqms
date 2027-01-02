// F-13: the analytics dashboard read. Every query is a grouped aggregate bounded by the periods in
// metrics.ts (OQ-22 F-13 note); only the
// suggested-accounts count reads patient rows, and only the number leaves (FR-AN-05).
import { Prisma } from "@prisma/client";
import { countSuggested } from "../accounts/review";
import { prisma } from "../db";
import { clinicNow } from "../queue/routes";
import {
  ClinicDay,
  DashboardPeriods,
  NO_SHOW_TARGET_PCT,
  addDays,
  dashboardPeriods,
  dayStartUtc,
  deltaPct,
  meanWaitMinutes,
  peakHourGrid,
  ratePct,
  roundTo1dp,
  utcTimestampLiteral,
  weekdaysToShow,
} from "./metrics";

/** `timestamp` bounds covering the clinic days [from, to], both inclusive. */
function instantRange(from: ClinicDay, to: ClinicDay): { start: string; end: string } {
  return {
    start: utcTimestampLiteral(dayStartUtc(from)),
    end: utcTimestampLiteral(dayStartUtc(addDays(to, 1))),
  };
}

// A timestamp column holds UTC; adding 8 hours gives the clinic-local wall clock (fixed offset, OQ-14).
const localOf = (column: Prisma.Sql) => Prisma.sql`(${column} + interval '8 hours')`;

type VisitRow = { day: string; channel: "online" | "walk_in"; status: string; n: number };

async function visitRows(periods: DashboardPeriods): Promise<VisitRow[]> {
  const range = instantRange(periods.visitsFrom, periods.week.end);
  return prisma.$queryRaw<VisitRow[]>`
    SELECT (${localOf(Prisma.sql`a."scheduled_datetime"`)}::date)::text AS day,
           a."booking_channel"::text AS channel, a."status"::text AS status, count(*)::int AS n
    FROM "Appointment" a
    WHERE a."scheduled_datetime" >= ${range.start}::timestamp AND a."scheduled_datetime" < ${range.end}::timestamp
    GROUP BY 1, 2, 3`;
}

async function doctorRows(periods: DashboardPeriods) {
  const range = instantRange(periods.week.start, periods.week.end);
  return prisma.$queryRaw<{ doctor_id: string; name: string; visits: number }[]>`
    SELECT a."doctor_id"::text AS doctor_id, d."full_name" AS name, count(*)::int AS visits
    FROM "Appointment" a JOIN "Doctor" d ON d."doctor_id" = a."doctor_id"
    WHERE a."status" <> 'cancelled'
      AND a."scheduled_datetime" >= ${range.start}::timestamp AND a."scheduled_datetime" < ${range.end}::timestamp
    GROUP BY 1, 2
    ORDER BY visits DESC, name ASC, doctor_id ASC`;
}

async function cancellationDays(periods: DashboardPeriods) {
  const range = instantRange(periods.window.start, periods.window.end);
  return prisma.$queryRaw<{ day: string; n: number }[]>`
    SELECT (${localOf(Prisma.sql`"cancelled_at"`)}::date)::text AS day, count(*)::int AS n
    FROM "Appointment"
    WHERE "cancelled_at" >= ${range.start}::timestamp AND "cancelled_at" < ${range.end}::timestamp
    GROUP BY 1`;
}

async function rescheduleDays(periods: DashboardPeriods) {
  const range = instantRange(periods.window.start, periods.window.end);
  return prisma.$queryRaw<{ day: string; n: number }[]>`
    SELECT (${localOf(Prisma.sql`"rescheduled_at"`)}::date)::text AS day, count(*)::int AS n
    FROM "RescheduleLog"
    WHERE "rescheduled_at" >= ${range.start}::timestamp AND "rescheduled_at" < ${range.end}::timestamp
    GROUP BY 1`;
}

async function arrivalCells(periods: DashboardPeriods) {
  const range = instantRange(periods.window.start, periods.window.end);
  const arrival = Prisma.sql`coalesce("arrived_at", "created_at")`;
  return prisma.$queryRaw<{ weekday: number; hour: number; count: number }[]>`
    SELECT extract(isodow FROM ${localOf(arrival)})::int AS weekday,
           extract(hour FROM ${localOf(arrival)})::int AS hour, count(*)::int AS count
    FROM "QueueTicket"
    WHERE ${arrival} >= ${range.start}::timestamp AND ${arrival} < ${range.end}::timestamp
    GROUP BY 1, 2`;
}

async function waitDays(periods: DashboardPeriods) {
  return prisma.$queryRaw<{ day: string; total_seconds: number; called: number }[]>`
    SELECT "queue_date"::text AS day,
           sum(greatest(extract(epoch FROM ("called_at" - coalesce("arrived_at", "created_at"))), 0))::float8 AS total_seconds,
           count(*)::int AS called
    FROM "QueueTicket"
    WHERE "called_at" IS NOT NULL
      AND "queue_date" BETWEEN ${periods.waitLookbackFrom}::date AND ${periods.date}::date
    GROUP BY 1
    ORDER BY 1 DESC`;
}

async function overrideRows(periods: DashboardPeriods) {
  return prisma.$queryRaw<{ staff_id: string; name: string; count: number; last_override_date: string }[]>`
    SELECT t."override_by_staff_id"::text AS staff_id, s."full_name" AS name, count(*)::int AS count,
           max(t."queue_date")::text AS last_override_date
    FROM "QueueTicket" t JOIN "Staff" s ON s."staff_id" = t."override_by_staff_id"
    WHERE t."is_emergency_override"
      AND t."queue_date" BETWEEN ${periods.window.start}::date AND ${periods.window.end}::date
    GROUP BY 1, 2
    ORDER BY count DESC, name ASC, staff_id ASC`;
}

const DUE_STATUSES = new Set(["completed", "checked_in", "no_show"]);

export async function loadDashboard(date: ClinicDay) {
  const periods = dashboardPeriods(date);
  const [visits, doctors, cancellations, reschedules, arrivals, waits, overrides, suggested] = await Promise.all([
    visitRows(periods),
    doctorRows(periods),
    cancellationDays(periods),
    rescheduleDays(periods),
    arrivalCells(periods),
    waitDays(periods),
    overrideRows(periods),
    countSuggested(clinicNow()),
  ]);

  const visitsOn = (day: ClinicDay, channel?: VisitRow["channel"]) =>
    visits
      .filter((row) => row.day === day && row.status !== "cancelled" && (!channel || row.channel === channel))
      .reduce((sum, row) => sum + row.n, 0);

  // KPI: walk-ins against the mean of the 4 previous same weekdays.
  const walkIns = visitsOn(date, "walk_in");
  const baselineMean = periods.baselineDays.reduce((sum, day) => sum + visitsOn(day, "walk_in"), 0) / periods.baselineDays.length;

  // KPI: no-show rate over D's due online bookings.
  const dueRows = visits.filter((row) => row.day === date && row.channel === "online" && DUE_STATUSES.has(row.status));
  const due = dueRows.reduce((sum, row) => sum + row.n, 0);
  const noShows = dueRows.filter((row) => row.status === "no_show").reduce((sum, row) => sum + row.n, 0);

  // KPI: average wait on D against the latest earlier day with called tickets.
  const today = waits.find((row) => row.day === date);
  const previous = waits.find((row) => row.day < date && row.called > 0);
  const minutes = today ? meanWaitMinutes(today.total_seconds, today.called) : null;
  const compareMinutes = previous ? meanWaitMinutes(previous.total_seconds, previous.called) : null;

  // Daily volume for D's week.
  const weekDays = Array.from({ length: 7 }, (_, index) => addDays(periods.week.start, index));
  const shownWeekdays = weekdaysToShow((weekday) => visitsOn(weekDays[weekday - 1]) > 0);
  const dailyVolume = shownWeekdays.map((weekday) => {
    const day = weekDays[weekday - 1];
    return {
      date: day,
      weekday,
      total: visitsOn(day),
      online: visitsOn(day, "online"),
      walk_in: visitsOn(day, "walk_in"),
      no_shows: visits.filter((row) => row.day === day && row.status === "no_show").reduce((sum, row) => sum + row.n, 0),
    };
  });

  const weekIndex = (day: string) => Math.floor((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${periods.window.start}T00:00:00Z`)) / (7 * 86_400_000));
  const cancelVsReschedule = periods.weekStarts.map((weekStart, index) => ({
    week_start: weekStart,
    cancellations: cancellations.filter((row) => weekIndex(row.day) === index).reduce((sum, row) => sum + row.n, 0),
    reschedules: reschedules.filter((row) => weekIndex(row.day) === index).reduce((sum, row) => sum + row.n, 0),
  }));

  return {
    date,
    week: periods.week,
    window: periods.window,
    kpis: {
      walk_ins: { count: walkIns, baseline_avg: roundTo1dp(baselineMean), delta_pct: deltaPct(walkIns, baselineMean) },
      no_show: { rate: ratePct(noShows, due), no_shows: noShows, due, target: NO_SHOW_TARGET_PCT },
      avg_wait: {
        minutes,
        compare_date: minutes !== null && previous ? previous.day : null,
        compare_minutes: minutes !== null ? compareMinutes : null,
        delta_minutes: minutes !== null && compareMinutes !== null ? minutes - compareMinutes : null,
      },
      suggested_accounts: { count: suggested },
    },
    daily_volume: dailyVolume,
    visits_by_doctor: {
      total: doctors.reduce((sum, row) => sum + row.visits, 0),
      doctors: doctors.map((row) => ({ doctor_id: row.doctor_id, name: row.name, visits: row.visits })),
    },
    cancel_vs_reschedule: cancelVsReschedule,
    peak_hours: peakHourGrid(arrivals),
    overrides: overrides.map((row) => ({
      staff_id: row.staff_id,
      name: row.name,
      count: row.count,
      last_override_date: row.last_override_date,
    })),
  };
}

export type DashboardPayload = Awaited<ReturnType<typeof loadDashboard>>;
