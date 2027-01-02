import { Prisma } from "@prisma/client";
import { Response, Router } from "express";
import { z } from "zod";
import { lockModeration } from "../accounts/ai-summary";
import { actorFrom, recordAudit } from "../audit";
import { AuthenticatedRequest, requireAuth } from "../auth/middleware";
import { verifyPassword } from "../auth/security";
import { attemptKey, clearFailures, isBlocked, recordFailure } from "../auth/throttle";
import { prisma } from "../db";
import { clinicDateString } from "../queue/locks";
import { clinicNow } from "../queue/routes";
import { erasePatient } from "./erase";

// F-23: a patient sees, corrects and deletes their own data (PDPA s.12, 30-38).

/** Everything the clinic holds about the patient apart from visits, which are at /patients/me/records. */
const profileSelection = {
  full_name: true,
  email: true,
  phone_number: true,
  date_of_birth: true,
  title: true,
  gender: true,
  nationality: true,
  registration_no: true,
  registration_date: true,
  is_external_patient: true,
  referred_by: true,
  last_known_id_type: true,
  last_known_id_number: true,
  use_parent_id_number: true,
  home_address: true,
  home_postcode: true,
  home_city: true,
  home_state: true,
  home_office_phone: true,
  mobile_phone: true,
  matric_no: true,
  year_of_study: true,
  faculty: true,
  account_status: true,
  suspension_reason: true,
  privacy_notice_version: true,
  privacy_consent_at: true,
  consent_guardian_name: true,
  ai_consent_at: true,
  created_at: true,
  next_of_kin: { select: { name: true, relationship: true, contact: true, email: true, address: true } },
} satisfies Prisma.PatientSelect;

/** An empty box clears an optional field. */
const clearable = (max: number) =>
  z.preprocess((value) => (typeof value === "string" && value.trim() === "" ? null : value), z.string().trim().max(max).nullable());

const birthDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) && value >= "1900-01-01" && value <= clinicDateString(clinicNow());
  }, "Enter a real date of birth")
  .transform((value) => new Date(`${value}T00:00:00.000Z`));

const updateSchema = z
  .object({
    full_name: z.string().trim().min(2).max(120),
    email: z.string().trim().toLowerCase().email().max(254),
    phone_number: z.string().trim().min(6).max(30),
    date_of_birth: birthDate,
    home_address: clearable(500),
    home_postcode: clearable(20),
    home_city: clearable(100),
    home_state: clearable(100),
    // null removes the next of kin.
    next_of_kin: z
      .object({
        name: z.string().trim().min(2).max(120),
        relationship: clearable(80),
        contact: z.string().trim().min(6).max(30),
        email: z.preprocess((value) => (value === "" ? null : value), z.string().trim().email().max(254).nullable()),
        address: clearable(500),
      })
      .strict()
      .nullable(),
  })
  .partial()
  .extend({ current_password: z.string().max(1024).optional() })
  .strict()
  .refine((input) => Object.keys(input).some((key) => key !== "current_password"), "Nothing to change");

const aiConsentSchema = z.object({ ai_consent: z.boolean() }).strict();
const eraseSchema = z.object({ password: z.string().min(1).max(1024) }).strict();

const EMAIL_TAKEN = "Email is already registered";

function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, value: unknown, response: Response): T | undefined {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  response.status(400).json({ error: "Invalid request", details: result.error.flatten() });
  return undefined;
}

/** The signed-in patient. Ids come from the session only, never from the request. */
function patientIdOf(request: AuthenticatedRequest, response: Response): string | undefined {
  const patientId = request.auth?.patientId;
  if (!patientId) response.status(403).json({ error: "Patient access required" });
  return patientId;
}

/** Asks for the password again, counted with the failed sign-ins. Sends the refusal itself. */
async function passwordConfirmed(request: AuthenticatedRequest, response: Response, patientId: string, password?: string) {
  const { email, password_hash } = await prisma.patient.findUniqueOrThrow({
    where: { patient_id: patientId },
    select: { email: true, password_hash: true },
  });
  const key = attemptKey(request.ip, email);
  if (await isBlocked(key)) {
    response.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });
    return false;
  }
  if (!password || !(await verifyPassword(password_hash, password))) {
    if (password) await recordFailure(key);
    // Not 401, which the portal treats as a session that has ended.
    response.status(403).json({ error: "Your current password is not correct" });
    return false;
  }
  await clearFailures(key);
  return true;
}

const fail = (response: Response, error: unknown, message: string) => {
  console.error(message, error);
  response.status(500).json({ error: message });
};

