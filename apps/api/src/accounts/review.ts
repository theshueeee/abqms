import { AppointmentStatus, ModerationActionType, Prisma, SuspensionOutcome } from "@prisma/client";
import { prisma } from "../db";
import {
  SIGNAL_WINDOW_DAYS,
  SignalCounts,
  classifyCancellation,
  minutesBefore,
  signalWindowStart,
  strongestSignal,
} from "../moderation/signals";

// F-19 read side: the mediation portal table (`GET /accounts/review`) and one
// patient's incident timeline (`GET /accounts/:id/timeline`).

export const PAGE_SIZE = 10;
export type ReviewTab = "all" | "flagged" | "suspended" | "warned";
export type ReviewStatus = "flagged" | "suspended" | "warned" | "active";

// The patient fields the portal shows. The ID type, password hash and
// suspension_reason stay internal (api/accounts.md).
const patientFields = {
  patient_id: true,
  full_name: true,
  email: true,
  phone_number: true,
  account_status: true,
  last_known_id_number: true,
} satisfies Prisma.PatientSelect;

const recordFields = {
  suspension_id: true,
  flagging_reason: true,
  triggered_by: true,
  flagged_at: true,
  reviewed_at: true,
  outcome: true,
  admin_notes: true,
  reviewed_by: { select: { full_name: true } },
} satisfies Prisma.SuspensionRecordSelect;

const actionFields = {
  action_id: true,
  action: true,
  notes: true,
  created_at: true,
  suspension_id: true,
  staff: { select: { full_name: true } },
} satisfies Prisma.ModerationActionSelect;

type PatientRow = Prisma.PatientGetPayload<{ select: typeof patientFields }>;
type RecordRow = Prisma.SuspensionRecordGetPayload<{ select: typeof recordFields }>;
type ActionRow = Prisma.ModerationActionGetPayload<{ select: typeof actionFields }>;

export function publicPatient(patient: PatientRow) {
  return {
    patient_id: patient.patient_id,
    full_name: patient.full_name,
    ic_number: patient.last_known_id_number ?? null,
    phone_number: patient.phone_number,
    email: patient.email,
    account_status: patient.account_status,
  };
}

// Flagged and Suspended come from account_status. Warned means the latest
// record (by flagged_at) is `warned` and was reviewed within the window.
export function reviewStatusOf(patient: PatientRow, records: RecordRow[], windowStart: Date): ReviewStatus {
  if (patient.account_status === "flagged") return "flagged";
  if (patient.account_status === "suspended") return "suspended";
  const latest = [...records].sort((a, b) => b.flagged_at.getTime() - a.flagged_at.getTime())[0];
  if (latest?.outcome === SuspensionOutcome.warned && latest.reviewed_at && latest.reviewed_at >= windowStart) {
    return "warned";
  }
  return "active";
}

const ACTION_TITLES: Record<ModerationActionType, string> = {
  suspended: "Account suspended",
  reinstated: "Account reinstated",
  flag_cleared: "Flag cleared",
  warned: "Warning issued",
  kept_suspended: "Kept suspended",
};

const ACTION_LABELS: Record<ModerationActionType, string> = {
  suspended: "Suspended by",
  reinstated: "Reinstated by",
  flag_cleared: "Flag cleared by",
  warned: "Warned by",
  kept_suspended: "Kept suspended by",
};

type ModerationEvent = {
  type: "flagged" | ModerationActionType;
  at: Date;
  source: string;
  by: string | null;
  title: string;
  label: string;
  details: Record<string, string | null>;
};

// Moderation events for one patient. Reviews made before F-19 have no
// ModerationAction, so a reviewed record with no action at the same instant
// falls back to its own review fields.
function moderationEvents(records: RecordRow[], actions: ActionRow[]): ModerationEvent[] {
  const events: ModerationEvent[] = [];
  const actionTimes = new Set(actions.map((action) => action.created_at.getTime()));
  for (const record of records) {
    const system = record.triggered_by === "system";
    events.push({
      type: "flagged",
      at: record.flagged_at,
      source: system ? "System" : "Staff",
      by: null,
      title: system ? "Flagged automatically" : "Flagged by staff",
      label: system ? "System flagged" : "Flagged by staff",
      details: { reason: record.flagging_reason },
    });
    const legacy = record.reviewed_at && !actionTimes.has(record.reviewed_at.getTime());
    if (legacy && record.outcome !== SuspensionOutcome.pending) {
      const type = record.outcome as ModerationActionType;
      const name = record.reviewed_by?.full_name ?? "Admin";
      events.push({
        type,
        at: record.reviewed_at!,
        source: name,
        by: name,
        title: ACTION_TITLES[type],
        label: `${ACTION_LABELS[type]} ${name}`,
        details: { notes: record.admin_notes },
      });
    }
  }
  for (const action of actions) {
    const name = action.staff.full_name;
    events.push({
      type: action.action,
      at: action.created_at,
      source: name,
      by: name,
      title: ACTION_TITLES[action.action],
      label: `${ACTION_LABELS[action.action]} ${name}`,
      details: { notes: action.notes },
    });
  }
  // Newest first; on a tie an action outranks the flag it reviewed.
  return events.sort((a, b) => b.at.getTime() - a.at.getTime() || Number(a.type === "flagged") - Number(b.type === "flagged"));
}

