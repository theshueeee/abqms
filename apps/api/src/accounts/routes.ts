import { Response, Router } from "express";
import { dispatch, notifyPatient } from "../notifications/service";
import { accountWarning } from "../notifications/templates";
// Imports Express response and router types used to define and return account-moderation HTTP routes.
import { StaffRole, SuspensionOutcome } from "@prisma/client";
// Imports staff authorization roles and suspension outcome enums used by the moderation workflow.
import { z } from "zod";
// Imports Zod for validating suspension review request bodies.
import { actorFrom, AuditEvent, recordAudit } from "../audit";
// Imports the best-effort audit helper used to record privileged account decisions.
import { AuthenticatedRequest, requireAuth } from "../auth/middleware";
// Imports authenticated request types and role-based authentication middleware.
import { prisma } from "../db";
// Imports the shared Prisma client for patient and suspension database operations.
import { agreement, aiEnabled, currentSummary, requestSummary } from "./ai-summary";
// Imports the F-20 AI summary request, the saved summary and the agreement figure.
import { CHANGED_ERROR, ReviewAction, runReviewAction } from "./actions";
// Imports the F-19 review-action transaction shared by suspend, warn, keep-suspended and reinstate.
import { erasePatient, IN_CLINIC } from "../patients/erase";
import { listReview, patientTimeline } from "./review";
// Imports the F-19 mediation portal table and incident timeline queries.
import { clinicNow } from "../queue/routes";
// Imports the clinic clock so the 90-day signal window follows CLINIC_MOCK_NOW in tests.

// BR-07: the review queues and the suspend/reinstate actions are admin-only.
const ADMIN_ROLES = [StaffRole.admin];

// The status the reviewer saw when the panel loaded (FR-MED-17).
const expectedStatus = z.enum(["active", "flagged", "suspended"]).optional();

// FR-AIR-10: the summary on screen. A bad one is ignored, because it must never block an action.
const summaryId = z.string().uuid().optional().catch(undefined);

const suspendSchema = z.object({
  // F-12 contract: a required reason and optional notes.
  reason: z.string().trim().min(1).max(2000),
  admin_notes: z.string().trim().max(2000).optional(),
  expected_status: expectedStatus,
  summary_id: summaryId,
});

const reinstateSchema = z.object({
  // Notes are optional for Reinstate and Clear flag (FR-MED-09, FR-MED-15).
  admin_notes: z.string().trim().max(2000).optional(),
  expected_status: expectedStatus,
  summary_id: summaryId,
});

// FR-MED-09: Issue Warning and Keep Suspended require 1-1000 characters of notes.
const requiredNotesSchema = z.object({
  admin_notes: z.string().trim().min(1).max(1000),
  expected_status: expectedStatus,
  summary_id: summaryId,
});

// FR-AIR-04: the flagging reason an admin confirms.
const flagSchema = z.object({
  reason: z.string().trim().min(1).max(500),
  expected_status: expectedStatus,
  summary_id: summaryId,
});

const reviewQuerySchema = z.object({
  status: z.enum(["all", "suggested", "flagged", "suspended", "warned"]).default("all"),
  q: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined))
    .refine((value) => value === undefined || (value.length >= 2 && value.length <= 100)),
  page: z.coerce.number().int().min(1).max(10000).default(1),
});