export function addMyDataRoutes(router: Router): void {
  router.get("/me", requireAuth(), async (request: AuthenticatedRequest, response) => {
    response.setHeader("Cache-Control", "no-store");
    const patientId = patientIdOf(request, response);
    if (!patientId) return;
    try {
      const patient = await prisma.patient.findUniqueOrThrow({ where: { patient_id: patientId }, select: profileSelection });
      response.json({ patient });
    } catch (error) {
      fail(response, error, "Unable to load your data");
    }
  });

  router.patch("/me", requireAuth(), async (request: AuthenticatedRequest, response) => {
    const patientId = patientIdOf(request, response);
    if (!patientId) return;
    const input = parse(updateSchema, request.body, response);
    if (!input) return;
    const { current_password, next_of_kin, ...fields } = input;
    try {
      const current = await prisma.patient.findUniqueOrThrow({
        where: { patient_id: patientId },
        select: { email: true, mobile_phone: true },
      });
      const emailChanged = fields.email !== undefined && fields.email !== current.email.toLowerCase();
      if (!emailChanged) delete fields.email;
      if (emailChanged) {
        if (!(await passwordConfirmed(request, response, patientId, current_password))) return;
        // FR-STAFF-13: a patient and an admin cannot share an email.
        const taken =
          (await prisma.patient.findUnique({ where: { email: fields.email! }, select: { patient_id: true } })) ??
          (await prisma.staff.findUnique({ where: { email: fields.email! }, select: { staff_id: true } }));
        if (taken) {
          response.status(409).json({ error: EMAIL_TAKEN });
          return;
        }
      }
      const patient = await prisma.$transaction(async (tx) => {
        await lockModeration(tx, patientId);
        // A reset link sent to the old address must stop working.
        if (emailChanged) await tx.passwordResetToken.deleteMany({ where: { patient_id: patientId } });
        if (next_of_kin === null) await tx.patientNextOfKin.deleteMany({ where: { patient_id: patientId } });
        return tx.patient.update({
          where: { patient_id: patientId, erased_at: null },
          data: {
            ...fields,
            // The counter keeps a second copy of the same number.
            ...(fields.phone_number && current.mobile_phone ? { mobile_phone: fields.phone_number } : {}),
            ...(next_of_kin ? { next_of_kin: { upsert: { create: next_of_kin, update: next_of_kin } } } : {}),
          },
          select: profileSelection,
        });
      });
      // BR-06: which fields changed, never their values.
      const changed = [...Object.keys(fields), ...(next_of_kin !== undefined ? ["next_of_kin"] : [])];
      if (changed.length > 0) {
        await recordAudit(actorFrom(request), "privacy.update", "PATCH", "/patients/me", { fields: changed.join(", ") });
      }
      response.json({ patient });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        response.status(409).json({ error: EMAIL_TAKEN });
        return;
      }
      fail(response, error, "Unable to save your details");
    }
  });

  router.put("/me/ai-consent", requireAuth(), async (request: AuthenticatedRequest, response) => {
    const patientId = patientIdOf(request, response);
    if (!patientId) return;
    const input = parse(aiConsentSchema, request.body, response);
    if (!input) return;
    try {
      await prisma.$transaction(async (tx) => {
        // The same lock as the AI summary, so one being created sees the new answer (FR-PRIV-07).
        await lockModeration(tx, patientId);
        await tx.patient.update({
          where: { patient_id: patientId, erased_at: null },
          data: { ai_consent_at: input.ai_consent ? clinicNow() : null },
        });
        if (!input.ai_consent) await tx.aiReviewSummary.deleteMany({ where: { patient_id: patientId } });
      });
      await recordAudit(actorFrom(request), "privacy.ai_consent", "PUT", "/patients/me/ai-consent", input);
      response.status(204).send();
    } catch (error) {
      fail(response, error, "Unable to save your choice");
    }
  });

  router.post("/me/erase", requireAuth(), async (request: AuthenticatedRequest, response) => {
    const patientId = patientIdOf(request, response);
    if (!patientId) return;
    const input = parse(eraseSchema, request.body, response);
    if (!input) return;
    try {
      if (!(await passwordConfirmed(request, response, patientId, input.password))) return;
      const result = await erasePatient(patientId, null, clinicNow());
      if (result === "in_clinic") {
        response.status(409).json({ error: "You are in today's queue. Try again after your visit." });
        return;
      }
      // No address: it would be personal data about someone who has just been deleted.
      if (result === "ok") {
        await recordAudit({ type: "patient", id: patientId }, "account.erase", "POST", "/patients/me/erase", { patient_id: patientId });
      }
      response.setHeader("Set-Cookie", "dq_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
      response.status(204).send();
    } catch (error) {
      fail(response, error, "Unable to delete your account");
    }
  });
}

