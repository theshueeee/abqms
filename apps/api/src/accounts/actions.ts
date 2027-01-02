import { AccountStatus, ModerationActionType, Prisma, SuspensionOutcome } from "@prisma/client";
import { prisma } from "../db";
import { mapStatusFromOutcome } from "../moderation/mapping";
import { signalReason } from "../moderation/signals";
import { clinicNow } from "../queue/routes";
import { decideSummary, lockModeration, openSummary } from "./ai-summary";
import { behaviourOf, isSuggested } from "./review";

// The two account review actions: suspend a suggested account, and unsuspend it. Each runs in one
// transaction under a patient-scoped advisory lock, re-reads the account inside it, and writes the
// SuspensionRecord/Patient change together with one ModerationAction (FR-MED-16, FR-MED-17).

export type ReviewAction = "suspend" | "reinstate";

export type ActionInput = {
  staffId: string;
  // The status the reviewer saw. A different status means another admin acted first.
  expectedStatus?: AccountStatus;
  // The AI summary on screen when the admin acted (FR-AIR-10).
  summaryId?: string;
};

export type ActionResult =
  | { kind: "ok"; action: "suspended" | "reinstated"; suspension: Prisma.SuspensionRecordGetPayload<object> }
  | { kind: "not_found" }
  | { kind: "changed" }
  | { kind: "conflict"; error: string };

export const CHANGED_ERROR = "Account changed. Reload and try again.";

type Tx = Prisma.TransactionClient;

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

async function suspend(tx: Tx, patientId: string, status: AccountStatus, staffId: string): Promise<ActionResult> {
  if (status === "suspended") return { kind: "conflict", error: "Account is already suspended" };
  const now = clinicNow();
  if (!(await isSuggested(tx, patientId, now))) return { kind: "conflict", error: "Account is not suggested for review" };

  const at = await nextInstant(tx, patientId);
  const reviewed = { outcome: SuspensionOutcome.suspended, reviewed_by_staff_id: staffId, reviewed_at: at };
  // Closes any flag left from before flagging was removed.
  await tx.suspensionRecord.updateMany({ where: { patient_id: patientId, outcome: SuspensionOutcome.pending }, data: reviewed });
  // The reason is the counts that put the account in Suggested.
  const reason = signalReason((await behaviourOf(tx, [patientId], now)).get(patientId)!.counts);
  const suspension = await tx.suspensionRecord.create({
    data: { patient_id: patientId, flagging_reason: reason, triggered_by: "staff", flagged_at: at, ...reviewed },
  });
  await tx.patient.update({
    where: { patient_id: patientId },
    data: { account_status: mapStatusFromOutcome(SuspensionOutcome.suspended), suspension_reason: reason },
  });
  await tx.moderationAction.create({
    data: {
      patient_id: patientId, suspension_id: suspension.suspension_id, action: ModerationActionType.suspended, staff_id: staffId, created_at: at,
    },
  });
  return { kind: "ok", action: "suspended", suspension };
}

async function reinstate(tx: Tx, patientId: string, status: AccountStatus, staffId: string): Promise<ActionResult> {
  const open = { patient_id: patientId, outcome: SuspensionOutcome.suspended };
  const latest = status === "suspended" ? await tx.suspensionRecord.findFirst({ where: open, orderBy: { flagged_at: "desc" } }) : null;
  if (!latest) return { kind: "conflict", error: "Account is not suspended" };

  const at = await nextInstant(tx, patientId);
  // Every open suspension is resolved, so none is left behind.
  await tx.suspensionRecord.updateMany({
    where: open,
    data: { outcome: SuspensionOutcome.reinstated, reviewed_by_staff_id: staffId, reviewed_at: at },
  });
  await tx.patient.update({
    where: { patient_id: patientId },
    data: { account_status: mapStatusFromOutcome(SuspensionOutcome.reinstated), suspension_reason: null },
  });
  await tx.moderationAction.create({
    data: {
      patient_id: patientId, suspension_id: latest.suspension_id, action: ModerationActionType.reinstated, staff_id: staffId, created_at: at,
    },
  });
  const suspension = await tx.suspensionRecord.findUniqueOrThrow({ where: { suspension_id: latest.suspension_id } });
  return { kind: "ok", action: "reinstated", suspension };
}

async function applyAction(tx: Tx, patientId: string, action: ReviewAction, input: ActionInput): Promise<ActionResult> {
  const patient = await tx.patient.findUnique({
    where: { patient_id: patientId, erased_at: null },
    select: { account_status: true },
  });
  if (!patient) return { kind: "not_found" };
  if (input.expectedStatus && input.expectedStatus !== patient.account_status) return { kind: "changed" };
  return (action === "suspend" ? suspend : reinstate)(tx, patientId, patient.account_status, input.staffId);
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
