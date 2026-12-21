import { AccountStatus, ModerationActionType, Prisma, SuspensionOutcome } from "@prisma/client";
import { prisma } from "../db";
import { mapStatusFromOutcome } from "../moderation/mapping";
import { clinicNow } from "../queue/routes";

// F-12 + F-19 review actions. Each action runs in one transaction under a
// patient-scoped advisory lock, re-reads the account inside it, and writes the
// SuspensionRecord/Patient change together with one ModerationAction
// (FR-MED-16, FR-MED-17).

export type ReviewAction = "suspend" | "warn" | "keep_suspended" | "reinstate";

export type ActionInput = {
  staffId: string;
  notes?: string;
  // The suspension reason (suspend only, F-12 contract).
  reason?: string;
  // The status the reviewer saw. A different status means another admin acted first.
  expectedStatus?: AccountStatus;
};

export type ActionResult =
  | { kind: "ok"; action: ModerationActionType; suspension: Prisma.SuspensionRecordGetPayload<object> | null }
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

function planFor(action: ReviewAction, status: AccountStatus, input: ActionInput): Plan | { error: string } {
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

export async function runReviewAction(patientId: string, action: ReviewAction, input: ActionInput): Promise<ActionResult> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`moderation:${patientId}`}))`;
    const patient = await tx.patient.findUnique({ where: { patient_id: patientId }, select: { account_status: true } });
    if (!patient) return { kind: "not_found" as const };
    if (input.expectedStatus && input.expectedStatus !== patient.account_status) return { kind: "changed" as const };

    const plan = planFor(action, patient.account_status, input);
    if ("error" in plan) return { kind: "conflict" as const, error: plan.error };

    const records = plan.from ? await openRecords(tx, patientId, plan.from) : await openRecords(tx, patientId, SuspensionOutcome.suspended);
    if (plan.from && records.length === 0) {
      return { kind: "conflict" as const, error: action === "suspend" ? "No pending flag to review" : "Account has no active suspension to review" };
    }
    const latestId = records[0]?.suspension_id ?? null;
    // One instant for the record review and the action, so the timeline can pair them.
    // It is kept strictly after the patient's previous action (safe under the lock),
    // so "latest action" never depends on two actions sharing a millisecond.
    const previous = await tx.moderationAction.findFirst({
      where: { patient_id: patientId },
      orderBy: { created_at: "desc" },
      select: { created_at: true },
    });
    let reviewedAt = clinicNow();
    if (previous && previous.created_at >= reviewedAt) reviewedAt = new Date(previous.created_at.getTime() + 1);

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
  });
}
