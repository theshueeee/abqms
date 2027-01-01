import type { Request } from "express";
// Uses the Express request type to read the signed-in actor and the client address.
import { prisma } from "./db";
// Loads the shared Prisma client used to persist audit records.

type AuditDetails = Record<string, string | number | boolean | null>;
// Restricts audit metadata to primitive values that can be stored safely in the audit payload.

/** Every event an audit row can name (F-15, OQ-08). A new event is added here first. */
export const AUDIT_EVENTS = [
  "auth.signup",
  "auth.login",
  "auth.logout",
  "auth.password_reset_requested",
  "auth.password_reset",
  "staff.create",
  "staff.activate",
  "staff.deactivate",
  "appointment.book",
  "appointment.follow_up",
  "appointment.checkin",
  "appointment.no_show",
  "appointment.reschedule",
  "appointment.cancel",
  "account.system_flag",
  "account.suspend",
  "account.reinstate",
  "account.warn",
  "account.keep_suspended",
  "account.flag",
  "account.dismiss_suggestion",
  "account.ai_summary",
  "account.erase",
  "timeblock.create",
  "timeblock.release",
  "doctor.create",
  "doctor.update",
  "doctor.delete",
  "room.create",
  "room.update",
  "room.delete",
  "service.create",
  "service.update",
  "queue.call_next",
  "queue.emergency_override",
  "walkin.register",
  "privacy.consent",
  "privacy.update",
  "privacy.ai_consent",
  "patient.search",
  "patient.view",
] as const;

export type AuditEvent = (typeof AUDIT_EVENTS)[number];

/** The module each event belongs to, by the prefix before the dot. */
export const AUDIT_MODULES = {
  appointments: { label: "Appointments", prefixes: ["appointment"] },
  queue: { label: "Queue Master", prefixes: ["queue"] },
  walkin: { label: "Walk-in", prefixes: ["walkin"] },
  authentication: { label: "Authentication", prefixes: ["auth"] },
  user_management: { label: "User Management", prefixes: ["staff"] },
  account_review: { label: "Account Review", prefixes: ["account"] },
  patient_data: { label: "Patient Data", prefixes: ["privacy", "patient"] },
  clinic_settings: { label: "Clinic Settings", prefixes: ["doctor", "room", "service", "timeblock"] },
} as const;

export type AuditModule = keyof typeof AUDIT_MODULES;

export function moduleOf(event: string): AuditModule | null {
  const prefix = event.split(".", 1)[0];
  for (const [key, module] of Object.entries(AUDIT_MODULES)) {
    if ((module.prefixes as readonly string[]).includes(prefix)) return key as AuditModule;
  }
  return null;
}

/** Who performed the action. `system` is an automatic decision with no person behind it. */
export type AuditActor =
  | { type: "patient" | "staff"; id: string; ip?: string }
  | { type: "system" };

export const SYSTEM_ACTOR: AuditActor = { type: "system" };

/** The signed-in actor of a request that passed `requireAuth`. */
export function actorFrom(request: Request): AuditActor {
  const auth = request.auth!;
  return auth.actorType === "staff"
    ? { type: "staff", id: auth.staffId!, ip: request.ip }
    : { type: "patient", id: auth.patientId!, ip: request.ip };
}

const SECRET_KEY = /password|token|secret|hash/i;

/** Drops any key that could carry a credential (FR-AUDIT-05). */
export function redactDetails(details: AuditDetails): AuditDetails {
  return Object.fromEntries(Object.entries(details).filter(([key]) => !SECRET_KEY.test(key)));
}

type AuditRow = {
  user_id: string | null;
  actor_type: AuditActor["type"];
  event: AuditEvent;
  action: string;
  resource: string;
  ip_address: string | null;
  details: AuditDetails;
};

const databaseWriter = async (row: AuditRow): Promise<void> => {
  await prisma.auditLog.create({ data: row });
};

let writeRow: (row: AuditRow) => Promise<void> = databaseWriter;

/** Replaces the audit sink so a test can force it to fail. Call with no argument to restore it. */
export function setAuditWriterForTest(writer?: (row: AuditRow) => Promise<void>): void {
  writeRow = writer ?? databaseWriter;
}

export async function recordAudit(
  // Provides a best-effort function that records who performed an action and what resource changed.
  actor: AuditActor,
  // Identifies the patient, staff member or system decision behind the action.
  event: AuditEvent,
  // Names the action semantically, so non-HTTP events such as a login are representable.
  action: string,
  // Stores the HTTP method of the request that caused the event.
  resource: string,
  // Identifies the affected API resource or entity path.
  details: AuditDetails,
  // Supplies typed metadata describing the specific values associated with the action.
): Promise<void> {
  try {
    // Separates the audit write and its logging behavior from caller control flow.
    await writeRow({
      user_id: actor.type === "system" ? null : actor.id,
      actor_type: actor.type,
      event,
      action,
      resource,
      ip_address: actor.type === "system" ? null : actor.ip ?? null,
      details: redactDetails(details),
    });
  } catch (error) {
    // BR-06: an audit failure never breaks the original API operation or reaches the caller.
    console.error("Audit log write failed", error);
  }
}
