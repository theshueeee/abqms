import { AccountStatus, AppointmentStatus, ModerationActionType, Prisma, SuspensionOutcome } from "@prisma/client";
import { prisma } from "../db";
import {
  CHECKIN_WINDOW_MS,
  SIGNAL_WINDOW_DAYS,
  SignalCounts,
  classifyCancellation,
  concernLevel,
  minutesBefore,
  signalWindowStart,
  strongestSignal,
} from "../moderation/signals";

// F-19 read side: the mediation portal table (`GET /accounts/review`) and one
// patient's incident timeline (`GET /accounts/:id/timeline`). F-20 adds the concern
// level and the Suggested tab.

export const PAGE_SIZE = 10;
export type ReviewTab = "all" | "suggested" | "flagged" | "suspended" | "warned";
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
  suggestion_dismissed: "Suggestion dismissed",
};

const ACTION_LABELS: Record<ModerationActionType, string> = {
  suspended: "Suspended by",
  reinstated: "Reinstated by",
  flag_cleared: "Flag cleared by",
  warned: "Warned by",
  kept_suspended: "Kept suspended by",
  suggestion_dismissed: "Suggestion dismissed by",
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
// `latestIncident` is when the newest no-show or late cancellation happened; a missed visit
// counts from the end of its check-in window (FR-AIR-02).
type Behaviour = { counts: SignalCounts; latestIncident: Date | null };

export async function behaviourOf(client: Prisma.TransactionClient, patientIds: string[], now: Date): Promise<Map<string, Behaviour>> {
  const windowStart = signalWindowStart(now);
  const behaviour = new Map<string, Behaviour>(
    patientIds.map((id) => [id, { counts: { late_cancellations: 0, no_shows: 0, reschedules: 0 }, latestIncident: null }]),
  );
  if (patientIds.length === 0) return behaviour;
  const incident = (entry: Behaviour, at: Date) => {
    if (!entry.latestIncident || at > entry.latestIncident) entry.latestIncident = at;
  };
  const [cancelled, noShows, reschedules] = await Promise.all([
    client.appointment.findMany({
      where: { patient_id: { in: patientIds }, status: AppointmentStatus.cancelled, cancelled_at: { gte: windowStart } },
      select: { patient_id: true, scheduled_datetime: true, cancelled_at: true },
    }),
    client.appointment.groupBy({
      by: ["patient_id"],
      where: { patient_id: { in: patientIds }, status: AppointmentStatus.no_show, scheduled_datetime: { gte: windowStart } },
      _count: { _all: true },
      _max: { scheduled_datetime: true },
    }),
    client.rescheduleLog.groupBy({
      by: ["patient_id"],
      where: { patient_id: { in: patientIds }, rescheduled_at: { gte: windowStart } },
      _count: { _all: true },
    }),
  ]);
  for (const row of cancelled) {
    const kind = classifyCancellation(row.scheduled_datetime, row.cancelled_at);
    if (kind === "cancellation") continue;
    const entry = behaviour.get(row.patient_id)!;
    if (kind === "late_cancellation") entry.counts.late_cancellations += 1;
    else entry.counts.no_shows += 1;
    incident(entry, row.cancelled_at!);
  }
  for (const row of noShows) {
    const entry = behaviour.get(row.patient_id)!;
    entry.counts.no_shows += row._count._all;
    incident(entry, new Date(row._max.scheduled_datetime!.getTime() + CHECKIN_WINDOW_MS));
  }
  for (const row of reschedules) behaviour.get(row.patient_id)!.counts.reschedules += row._count._all;
  return behaviour;
}

const publicSignals = (counts: SignalCounts) => ({
  ...counts,
  strongest: strongestSignal(counts),
  window_days: SIGNAL_WINDOW_DAYS,
});

/**
 * FR-AIR-02: an active account at Medium or High with an incident since its last review decision,
 * so a warned, cleared or dismissed patient comes back only after something new happens.
 */
function needsReview(status: AccountStatus, behaviour: Behaviour, decisions: (Date | null)[]): boolean {
  if (status !== "active" || !behaviour.latestIncident || concernLevel(behaviour.counts) === "low") return false;
  return decisions.every((decision) => !decision || behaviour.latestIncident! > decision);
}

/** Whether the patient is suggested right now, read inside the caller's transaction. */
export async function isSuggested(client: Prisma.TransactionClient, patientId: string, now: Date): Promise<boolean> {
  const patient = await client.patient.findUniqueOrThrow({
    where: { patient_id: patientId },
    select: {
      account_status: true,
      suspension_records: { select: { reviewed_at: true } },
      moderation_actions: { select: { created_at: true }, orderBy: { created_at: "desc" }, take: 1 },
    },
  });
  const behaviour = (await behaviourOf(client, [patientId], now)).get(patientId)!;
  return needsReview(patient.account_status, behaviour, [
    ...patient.moderation_actions.map((action) => action.created_at),
    ...patient.suspension_records.map((record) => record.reviewed_at),
  ]);
}

const listFields = {
  ...patientFields,
  suspension_records: { select: recordFields },
  moderation_actions: { select: actionFields, orderBy: { created_at: "desc" }, take: 1 },
} satisfies Prisma.PatientSelect;

type ListedPatient = Prisma.PatientGetPayload<{ select: typeof listFields }>;

function listRow({ suspension_records, moderation_actions, ...patient }: ListedPatient, windowStart: Date) {
  return {
    patient,
    status: reviewStatusOf(patient, suspension_records, windowStart),
    latest: moderationEvents(suspension_records, moderation_actions)[0],
  };
}

type ListRow = ReturnType<typeof listRow>;

// FR-AIR-02: High first, then the newest incident.
async function suggestedRows(now: Date): Promise<ListRow[]> {
  const windowStart = signalWindowStart(now);
  const candidates = await prisma.patient.findMany({
    where: {
      account_status: "active",
      erased_at: null,
      appointments: {
        some: {
          OR: [
            { status: AppointmentStatus.no_show, scheduled_datetime: { gte: windowStart } },
            { status: AppointmentStatus.cancelled, cancelled_at: { gte: windowStart } },
          ],
        },
      },
    },
    select: listFields,
  });
  const behaviour = await behaviourOf(prisma, candidates.map((patient) => patient.patient_id), now);
  const high = (row: ListRow) => Number(concernLevel(behaviour.get(row.patient.patient_id)!.counts) === "high");
  const incidentAt = (row: ListRow) => behaviour.get(row.patient.patient_id)!.latestIncident!.getTime();
  return candidates
    .filter((patient) => needsReview(patient.account_status, behaviour.get(patient.patient_id)!, [
      ...patient.moderation_actions.map((action) => action.created_at),
      ...patient.suspension_records.map((record) => record.reviewed_at),
    ]))
    .map((patient) => listRow(patient, windowStart))
    .sort((a, b) => high(b) - high(a) || incidentAt(b) - incidentAt(a) || a.patient.full_name.localeCompare(b.patient.full_name));
}

export type ReviewQuery = { status: ReviewTab; q?: string; page: number };

export async function listReview(query: ReviewQuery, now: Date) {
  const windowStart = signalWindowStart(now);
  const [suggested, candidates] = await Promise.all([suggestedRows(now), prisma.patient.findMany({
    where: {
      OR: [
        { account_status: { in: ["flagged", "suspended"] } },
        { suspension_records: { some: { outcome: SuspensionOutcome.warned, reviewed_at: { gte: windowStart } } } },
      ],
    },
    select: listFields,
  })]);

  const rows = candidates.map((patient) => listRow(patient, windowStart)).filter((row) => row.status !== "active");

  // Suggestions are not under review yet, so All leaves them out.
  const counts = { all: rows.length, suggested: suggested.length, flagged: 0, suspended: 0, warned: 0 };
  for (const row of rows) counts[row.status as Exclude<ReviewStatus, "active">] += 1;

  const listed = query.status === "suggested" ? suggested : rows
    .filter((row) => query.status === "all" || row.status === query.status)
    .sort((a, b) => (b.latest?.at.getTime() ?? 0) - (a.latest?.at.getTime() ?? 0) || a.patient.full_name.localeCompare(b.patient.full_name));
  const filtered = listed.filter((row) => !query.q || matchesQuery(row.patient, query.q));

  const pageRows = filtered.slice((query.page - 1) * PAGE_SIZE, query.page * PAGE_SIZE);
  const behaviour = await behaviourOf(prisma, pageRows.map((row) => row.patient.patient_id), now);

  return {
    items: pageRows.map((row) => {
      const { counts } = behaviour.get(row.patient.patient_id)!;
      return {
        patient: publicPatient(row.patient),
        review_status: row.status,
        signals: publicSignals(counts),
        concern: concernLevel(counts),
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
    where: { patient_id: patientId, erased_at: null },
    select: {
      ...patientFields,
      ai_consent_at: true,
      suspension_records: { select: recordFields },
      moderation_actions: { select: actionFields },
    },
  });
  if (!patient) return null;
  const { suspension_records, moderation_actions, ai_consent_at, ...base } = patient;

  const [behaviour, suggested, cancelled, noShows, reschedules] = await Promise.all([
    behaviourOf(prisma, [patientId], now),
    isSuggested(prisma, patientId, now),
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
  const { counts } = behaviour.get(patientId)!;
  return {
    patient: publicPatient(base),
    ai_consent: ai_consent_at !== null,
    review_status: reviewStatusOf(base, suspension_records, windowStart),
    signals: publicSignals(counts),
    concern: concernLevel(counts),
    suggested,
    events,
  };
}
