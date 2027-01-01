import { AccountStatus, ModerationActionType, Prisma, SuspensionOutcome } from "@prisma/client";
import { prisma } from "../db";
import { mapStatusFromOutcome } from "../moderation/mapping";
import { clinicNow } from "../queue/routes";
import { decideSummary, lockModeration, openSummary } from "./ai-summary";
import { isSuggested } from "./review";

// F-12, F-19 and F-20 review actions. Each action runs in one transaction under a
// patient-scoped advisory lock, re-reads the account inside it, and writes the
// SuspensionRecord/Patient change together with one ModerationAction
// (FR-MED-16, FR-MED-17). Flagging is the exception: its SuspensionRecord is
// already the timeline event, so it writes no ModerationAction.

type RecordAction = "suspend" | "warn" | "keep_suspended" | "reinstate";
export type ReviewAction = RecordAction | "flag" | "dismiss_suggestion";

export type ActionInput = {
  staffId: string;
  notes?: string;
  // The suspension reason (F-12 contract) or the flagging reason (FR-AIR-04).
  reason?: string;
  // The status the reviewer saw. A different status means another admin acted first.
  expectedStatus?: AccountStatus;
  // The AI summary on screen when the admin acted (FR-AIR-10).
  summaryId?: string;
};

export type ActionResult =
  | { kind: "ok"; action: ModerationActionType | "flagged"; suspension: Prisma.SuspensionRecordGetPayload<object> | null }
  | { kind: "not_found" }
  | { kind: "changed" }
  | { kind: "conflict"; error: string };

export const CHANGED_ERROR = "Account changed. Reload and try again.";

type Tx = Prisma.TransactionClient;

// The records a review resolves: every open record of the current state, so a
// patient flagged several times is not left with stray pending records.
async function openRecords(tx: Tx, patientId: string, outcome: SuspensionOutcome) {
  return tx.suspensionRecord.findMany({
    where: { patient_id: patientId, outcome },
    orderBy: { flagged_at: "desc" },
    select: { suspension_id: true },
  });
}

type Plan = {
  from: SuspensionOutcome | null;
  to: SuspensionOutcome | null;
  action: ModerationActionType;
  patientData: Prisma.PatientUpdateInput | null;
};

function planFor(action: RecordAction, status: AccountStatus, input: ActionInput): Plan | { error: string } {
  switch (action) {
    case "suspend":
      if (status === "suspended") return { error: "Account is already suspended" };
      if (status !== "flagged") return { error: "No pending flag to review" };
      return {
        from: SuspensionOutcome.pending,
        to: SuspensionOutcome.suspended,
        action: ModerationActionType.suspended,
        patientData: { account_status: mapStatusFromOutcome(SuspensionOutcome.suspended), suspension_reason: input.reason },
      };
    case "warn":
      if (status !== "flagged" && status !== "suspended") return { error: "Account has nothing to warn about" };
      return {
        from: status === "flagged" ? SuspensionOutcome.pending : SuspensionOutcome.suspended,
        to: SuspensionOutcome.warned,
        action: ModerationActionType.warned,
        patientData: { account_status: mapStatusFromOutcome(SuspensionOutcome.warned), suspension_reason: null },
      };
    case "keep_suspended":
      if (status !== "suspended") return { error: "Account has no active suspension to review" };
      return { from: null, to: null, action: ModerationActionType.kept_suspended, patientData: null };
    case "reinstate":
      if (status === "suspended") {
        return {
          from: SuspensionOutcome.suspended,
          to: SuspensionOutcome.reinstated,
          action: ModerationActionType.reinstated,
          patientData: { account_status: mapStatusFromOutcome(SuspensionOutcome.reinstated) },
        };
      }
      if (status === "flagged") {
        return {
          from: SuspensionOutcome.pending,
          to: SuspensionOutcome.reinstated,
          action: ModerationActionType.flag_cleared,
          patientData: { account_status: mapStatusFromOutcome(SuspensionOutcome.reinstated), suspension_reason: null },
        };
      }
      return { error: "Account has no active suspension to review" };
  }
}

// One instant for the record review and the action, so the timeline can pair them.
// It is kept strictly after the patient's previous action (safe under the lock),
// so "latest action" never depends on two actions sharing a millisecond.
async function nextInstant(tx: Tx, patientId: string): Promise<Date> {
  const previous = await tx.moderationAction.findFirst({
    where: { patient_id: patientId },
    orderBy: { created_at: "desc" },
    select: { created_at: true },
  });
  const now = clinicNow();
  return previous && previous.created_at >= now ? new Date(previous.created_at.getTime() + 1) : now;
}

