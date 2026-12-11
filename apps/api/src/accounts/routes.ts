import { Response, Router } from "express";
// Imports Express response and router types used to define and return account-moderation HTTP routes.
import { StaffRole, SuspensionOutcome } from "@prisma/client";
// Imports staff authorization roles and suspension outcome enums used by the moderation workflow.
import { z } from "zod";
// Imports Zod for validating suspension review request bodies.
import { recordAudit } from "../audit";
// Imports the best-effort audit helper used to record privileged account decisions.
import { AuthenticatedRequest, requireAuth } from "../auth/middleware";
// Imports authenticated request types and role-based authentication middleware.
import { prisma } from "../db";
// Imports the shared Prisma client for patient and suspension database operations.
import { mapStatusFromOutcome } from "../moderation/mapping";
// Imports the shared mapping that converts a review outcome into the patient account status.

// OQ-21 decided for F-12: suspension/reinstatement is a privileged compliance
// decision and is admin-only (BR-07). The review queue itself stays readable
// by any staff member so assistants can surface flagged accounts to an admin.
const QUEUE_ROLES = [StaffRole.admin, StaffRole.dental_assistant];
// Allows administrators and dental assistants to view moderation queues.
const REVIEW_ROLES = [StaffRole.admin];
// Restricts suspension and reinstatement actions to administrators.

const suspendSchema = z.object({
  // Defines validation rules for a request that suspends a patient account.
  reason: z.string().trim().min(1).max(2000),
  // Trims the reason, requires text, and limits it to 2,000 characters.
  admin_notes: z.string().trim().max(2000).optional(),
  // Adds an optional trimmed administrator note limited to 2,000 characters.
});
// Closes the suspension-request validation schema.

const reinstateSchema = z.object({
  // Defines validation rules for a request that reinstates a patient account.
  admin_notes: z.string().trim().max(2000).optional(),
  // Allows optional administrative context while limiting it to 2,000 characters.
});
// Closes the reinstatement-request validation schema.

function parse<T>(schema: z.ZodType<T>, value: unknown, response: Response): T | undefined {
  // Validates request data and sends HTTP 400 when the supplied value does not match the schema.
  const result = schema.safeParse(value);
  // Parses the value without throwing so validation failures can become API responses.
  if (!result.success) {
    // Branches when Zod reports one or more invalid fields.
    response.status(400).json({ error: "Invalid request", details: result.error.flatten() });
    // Returns a generic error plus flattened field details to the caller.
    return undefined;
    // Signals that parsing failed and the route handler should stop.
  }
  return result.data;
  // Returns the normalized data from a successful Zod parse.
}
// Closes the reusable request-validation helper.

function parsePatientId(request: AuthenticatedRequest, response: Response): string | undefined {
  // Reads and validates the patient UUID route parameter for moderation endpoints.
  const patientId = typeof request.params.id === "string" ? request.params.id : "";
  // Uses the route parameter as a string or an empty string when it is missing or malformed.
  if (!z.string().uuid().safeParse(patientId).success) {
    // Checks whether the patient ID is a valid UUID.
    response.status(400).json({ error: "Invalid patient id" });
    // Sends HTTP 400 for malformed patient identifiers.
    return undefined;
    // Stops the route after validation failure.
  }
  return patientId;
  // Returns the validated patient UUID.
}
// Closes the patient-ID parsing helper.

type PendingRecord = {
  // Describes only the suspension-record fields needed to review and display a pending flag.
  suspension_id: string;
  // Stores the pending suspension record's unique identifier.
  flagging_reason: string;
  // Stores the reason that caused the account to be flagged.
  triggered_by: "system" | "staff";
  // Records whether the flag was generated automatically or by staff.
  flagged_at: Date;
  // Records when the flag was created.
};
// Closes the pending-record TypeScript shape.