function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, value: unknown, response: Response): T | undefined {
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

// Required-notes bodies return the documented message when the notes are missing or empty.
function parseNotes(body: unknown, response: Response) {
  const result = requiredNotesSchema.safeParse(body ?? {});
  if (!result.success) {
    const notesIssue = result.error.issues.some((issue) => issue.path[0] === "admin_notes");
    response.status(400).json(notesIssue ? { error: "Notes are required" } : { error: "Invalid request", details: result.error.flatten() });
    return undefined;
  }
  return result.data;
}

const ACTION_PATHS: Record<ReviewAction, string> = {
  suspend: "suspend",
  warn: "warn",
  keep_suspended: "keep-suspended",
  reinstate: "reinstate",
  flag: "flag",
  dismiss_suggestion: "dismiss-suggestion",
};

const ACTION_EVENTS: Record<ReviewAction, AuditEvent> = {
  suspend: "account.suspend",
  warn: "account.warn",
  keep_suspended: "account.keep_suspended",
  reinstate: "account.reinstate",
  flag: "account.flag",
  dismiss_suggestion: "account.dismiss_suggestion",
};

const ACTION_FAILURES: Record<ReviewAction, string> = {
  suspend: "Unable to suspend account",
  warn: "Unable to issue warning",
  keep_suspended: "Unable to record the review",
  reinstate: "Unable to reinstate account",
  flag: "Unable to flag account",
  dismiss_suggestion: "Unable to dismiss the suggestion",
};

// Runs one review action and maps its result to the HTTP contract in api/accounts.md.
async function handleAction(
  request: AuthenticatedRequest,
  response: Response,
  action: ReviewAction,
  input: { notes?: string; reason?: string; expected_status?: "active" | "flagged" | "suspended"; summary_id?: string },
  patientId: string,
): Promise<void> {
  try {
    const result = await runReviewAction(patientId, action, {
      staffId: request.auth!.staffId!,
      notes: input.notes,
      reason: input.reason,
      expectedStatus: input.expected_status,
      summaryId: input.summary_id,
    });
    if (result.kind === "not_found") {
      response.status(404).json({ error: "Patient not found" });
      return;
    }
    if (result.kind === "changed") {
      response.status(409).json({ error: CHANGED_ERROR });
      return;
    }
    if (result.kind === "conflict") {
      response.status(409).json({ error: result.error });
      return;
    }
    // BR-06: silent and non-blocking. The outcome names the action taken.
    await recordAudit(actorFrom(request), ACTION_EVENTS[action], "PATCH", `/accounts/${patientId}/${ACTION_PATHS[action]}`, {
      patient_id: patientId,
      suspension_id: result.suspension?.suspension_id ?? null,
      outcome: result.action,
    });
    // FR-MED-12: one warning notification after the warning commits, fixed text, never the admin's notes.
    if (result.action === "warned") dispatch(`warning ${patientId}`, () => notifyPatient(patientId, accountWarning()));
    response.json({ suspension: result.suspension, patient_id: patientId, action: result.action });
  } catch (error) {
    console.error(`Account review action ${action} failed`, error);
    response.status(500).json({ error: ACTION_FAILURES[action] });
  }
}

export function createAccountsRouter(): Router {
  // Creates and configures the account-moderation Express router.
  const router = Router();
  // Creates an isolated router for the /api/accounts mount point.

  // FR-MOD-02: the queue lists patients with at least one unreviewed flag.
  router.get("/flagged", requireAuth(ADMIN_ROLES), async (_request, response) => {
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
  // can review and reinstate them. Admin-only, like the actions.
  router.get("/suspended", requireAuth(ADMIN_ROLES), async (_request, response) => {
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

  // F-19 FR-MED-02..06: the mediation portal table.
  router.get("/review", requireAuth(ADMIN_ROLES), async (request, response) => {
    const query = reviewQuerySchema.safeParse(request.query);
    if (!query.success) {
      response.status(400).json({ error: "Invalid request", details: query.error.flatten() });
      return;
    }
    try {
      const [review, decisions] = await Promise.all([listReview(query.data, clinicNow()), agreement()]);
      response.json({ ...review, ai: { enabled: aiEnabled(), ...decisions } });
    } catch (error) {
      console.error("Account review listing failed", error);
      response.status(500).json({ error: "Unable to list accounts for review" });
    }
  });

  // F-19 FR-MED-07/08: one patient's incident timeline.
  router.get("/:id/timeline", requireAuth(ADMIN_ROLES), async (request: AuthenticatedRequest, response) => {
    const patientId = parsePatientId(request, response);
    if (!patientId) return;
    try {
      const timeline = await patientTimeline(patientId, clinicNow());
      if (!timeline) {
        response.status(404).json({ error: "Patient not found" });
        return;
      }
      await recordAudit(actorFrom(request), "patient.view", "GET", `/accounts/${patientId}/timeline`, { patient_id: patientId });
      response.json({ ...timeline, ai_summary: await currentSummary(patientId, clinicNow()) });
    } catch (error) {
      console.error("Account timeline failed", error);
      response.status(500).json({ error: "Unable to load the timeline" });
    }
  });

  // FR-MOD-03 + FR-MOD-05: suspending consumes the pending flag and records
  // the reviewer, timestamp, reason and optional notes, audited (BR-06).
  router.patch("/:id/suspend", requireAuth(ADMIN_ROLES), async (request: AuthenticatedRequest, response) => {
    const patientId = parsePatientId(request, response);
    if (!patientId) return;
    const input = parse(suspendSchema, request.body, response);
    if (!input) return;
    await handleAction(request, response, "suspend", { ...input, notes: input.admin_notes }, patientId);
  });

  // FR-MOD-04 + FR-MED-14/15: reinstates a suspended account or clears a flag.
  router.patch("/:id/reinstate", requireAuth(ADMIN_ROLES), async (request: AuthenticatedRequest, response) => {
    const patientId = parsePatientId(request, response);
    if (!patientId) return;
    const input = parse(reinstateSchema, request.body, response);
    if (!input) return;
    await handleAction(request, response, "reinstate", { ...input, notes: input.admin_notes || undefined }, patientId);
  });

  // FR-MED-11: Issue Warning restores access and records the warning.
  router.patch("/:id/warn", requireAuth(ADMIN_ROLES), async (request: AuthenticatedRequest, response) => {
    const patientId = parsePatientId(request, response);
    if (!patientId) return;
    const input = parseNotes(request.body, response);
    if (!input) return;
    await handleAction(request, response, "warn", { ...input, notes: input.admin_notes }, patientId);
  });

  // FR-MED-13: Keep Suspended records the review and changes nothing else.
  router.patch("/:id/keep-suspended", requireAuth(ADMIN_ROLES), async (request: AuthenticatedRequest, response) => {
    const patientId = parsePatientId(request, response);
    if (!patientId) return;
    const input = parseNotes(request.body, response);
    if (!input) return;
    await handleAction(request, response, "keep_suspended", { ...input, notes: input.admin_notes }, patientId);
  });

  // FR-AIR-04: an admin flags an active account, usually from the Suggested tab.
  router.patch("/:id/flag", requireAuth(ADMIN_ROLES), async (request: AuthenticatedRequest, response) => {
    const patientId = parsePatientId(request, response);
    if (!patientId) return;
    const input = parse(flagSchema, request.body, response);
    if (!input) return;
    await handleAction(request, response, "flag", input, patientId);
  });

  // FR-AIR-03: Dismiss takes the same optional notes as Reinstate.
  router.patch("/:id/dismiss-suggestion", requireAuth(ADMIN_ROLES), async (request: AuthenticatedRequest, response) => {
    const patientId = parsePatientId(request, response);
    if (!patientId) return;
    const input = parse(reinstateSchema, request.body, response);
    if (!input) return;
    await handleAction(request, response, "dismiss_suggestion", { ...input, notes: input.admin_notes || undefined }, patientId);
  });

  // FR-AIR-05..09: summarises one account on request. The AI never changes anything itself.
  router.post("/:id/ai-summary", requireAuth(ADMIN_ROLES), async (request: AuthenticatedRequest, response) => {
    const patientId = parsePatientId(request, response);
    if (!patientId) return;
    try {
      const result = await requestSummary(patientId, request.auth!.staffId!);
      if (result.kind === "error") {
        response.status(result.status).json({ error: result.error });
        return;
      }
      if (result.created) {
        // BR-06: names the summary and the suggestion, never the summary text (FR-AIR-13).
        await recordAudit(actorFrom(request), "account.ai_summary", "POST", `/accounts/${patientId}/ai-summary`, {
          patient_id: patientId,
          summary_id: result.summary.summary_id,
          suggested_action: result.summary.suggested_action,
        });
      }
      response.json({ ai_summary: result.summary });
    } catch (error) {
      console.error("AI summary failed", error);
      response.status(500).json({ error: "Unable to create the AI summary" });
    }
  });

  // FR-DATA-05: for walk-in and suspended patients, who cannot delete their own data.
  router.post("/:id/erase", requireAuth(ADMIN_ROLES), async (request: AuthenticatedRequest, response) => {
    const patientId = parsePatientId(request, response);
    if (!patientId) return;
    try {
      const result = await erasePatient(patientId, request.auth!.staffId!, clinicNow());
      if (result === "not_found") {
        response.status(404).json({ error: "Patient not found" });
        return;
      }
      if (result === "in_clinic") {
        response.status(409).json({ error: IN_CLINIC });
        return;
      }
      await recordAudit(actorFrom(request), "account.erase", "POST", `/accounts/${patientId}/erase`, { patient_id: patientId });
      response.status(204).send();
    } catch (error) {
      console.error("Deleting patient data failed", error);
      response.status(500).json({ error: "Unable to delete the patient's data" });
    }
  });

  return router;
  // Returns the configured account-moderation router to createAccountsRouter's caller.
}
// Ends the createAccountsRouter function.