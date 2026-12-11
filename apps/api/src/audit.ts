import { prisma } from "./db";
// Loads the shared Prisma client used to persist audit records.

type AuditDetails = Record<string, string | number | boolean | null>;
// Restricts audit metadata to primitive values that can be stored safely in the audit payload.

export async function recordAudit(
  // Provides a best-effort function that records who performed an action and what resource changed.
  userId: string,
  // Identifies the staff or patient actor who initiated the auditable action.
  action: string,
  // Stores the HTTP method or other concise action name.
  resource: string,
  // Identifies the affected API resource or entity path.
  details: AuditDetails,
  // Supplies typed metadata describing the specific values associated with the action.
): Promise<void> {
  // Marks recordAudit as asynchronous because Prisma database writes return promises.
  try {
    // Separates the audit write and its logging behavior from caller control flow.
    await prisma.auditLog.create({
      // Inserts an audit record and waits until the database operation completes.
      data: { user_id: userId, action, resource, details },
      // Maps function arguments directly to the Prisma audit-log data fields.
    });
    // Completes the audit-log insert request.
  } catch (error) {
    // Prevents an audit subsystem failure from breaking the original API operation.
    console.error("Audit log write failed", error);
    // Logs the failure while recordAudit intentionally returns no result to its caller.
  }
  // Ends the audit-recording try/catch block.
}
// Closes the best-effort audit helper function.