function matchesQuery(patient: PatientRow, q: string): boolean {
  const needle = q.toLowerCase();
  const ic = (patient.last_known_id_number ?? "").toLowerCase();
  return (
    patient.full_name.toLowerCase().includes(needle) ||
    ic.includes(needle) ||
    (needle.replace(/-/g, "").length > 0 && ic.replace(/-/g, "").includes(needle.replace(/-/g, "")))
  );
}

// FR-MED-06: late cancellations, no-shows and reschedules over the window, for
// a page of patients. Cancellations made after the check-in window closed
// (including the decline path) count as no-shows, never as late.
async function signalCounts(patientIds: string[], now: Date): Promise<Map<string, SignalCounts>> {
  const windowStart = signalWindowStart(now);
  const counts = new Map(patientIds.map((id) => [id, { late_cancellations: 0, no_shows: 0, reschedules: 0 }]));
  if (patientIds.length === 0) return counts;
  const [cancelled, noShows, reschedules] = await Promise.all([
    prisma.appointment.findMany({
      where: { patient_id: { in: patientIds }, status: AppointmentStatus.cancelled, cancelled_at: { gte: windowStart } },
      select: { patient_id: true, scheduled_datetime: true, cancelled_at: true },
    }),
    prisma.appointment.groupBy({
      by: ["patient_id"],
      where: { patient_id: { in: patientIds }, status: AppointmentStatus.no_show, scheduled_datetime: { gte: windowStart } },
      _count: { _all: true },
    }),
    prisma.rescheduleLog.groupBy({
      by: ["patient_id"],
      where: { patient_id: { in: patientIds }, rescheduled_at: { gte: windowStart } },
      _count: { _all: true },
    }),
  ]);
  for (const row of cancelled) {
    const kind = classifyCancellation(row.scheduled_datetime, row.cancelled_at);
    if (kind === "late_cancellation") counts.get(row.patient_id)!.late_cancellations += 1;
    if (kind === "no_show") counts.get(row.patient_id)!.no_shows += 1;
  }
  for (const row of noShows) counts.get(row.patient_id)!.no_shows += row._count._all;
  for (const row of reschedules) counts.get(row.patient_id)!.reschedules += row._count._all;
  return counts;
}

export type ReviewQuery = { status: ReviewTab; q?: string; page: number };

export async function listReview(query: ReviewQuery, now: Date) {
  const windowStart = signalWindowStart(now);
  const candidates = await prisma.patient.findMany({
    where: {
      OR: [
        { account_status: { in: ["flagged", "suspended"] } },
        { suspension_records: { some: { outcome: SuspensionOutcome.warned, reviewed_at: { gte: windowStart } } } },
      ],
    },
    select: {
      ...patientFields,
      suspension_records: { select: recordFields },
      moderation_actions: { select: actionFields, orderBy: { created_at: "desc" }, take: 1 },
    },
  });

  const rows = candidates
    .map(({ suspension_records, moderation_actions, ...patient }) => {
      const status = reviewStatusOf(patient, suspension_records, windowStart);
      const latest = moderationEvents(suspension_records, moderation_actions)[0];
      return { patient, status, latest };
    })
    .filter((row) => row.status !== "active");

  const counts = { all: rows.length, flagged: 0, suspended: 0, warned: 0 };
  for (const row of rows) counts[row.status as Exclude<ReviewStatus, "active">] += 1;

  const filtered = rows
    .filter((row) => query.status === "all" || row.status === query.status)
    .filter((row) => !query.q || matchesQuery(row.patient, query.q))
    .sort((a, b) => (b.latest?.at.getTime() ?? 0) - (a.latest?.at.getTime() ?? 0) || a.patient.full_name.localeCompare(b.patient.full_name));

  const pageRows = filtered.slice((query.page - 1) * PAGE_SIZE, query.page * PAGE_SIZE);
  const signals = await signalCounts(pageRows.map((row) => row.patient.patient_id), now);

  return {
    items: pageRows.map((row) => {
      const counts = signals.get(row.patient.patient_id)!;
      return {
        patient: publicPatient(row.patient),
        review_status: row.status,
        signals: { ...counts, strongest: strongestSignal(counts), window_days: SIGNAL_WINDOW_DAYS },
        last_action: row.latest ? { label: row.latest.label, at: row.latest.at, by: row.latest.by } : null,
      };
    }),
    counts,
    page: query.page,
    page_size: PAGE_SIZE,
    total: filtered.length,
  };
}

