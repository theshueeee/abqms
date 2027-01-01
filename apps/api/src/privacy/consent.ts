import { Prisma } from "@prisma/client";
import { z } from "zod";
import { lockModeration } from "../accounts/ai-summary";
import { clinicDateString } from "../queue/locks";

// F-21: the privacy notice and consent (PDPA s.6, 7, 40 and 129; Regulations 2013, reg. 3).

/** Change this, and NOTICE_VERSION in apps/web/src/lib/privacy.ts, when the notice text changes. */
export const NOTICE_VERSION = "2027-01-01";
const ADULT_AGE = 18;
export const GUARDIAN_REQUIRED = "A parent or guardian must agree for a patient under 18. Enter their name.";

/** Consent must be given, and for the notice that is in force now. */
export const consentFields = {
  privacy_consent: z.literal(true),
  privacy_notice_version: z.literal(NOTICE_VERSION),
  ai_consent: z.boolean().default(false),
  consent_guardian_name: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().trim().min(2).max(120).optional(),
  ),
};
export const consentSchema = z.object(consentFields);
export type ConsentInput = z.infer<typeof consentSchema>;

/** Full years on the clinic calendar. Dates of birth are stored as midnight UTC. */
export function calculateAge(dateOfBirth: Date, now: Date): number {
  const today = clinicDateString(now);
  const born = dateOfBirth.toISOString().slice(0, 10);
  const years = Number(today.slice(0, 4)) - Number(born.slice(0, 4));
  return today.slice(5) < born.slice(5) ? years - 1 : years;
}

const isMinor = (dateOfBirth: Date, now: Date): boolean => calculateAge(dateOfBirth, now) < ADULT_AGE;

export const guardianMissing = (input: ConsentInput, dateOfBirth: Date, now: Date): boolean =>
  isMinor(dateOfBirth, now) && !input.consent_guardian_name;

/** The columns to store for one consent. An adult has no guardian. */
export function consentData(input: ConsentInput, dateOfBirth: Date, now: Date) {
  return {
    privacy_notice_version: input.privacy_notice_version,
    privacy_consent_at: now,
    consent_guardian_name: isMinor(dateOfBirth, now) ? input.consent_guardian_name : null,
    ai_consent_at: input.ai_consent ? now : null,
  };
}

/** What the audit row says about a consent: never the guardian's name. */
export const consentAudit = (input: ConsentInput) => ({
  privacy_notice_version: input.privacy_notice_version,
  ai_consent: input.ai_consent,
});

/**
 * Replaces an existing patient's consent; the latest answer wins. Without AI consent their summaries go too.
 * The lock makes a summary being created at the same moment see the new answer (FR-PRIV-07).
 */
export async function saveConsent(
  tx: Prisma.TransactionClient,
  patient: { patient_id: string; date_of_birth: Date },
  input: ConsentInput,
  now: Date,
): Promise<void> {
  const { patient_id } = patient;
  await lockModeration(tx, patient_id);
  await tx.patient.update({ where: { patient_id, erased_at: null }, data: consentData(input, patient.date_of_birth, now) });
  if (!input.ai_consent) await tx.aiReviewSummary.deleteMany({ where: { patient_id } });
}

type StoredConsent = { date_of_birth: Date; privacy_notice_version: string | null; consent_guardian_name: string | null };

/** FR-PRIV-06: whether the portal must ask, and whether a guardian has to answer. */
export function consentStatus(patient: StoredConsent, now: Date) {
  const guardian_required = isMinor(patient.date_of_birth, now);
  return {
    consent_required:
      patient.privacy_notice_version !== NOTICE_VERSION || (guardian_required && !patient.consent_guardian_name),
    guardian_required,
  };
}
