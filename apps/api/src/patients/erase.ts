import { randomBytes } from "node:crypto";
import { AppointmentStatus, Prisma, QueueStatus } from "@prisma/client";
import { lockModeration } from "../accounts/ai-summary";
import { hashPassword } from "../auth/security";
import { prisma } from "../db";
import { clinicDateString, lockDoctorDay, queueDateFor } from "../queue/locks";

// F-23: deletes one patient's personal data (PDPA s.10 and s.38). Visits and queue tickets stay as
// numbers, no longer linked to a person, so analytics still work.

export const ERASED_NAME = "Deleted patient";
export const IN_CLINIC = "This patient is in today's queue. Try again after the visit.";

/** Seeded by the F-23 migration. */
const ERASED_REASON_ID = "30000000-0000-4000-8000-000000000098";

const OPEN = [AppointmentStatus.pending, AppointmentStatus.confirmed];
const IN_QUEUE = [QueueStatus.waiting, QueueStatus.called, QueueStatus.in_progress];

export type EraseResult = "ok" | "not_found" | "in_clinic";

/**
 * Holds off a deletion until this transaction ends, and says whether the patient still exists.
 * Take it after the doctor-day lock, the same order as `erasePatient`.
 */
export async function holdPatient(tx: Prisma.TransactionClient, patientId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ erased: boolean }[]>`
    SELECT "erased_at" IS NOT NULL AS erased FROM "Patient" WHERE "patient_id" = ${patientId}::uuid FOR KEY SHARE`;
  return rows.length > 0 && !rows[0].erased;
}

/** `staffId` is the admin who deletes it, or null when the patient does. */
export async function erasePatient(patientId: string, staffId: string | null, now: Date): Promise<EraseResult> {
  const password_hash = await hashPassword(randomBytes(32).toString("hex"));
  return prisma.$transaction(async (tx) => {
    const where = { patient_id: patientId };
    const open = { ...where, status: { in: OPEN } };

    // Doctor-day locks first, in a fixed order, then the moderation lock, then the row: as walk-in registration does.
    const visits = await tx.appointment.findMany({ where: open, select: { doctor_id: true, scheduled_datetime: true } });
    const days = new Map(visits.map((visit) => [`${visit.doctor_id}:${clinicDateString(visit.scheduled_datetime)}`, visit]));
    for (const key of [...days.keys()].sort()) {
      const visit = days.get(key)!;
      await lockDoctorDay(tx, visit.doctor_id, visit.scheduled_datetime);
    }
    await lockModeration(tx, patientId);
    await tx.$queryRaw`SELECT 1 AS locked FROM "Patient" WHERE "patient_id" = ${patientId}::uuid FOR UPDATE`;

    const patient = await tx.patient.findUnique({ where: { ...where, erased_at: null }, select: { email: true } });
    if (!patient) return "not_found";
    const inQueue = await tx.queueTicket.count({
      where: { ...where, queue_date: queueDateFor(now), queue_status: { in: IN_QUEUE } },
    });
    if (inQueue > 0) return "in_clinic";

    await tx.appointment.updateMany({
      where: open,
      data: {
        status: AppointmentStatus.cancelled,
        cancelled_at: now,
        cancellation_reason_id: ERASED_REASON_ID,
        ...(staffId ? { cancelled_by_staff_id: staffId } : { cancelled_by_patient_id: patientId }),
      },
    });
    await tx.queueTicket.updateMany({ where, data: { ocr_id_type: null, ocr_id_number: null, override_reason: null } });
    await tx.rescheduleLog.updateMany({ where, data: { reason: "Removed" } });

    await tx.patientNextOfKin.deleteMany({ where });
    await tx.session.deleteMany({ where });
    await tx.passwordResetToken.deleteMany({ where });
    await tx.pushSubscription.deleteMany({ where });
    await tx.aiReviewSummary.deleteMany({ where });
    await tx.moderationAction.deleteMany({ where });
    await tx.suspensionRecord.deleteMany({ where });
    // Keys are "<ip>:<email>".
    await tx.loginAttempt.deleteMany({ where: { attempt_key: { endsWith: `:${patient.email.toLowerCase()}` } } });

    // The one exception to FR-AUDIT-08: the rows stay, without what could identify the person.
    await tx.auditLog.updateMany({ where: { actor_type: "patient", user_id: patientId }, data: { ip_address: null } });
    await tx.$executeRaw`
      UPDATE "AuditLog" SET "details" = "details" - 'registration_no'
      WHERE "details"->>'patient_id' = ${patientId} AND "details" ? 'registration_no'`;

    await tx.patient.update({
      where,
      data: {
        full_name: ERASED_NAME,
        email: `erased-${patientId}@erased.local`,
        phone_number: "-",
        password_hash,
        date_of_birth: new Date("1900-01-01T00:00:00.000Z"),
        registration_no: null,
        registration_date: null,
        auto_rn: false,
        use_parent_id_number: false,
        is_external_patient: false,
        title: null,
        gender: null,
        nationality: null,
        referred_by: null,
        home_address: null,
        home_postcode: null,
        home_city: null,
        home_state: null,
        home_office_phone: null,
        mobile_phone: null,
        matric_no: null,
        year_of_study: null,
        faculty: null,
        account_status: "active",
        suspension_reason: null,
        last_known_id_type: null,
        last_known_id_number: null,
        privacy_notice_version: null,
        privacy_consent_at: null,
        consent_guardian_name: null,
        ai_consent_at: null,
        erased_at: now,
      },
    });
    return "ok";
  }, { timeout: 15_000 });
}
