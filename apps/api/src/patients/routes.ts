import { Router } from "express";
import { AuthenticatedRequest, requireAuth } from "../auth/middleware";
import { prisma } from "../db";

// An allow-list, so new columns (ID numbers, staff ids, notes) are never returned by default.
// A deleted doctor's row is kept, so their name still comes through.
const recordSelection = {
  appointment_id: true,
  scheduled_datetime: true,
  status: true,
  booking_channel: true,
  appointment_type: { select: { appointment_type: true } },
  doctor: { select: { full_name: true } },
  cancellation_reason: { select: { reason_text: true } },
  queue_ticket: { select: { queue_number: true, queue_status: true } },
  reschedule_logs: {
    orderBy: { rescheduled_at: "desc" },
    select: {
      old_scheduled_datetime: true,
      new_scheduled_datetime: true,
      reason: true,
      rescheduled_at: true,
    },
  },
} as const;

export function createPatientsRouter(): Router {
  const router = Router();

  // FR-AUTH-08: the patient comes from the session only, never from the request.
  router.get("/me/records", requireAuth(), async (request: AuthenticatedRequest, response) => {
    response.setHeader("Cache-Control", "no-store");
    if (request.auth?.actorType !== "patient" || !request.auth.patientId) {
      response.status(403).json({ error: "Patient access required" });
      return;
    }

    try {
      const records = await prisma.appointment.findMany({
        where: { patient_id: request.auth.patientId },
        orderBy: [{ scheduled_datetime: "desc" }, { created_at: "desc" }],
        select: recordSelection,
      });
      response.json({ records });
    } catch (error) {
      console.error("Patient records lookup failed", error);
      response.status(500).json({ error: "Unable to load your records" });
    }
  });

  return router;
}