// FR-AIR-04: an admin raises a flag; the account then goes through the usual F-19 review.
async function flagAccount(tx: Tx, patientId: string, status: AccountStatus, reason: string): Promise<ActionResult> {
  if (status !== "active") return { kind: "conflict", error: "Only an active account can be flagged" };
  const suspension = await tx.suspensionRecord.create({
    data: {
      patient_id: patientId,
      flagging_reason: reason,
      triggered_by: "staff",
      outcome: SuspensionOutcome.pending,
      flagged_at: await nextInstant(tx, patientId),
    },
  });
  await tx.patient.update({
    where: { patient_id: patientId },
    data: { account_status: mapStatusFromOutcome(SuspensionOutcome.pending), suspension_reason: reason },
  });
  return { kind: "ok", action: "flagged", suspension };
}

// FR-AIR-03: the dismissal is a review decision, so the patient returns only after a new incident.
async function dismissSuggestion(tx: Tx, patientId: string, input: ActionInput): Promise<ActionResult> {
  if (!(await isSuggested(tx, patientId, clinicNow()))) {
    return { kind: "conflict", error: "Account is not suggested for review" };
  }
  await tx.moderationAction.create({
    data: {
      patient_id: patientId,
      action: ModerationActionType.suggestion_dismissed,
      staff_id: input.staffId,
      notes: input.notes ?? null,
      created_at: await nextInstant(tx, patientId),
    },
  });
  return { kind: "ok", action: ModerationActionType.suggestion_dismissed, suspension: null };
}

async function applyAction(tx: Tx, patientId: string, action: ReviewAction, input: ActionInput): Promise<ActionResult> {
  const patient = await tx.patient.findUnique({
    where: { patient_id: patientId, erased_at: null },
    select: { account_status: true },
  });
  if (!patient) return { kind: "not_found" as const };
  if (input.expectedStatus && input.expectedStatus !== patient.account_status) return { kind: "changed" as const };

  if (action === "flag") return flagAccount(tx, patientId, patient.account_status, input.reason!);
  if (action === "dismiss_suggestion") return dismissSuggestion(tx, patientId, input);

  const plan = planFor(action, patient.account_status, input);
  if ("error" in plan) return { kind: "conflict" as const, error: plan.error };

  const records = plan.from ? await openRecords(tx, patientId, plan.from) : await openRecords(tx, patientId, SuspensionOutcome.suspended);
  if (plan.from && records.length === 0) {
    return { kind: "conflict" as const, error: action === "suspend" ? "No pending flag to review" : "Account has no active suspension to review" };
  }
  const latestId = records[0]?.suspension_id ?? null;
  const reviewedAt = await nextInstant(tx, patientId);

  if (plan.from && plan.to) {
    await tx.suspensionRecord.updateMany({
      where: { suspension_id: { in: records.map((record) => record.suspension_id) } },
      data: { outcome: plan.to, reviewed_by_staff_id: input.staffId, reviewed_at: reviewedAt, admin_notes: input.notes ?? null },
    });
  }
  if (plan.patientData) await tx.patient.update({ where: { patient_id: patientId }, data: plan.patientData });
  await tx.moderationAction.create({
    data: {
      patient_id: patientId,
      suspension_id: latestId,
      action: plan.action,
      staff_id: input.staffId,
      notes: input.notes ?? input.reason ?? null,
      created_at: reviewedAt,
    },
  });
  const suspension = latestId ? await tx.suspensionRecord.findUnique({ where: { suspension_id: latestId } }) : null;
  return { kind: "ok" as const, action: plan.action, suspension };
}

export async function runReviewAction(patientId: string, action: ReviewAction, input: ActionInput): Promise<ActionResult> {
  return prisma.$transaction(async (tx) => {
    await lockModeration(tx, patientId);
    // Read before the action, which changes the facts the summary was based on.
    const summaryId = input.summaryId ? await openSummary(tx, patientId, input.summaryId, clinicNow()) : null;
    const result = await applyAction(tx, patientId, action, input);
    if (summaryId && result.kind === "ok") await decideSummary(tx, summaryId, result.action, input.staffId, clinicNow());
    return result;
  });
}
