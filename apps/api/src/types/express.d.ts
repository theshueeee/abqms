import { SessionActorType, StaffRole } from "@prisma/client";
// Imports generated session and role enums so Express request auth metadata uses the same database types.

declare global {
  // Adds the following Express type information globally instead of requiring imports in every route.
  namespace Express {
    // Extends types under the Express package's global namespace.
    interface Request {
      // Adds application-specific authentication data to every Express Request instance.
      auth?: {
        // Makes auth optional because requests only receive it after requireAuth middleware succeeds.
        actorType: SessionActorType;
        // Records whether the authenticated actor is a patient or staff member.
        patientId?: string;
        // Stores a patient's ID when the session belongs to a patient.
        staffId?: string;
        // Stores a staff member's ID when the session belongs to staff.
        role?: StaffRole;
        // Stores the staff role, when present, for authorization decisions.
      };
      // Completes the optional auth shape attached to Express requests.
    }
    // Completes the Request interface augmentation.
  }
  // Completes the Express namespace declaration.
}
// Ends the global declaration block.

export {};
// Marks this file as an external module while declarations remain available globally.
