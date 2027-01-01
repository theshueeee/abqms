import { StaffRole } from "@prisma/client";
import { Router } from "express";
import { actorFrom, recordAudit } from "../audit";
import { AuthenticatedRequest, requireAuth } from "../auth/middleware";
import { prisma } from "../db";
import { consentAudit, consentSchema, GUARDIAN_REQUIRED, guardianMissing, saveConsent } from "../privacy/consent";
import { clinicNow } from "../queue/routes";
import { listInactivePatients } from "../retention/inactive";
import { addMyDataRoutes } from "./my-data";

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
  // F-16: a follow-up names the visit it continues, and a visit lists its follow-ups.
  parent_appointment: { select: { appointment_id: true, scheduled_datetime: true } },
  follow_ups: {
    orderBy: { scheduled_datetime: "asc" },
    select: { appointment_id: true, scheduled_datetime: true, status: true },
  },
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

/** FR-RET-03: who was shown, never what was typed. */
function logPatientsSeen(request: AuthenticatedRequest, resource: string, patients: { patient_id: string }[]): Promise<void> {
  return recordAudit(actorFrom(request), "patient.search", "GET", resource, {
    results: patients.length,
    patient_ids: patients.map((patient) => patient.patient_id).join(", "),
  });
}

export function createPatientsRouter(): Router {
  const router = Router();
  addMyDataRoutes(router);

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
      response.json({
        records: records.map(({ parent_appointment, ...record }) => ({ ...record, parent: parent_appointment })),
      });
    } catch (error) {
      console.error("Patient records lookup failed", error);
      response.status(500).json({ error: "Unable to load your records" });
    }
  });

  // FR-PRIV-06: a patient from before F-21, or before the current notice, agrees in the portal.
  router.post("/me/consent", requireAuth(), async (request: AuthenticatedRequest, response) => {
    const patientId = request.auth?.patientId;
    if (!patientId) {
      response.status(403).json({ error: "Patient access required" });
      return;
    }
    const input = consentSchema.safeParse(request.body);
    if (!input.success) {
      response.status(400).json({ error: "Invalid request", details: input.error.flatten() });
      return;
    }
    try {
      const now = clinicNow();
      const patient = await prisma.patient.findUniqueOrThrow({
        where: { patient_id: patientId },
        select: { patient_id: true, date_of_birth: true },
      });
      if (guardianMissing(input.data, patient.date_of_birth, now)) {
        response.status(400).json({ error: GUARDIAN_REQUIRED });
        return;
      }
      await prisma.$transaction((tx) => saveConsent(tx, patient, input.data, now));
      await recordAudit(actorFrom(request), "privacy.consent", "POST", "/patients/me/consent", consentAudit(input.data));
      response.status(204).send();
    } catch (error) {
      console.error("Saving consent failed", error);
      response.status(500).json({ error: "Unable to save your consent" });
    }
  });

  // F-18: find a patient to book for. An allow-list again, so the full ID number never leaves.
  router.get("/search", requireAuth([StaffRole.admin]), async (request: AuthenticatedRequest, response) => {
    response.setHeader("Cache-Control", "no-store");
    const q = typeof request.query.q === "string" ? request.query.q.trim() : "";
    if (q.length < 2 || q.length > 100) {
      response.status(400).json({ error: "Search must be 2 to 100 characters" });
      return;
    }

    try {
      const contains = { contains: q, mode: "insensitive" as const };
      const patients = await prisma.patient.findMany({
        where: {
          erased_at: null,
          OR: [
            { full_name: contains },
            { email: contains },
            { phone_number: contains },
            { last_known_id_number: contains },
          ],
        },
        orderBy: [{ full_name: "asc" }, { patient_id: "asc" }],
        take: 10,
        select: {
          patient_id: true,
          full_name: true,
          email: true,
          phone_number: true,
          date_of_birth: true,
          account_status: true,
          last_known_id_type: true,
          last_known_id_number: true,
        },
      });
      await logPatientsSeen(request, "/patients/search", patients);
      response.json({
        patients: patients.map(({ last_known_id_type, last_known_id_number, ...patient }) => ({
          ...patient,
          id_type: last_known_id_type,
          id_last4: last_known_id_number ? last_known_id_number.slice(-4) : null,
        })),
      });
    } catch (error) {
      console.error("Patient search failed", error);
      response.status(500).json({ error: "Unable to search patients" });
    }
  });

  // FR-RET-01: a list for the clinic to review. Nobody is deleted automatically.
  router.get("/inactive", requireAuth([StaffRole.admin]), async (request: AuthenticatedRequest, response) => {
    response.setHeader("Cache-Control", "no-store");
    try {
      const inactive = await listInactivePatients(clinicNow());
      await logPatientsSeen(request, "/patients/inactive", inactive.patients);
      response.json(inactive);
    } catch (error) {
      console.error("Inactive patient listing failed", error);
      response.status(500).json({ error: "Unable to list inactive patients" });
    }
  });

  return router;
}