async function latestPendingRecord(patientId: string): Promise<PendingRecord | null> {
  // Finds the most recent pending suspension record for a specific patient.
  return prisma.suspensionRecord.findFirst({
    // Queries the first matching suspension record in the requested ordering.
    where: { patient_id: patientId, outcome: SuspensionOutcome.pending },
    // Matches the patient and limits results to records still awaiting review.
    orderBy: { flagged_at: "desc" },
    // Chooses the newest pending record based on the flag timestamp.
    select: {
      // Restricts the returned fields to the moderation fields needed by callers.
      suspension_id: true,
      // Includes the suspension record ID.
      flagging_reason: true,
      // Includes the original flagging reason.
      triggered_by: true,
      // Includes whether the flag came from the system or staff.
      flagged_at: true,
      // Includes the record creation timestamp.
    },
    // Closes the selected-field projection.
  });
  // Returns the newest pending record or null when no pending flag exists.
}
// Closes the latest-pending-record helper.
export function createAccountsRouter(): Router {
  // Creates and configures the account-moderation Express router.
  const router = Router();
  // Creates an isolated router for the /api/accounts mount point.

  // FR-MOD-02: the queue lists patients with at least one unreviewed flag.
  router.get("/flagged", requireAuth(QUEUE_ROLES), async (_request, response) => {
    // Lists unreviewed flagged accounts for authorized queue viewers.
    try {
      // Separates database and mapping failures from successful queue responses.
      const rows = await prisma.patient.findMany({
        // Queries patients and waits for all matching moderation rows.
        where: { suspension_records: { some: { outcome: SuspensionOutcome.pending } } },
        // Includes only patients that have at least one pending suspension record.
        select: {
          // Limits patient and pending-record fields returned to the moderation UI.
          patient_id: true,
          // Includes the patient's unique identifier.
          full_name: true,
          // Includes the patient's display name.
          email: true,
          // Includes the patient's email for moderation lookup.
          phone_number: true,
          // Includes the patient's phone number for moderation lookup.
          account_status: true,
          // Includes the current account state.
          suspension_reason: true,
          // Includes the reason currently associated with the account.
          suspension_records: {
            // Adds the newest pending flag as a nested related collection.
            where: { outcome: SuspensionOutcome.pending },
            // Filters nested records to pending flags only.
            orderBy: { flagged_at: "desc" },
            // Orders nested records newest first.
            take: 1,
            // Requests only the latest pending flag.
            select: {
              // Restricts nested record fields to the queue information.
              suspension_id: true,
              // Includes the pending record identifier.
              flagging_reason: true,
              // Includes why the account was flagged.
              triggered_by: true,
              // Includes whether the flag was system-generated or staff-created.
              flagged_at: true,
              // Includes when the flag was created.
              admin_notes: true,
              // Includes any notes saved while a prior step was being handled.
            },
            // Closes the nested pending-record field selection.
          },
          // Closes the nested suspension-record relation selection.
        },
        // Closes the patient field-selection object.
        orderBy: { updated_at: "desc" },
        // Sorts patients with the most recently updated account first.
      });
      // Completes the flagged-patient database query.
      const flagged = rows.map((row) => {
        // Separates each nested pending record from the base patient fields.
        const { suspension_records, ...patient } = row;
        // Removes the nested relation into a separate variable for a cleaner response shape.
        return { patient, flag: suspension_records[0] ?? null };
        // Returns patient information together with one latest flag or null.
      });
      // Completes transformation of flagged database rows.
      response.json({ flagged });
      // Sends the transformed flagged-account collection to authorized viewers.
    } catch (error) {
      // Converts unexpected query or transformation failures into an HTTP server error.
      console.error("Flagged-account listing failed", error);
      // Logs the underlying failure for administrators and developers.
      response.status(500).json({ error: "Unable to list flagged accounts" });
      // Returns a generic error without exposing database details.
    }
    // Closes the flagged-account route handler.
  });
  // Completes registration of the flagged-account queue route.

  // FR-MOD-04 support: lists patients under an active suspension so an admin
  // can review and reinstate them. Readable by staff; actions stay admin-only.
  router.get("/suspended", requireAuth(QUEUE_ROLES), async (_request, response) => {
    // Lists patients with an active suspended account state for staff review.
    try {
      // Contains database errors inside a JSON HTTP 500 response.
      const rows = await prisma.patient.findMany({
        // Queries currently suspended patient records.
        where: { account_status: "suspended" },
        // Filters to accounts in the suspended state.
        select: {
          // Restricts the returned fields to moderation and identification data.
          patient_id: true,
          // Includes the patient identifier.
          full_name: true,
          // Includes the patient display name.
          email: true,
          // Includes the patient email.
          phone_number: true,
          // Includes the patient phone number.
          account_status: true,
          // Includes the confirmed suspended status.
          suspension_reason: true,
          // Includes the reason recorded when the account was suspended.
          suspension_records: {
            // Adds the newest active suspension decision to each patient.
            where: { outcome: SuspensionOutcome.suspended },
            // Filters nested records to suspension outcomes.
            orderBy: { reviewed_at: "desc" },
            // Chooses the latest reviewed suspension record.
            take: 1,
            // Returns only one suspension decision.
            select: {
              // Limits nested fields to values needed by the suspended-account queue.
              suspension_id: true,
              // Includes the suspension record identifier.
              flagging_reason: true,
              // Includes the reason that originally triggered the flag.
              triggered_by: true,
              // Includes whether the original flag was generated by system or staff.
              flagged_at: true,
              // Includes when the original flag was created.
              reviewed_at: true,
              // Includes when an administrator reviewed the suspension.
              admin_notes: true,
              // Includes administrative notes attached to the suspension.
            },
            // Closes the nested suspension-record projection.
          },
          // Closes the nested suspension relation.
        },
        // Closes the patient field-selection object.
        orderBy: { updated_at: "desc" },
        // Orders suspended accounts by their most recent update.
      });
      // Completes the suspended-account query.
      const suspended = rows.map((row) => {
        // Separates nested suspension information from patient response fields.
        const { suspension_records, ...patient } = row;
        // Removes suspension_records into a dedicated variable.
        return { patient, record: suspension_records[0] ?? null };
        // Returns each patient with its latest suspension record or null.
      });
      // Completes suspended-row transformation.
      response.json({ suspended });
      // Sends the suspended-account queue to authorized staff.
    } catch (error) {
      // Handles unexpected suspended-account query failures.
      console.error("Suspended-account listing failed", error);
      // Logs the underlying error.
      response.status(500).json({ error: "Unable to list suspended accounts" });
      // Returns a generic HTTP 500 response.
    }
    // Closes the suspended-account handler.
  });
  // Completes registration of the suspended-account queue route.

  // FR-MOD-03 + FR-MOD-05: suspending consumes the pending flag and records
  // the reviewer, timestamp, reason and optional notes, audited (BR-06).
  router.patch("/:id/suspend", requireAuth(REVIEW_ROLES), async (request: AuthenticatedRequest, response) => {
    // Suspends a patient only after administrator authorization and request validation.
    const patientId = parsePatientId(request, response);
    // Reads and validates the patient UUID from the route.
    if (!patientId) return;
    // Stops when the route parameter is invalid.
    const input = parse(suspendSchema, request.body, response);
    // Validates the suspension reason and optional administrator notes.
    if (!input) return;
    // Stops when the suspension body is invalid.

    try {
      // Contains lookup, transaction, audit, and response failures.
      const patient = await prisma.patient.findUnique({ where: { patient_id: patientId } });
      // Loads the patient before confirming whether suspension is possible.
      if (!patient) {
        // Branches when no patient exists for the supplied identifier.
        response.status(404).json({ error: "Patient not found" });
        // Returns HTTP 404 for an unknown patient.
        return;
        // Stops the suspension operation.
      }

      const record = await latestPendingRecord(patientId);
      // Finds the newest pending moderation flag that this suspension would consume.
      if (!record) {
        // Rejects suspension when no reviewable pending flag exists.
        response.status(409).json({
          // Uses HTTP 409 to indicate that the moderation state prevents this action.
          error:
            patient.account_status === "suspended"
              ? "Account is already suspended"
              : "No pending flag to review",
          // Distinguishes an already-suspended account from an account with no pending flag.
        });
        // Sends the state-specific conflict response.
        return;
        // Stops suspension processing.
      }

      const reviewedAt = new Date();
      // Captures one exact review timestamp for the suspension record and transaction.
      const [suspension] = await prisma.$transaction([
        // Runs the suspension record and patient status update atomically.
        prisma.suspensionRecord.update({
          // Updates the specific pending record selected from the moderation queue.
          where: { suspension_id: record.suspension_id },
          // Identifies the record to consume.
          data: {
            // Sets the review outcome and audit fields.
            outcome: SuspensionOutcome.suspended,
            // Marks the record as suspended.
            reviewed_by_staff_id: request.auth!.staffId!,
            // Records the administrator who made the decision.
            reviewed_at: reviewedAt,
            // Records the exact review time.
            admin_notes: input.admin_notes,
            // Stores optional administrator notes.
          },
          // Closes the suspension-record update data.
        }),
        // Separates the record update from the patient-status update in the transaction array.
        prisma.patient.update({
          // Updates the corresponding patient account.
          where: { patient_id: patientId },
          // Identifies the patient to suspend.
          data: {
            // Sets the account state and public suspension reason.
            account_status: mapStatusFromOutcome(SuspensionOutcome.suspended),
            // Converts the suspension outcome to the patient account status.
            suspension_reason: input.reason,
            // Records the administrator-provided suspension reason.
          },
          // Closes the patient update data.
        }),
        // Completes both atomic transaction operations.
      ]);
      // Waits for both operations and extracts the first result, the suspension record.

      await recordAudit(
        // Records the privileged suspension action after the database transaction succeeds.
        request.auth!.staffId!,
        // Identifies the administrator actor.
        "PATCH",
        // Records the HTTP method used for the operation.
        `/accounts/${patientId}/suspend`,
        // Records the affected moderation resource path.
        { patient_id: patientId, suspension_id: suspension.suspension_id, outcome: "suspended" },
        // Adds entity IDs and the resulting outcome to the audit payload.
      );
      // Finishes the audit write.
      response.json({ suspension, patient_id: patientId });
      // Returns the updated suspension record and affected patient ID.
    } catch (error) {
      // Handles database transaction or audit-related route failures.
      console.error("Account suspension failed", error);
      // Logs the underlying suspension failure.
      response.status(500).json({ error: "Unable to suspend account" });
      // Returns a generic HTTP 500 response.
    }
    // Closes the suspension route handler.
  });
  // Completes registration of the suspension route.
// FR-MOD-04 + FR-MOD-05: reinstatement returns the account to active and
  // records the same review fields (audited by BR-06).
  router.patch("/:id/reinstate", requireAuth(REVIEW_ROLES), async (request: AuthenticatedRequest, response) => {
    // Reinstates a suspended patient account only for authorized administrators.
    const patientId = parsePatientId(request, response);
    // Validates the patient UUID route parameter.
    if (!patientId) return;
    // Stops if the patient ID is invalid.
    const input = parse(reinstateSchema, request.body, response);
    // Validates optional administrator notes for reinstatement.
    if (!input) return;
    // Stops if the request body is invalid.

    try {
      // Contains patient lookup, state update, audit, and response handling.
      const patient = await prisma.patient.findUnique({ where: { patient_id: patientId } });
      // Loads the patient before checking whether a reinstatement is applicable.
      if (!patient) {
        // Branches when the supplied patient ID has no record.
        response.status(404).json({ error: "Patient not found" });
        // Returns HTTP 404 for an unknown patient.
        return;
        // Stops the reinstatement operation.
      }

      const record = await prisma.suspensionRecord.findFirst({
        // Finds the latest active suspension record for this patient.
        where: { patient_id: patientId, outcome: SuspensionOutcome.suspended },
        // Matches only suspension outcomes belonging to the patient.
        orderBy: { reviewed_at: "desc" },
        // Selects the newest reviewed suspension record.
        select: { suspension_id: true, reviewed_by_staff_id: true, reviewed_at: true },
        // Requests only the identifiers and review fields needed to update the record.
      });
      // Completes the active-suspension lookup.
      if (!record) {
        // Rejects reinstatement when no active suspension record exists.
        response.status(409).json({ error: "Account has no active suspension to review" });
        // Sends HTTP 409 to indicate that the patient is not in a reinstatable state.
        return;
        // Stops reinstatement processing.
      }

      const reviewedAt = new Date();
      // Captures the exact reinstatement timestamp.
      const [suspension] = await prisma.$transaction([
        // Atomically updates the suspension outcome and patient account status.
        prisma.suspensionRecord.update({
          // Updates the latest suspension record selected above.
          where: { suspension_id: record.suspension_id },
          // Identifies the active suspension record.
          data: {
            // Sets the reinstatement outcome and review metadata.
            outcome: SuspensionOutcome.reinstated,
            // Marks the suspension record as reinstated.
            reviewed_by_staff_id: record.reviewed_by_staff_id ?? request.auth!.staffId!,
            // Preserves the original reviewing administrator or falls back to the current administrator.
            reviewed_at: reviewedAt,
            // Records the reinstatement review timestamp.
            admin_notes: input.admin_notes,
            // Stores optional reinstatement notes.
          },
          // Closes suspension-record update fields.
        }),
        // Separates the suspension update from the patient update in the transaction.
        prisma.patient.update({
          // Reactivates the patient's account.
          where: { patient_id: patientId },
          // Identifies the patient to reinstate.
          data: { account_status: mapStatusFromOutcome(SuspensionOutcome.reinstated) },
          // Converts the reinstated outcome into the active account status.
        }),
        // Completes the patient status update.
      ]);
      // Waits for both transaction operations and extracts the suspension record.

      await recordAudit(
        // Writes an audit trail entry after reinstatement succeeds.
        request.auth!.staffId!,
        // Records the administrator responsible for reinstatement.
        "PATCH",
        // Records the HTTP method.
        `/accounts/${patientId}/reinstate`,
        // Records the affected reinstate route.
        { patient_id: patientId, suspension_id: suspension.suspension_id, outcome: "reinstated" },
        // Adds patient, suspension, and outcome values to audit metadata.
      );
      // Finishes the audit write.
      response.json({ suspension, patient_id: patientId });
      // Returns the updated suspension record and patient ID.
    } catch (error) {
      // Handles database transaction or audit failures.
      console.error("Account reinstatement failed", error);
      // Logs the underlying reinstatement failure.
      response.status(500).json({ error: "Unable to reinstate account" });
      // Returns a generic HTTP 500 response.
    }
    // Closes the reinstatement handler.
  });
  // Completes registration of the reinstatement route.

  return router;
  // Returns the configured account-moderation router to createAccountsRouter's caller.
}
// Ends the createAccountsRouter function.