const visitFields = {
  appointment_id: true,
  scheduled_datetime: true,
  cancelled_at: true,
  updated_at: true,
  appointment_type: { select: { appointment_type: true } },
  doctor: { select: { full_name: true } },
  cancellation_reason: { select: { reason_text: true } },
} satisfies Prisma.AppointmentSelect;

type VisitRow = Prisma.AppointmentGetPayload<{ select: typeof visitFields }>;

function visitTitle(visit: Pick<VisitRow, "appointment_type" | "doctor">): string {
  return `${visit.appointment_type.appointment_type} - ${visit.doctor.full_name}`;
}

const SOURCES = { late_cancellation: "Late Cancellation", cancellation: "Cancellation", no_show: "No-show" } as const;

// FR-MED-07/08. Null when the patient does not exist.
export async function patientTimeline(patientId: string, now: Date) {
  const windowStart = signalWindowStart(now);
  const patient = await prisma.patient.findUnique({
    where: { patient_id: patientId },
    select: {
      ...patientFields,
      suspension_records: { select: recordFields },
      moderation_actions: { select: actionFields },
    },
  });
  if (!patient) return null;
  const { suspension_records, moderation_actions, ...base } = patient;

  const [cancelled, noShows, reschedules] = await Promise.all([
    prisma.appointment.findMany({
      where: {
        patient_id: patientId,
        status: AppointmentStatus.cancelled,
        OR: [{ cancelled_at: { gte: windowStart } }, { cancelled_at: null, updated_at: { gte: windowStart } }],
      },
      select: visitFields,
    }),
    prisma.appointment.findMany({
      where: { patient_id: patientId, status: AppointmentStatus.no_show, scheduled_datetime: { gte: windowStart } },
      select: visitFields,
    }),
    prisma.rescheduleLog.findMany({
      where: { patient_id: patientId, rescheduled_at: { gte: windowStart } },
      select: {
        reschedule_id: true,
        rescheduled_at: true,
        old_scheduled_datetime: true,
        new_scheduled_datetime: true,
        appointment: { select: { appointment_type: { select: { appointment_type: true } }, doctor: { select: { full_name: true } } } },
      },
    }),
  ]);

  const events: { type: string; at: Date; source: string; title: string; details: Record<string, unknown> }[] =
    moderationEvents(suspension_records, moderation_actions).map(({ type, at, source, title, details }) => ({
      type,
      at,
      source,
      title,
      details,
    }));

  for (const visit of cancelled) {
    const kind = classifyCancellation(visit.scheduled_datetime, visit.cancelled_at);
    events.push({
      type: kind,
      at: visit.cancelled_at ?? visit.updated_at,
      source: SOURCES[kind],
      title: visitTitle(visit),
      details: {
        service: visit.appointment_type.appointment_type,
        doctor: visit.doctor.full_name,
        scheduled_datetime: visit.scheduled_datetime,
        reason_text: visit.cancellation_reason?.reason_text ?? null,
        minutes_before: minutesBefore(visit.scheduled_datetime, visit.cancelled_at),
      },
    });
  }
  for (const visit of noShows) {
    events.push({
      type: "no_show",
      at: visit.scheduled_datetime,
      source: SOURCES.no_show,
      title: visitTitle(visit),
      details: {
        service: visit.appointment_type.appointment_type,
        doctor: visit.doctor.full_name,
        scheduled_datetime: visit.scheduled_datetime,
      },
    });
  }
  for (const log of reschedules) {
    events.push({
      type: "reschedule",
      at: log.rescheduled_at,
      source: "Reschedule",
      title: visitTitle(log.appointment),
      details: {
        service: log.appointment.appointment_type.appointment_type,
        doctor: log.appointment.doctor.full_name,
        old_scheduled_datetime: log.old_scheduled_datetime,
        new_scheduled_datetime: log.new_scheduled_datetime,
      },
    });
  }

  events.sort((a, b) => b.at.getTime() - a.at.getTime());
  return {
    patient: publicPatient(base),
    review_status: reviewStatusOf(base, suspension_records, windowStart),
    events,
  };
}
