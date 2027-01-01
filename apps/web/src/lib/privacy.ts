import { apiRequest } from "./api";

// F-21 privacy notice and consent client (api/auth.md).

/** Must match NOTICE_VERSION in apps/api/src/privacy/consent.ts. Change both when the notice text changes. */
export const NOTICE_VERSION = "2027-01-01";

export type ConsentAnswer = { agreed: boolean; ai: boolean; guardianName: string };
export const emptyConsent: ConsentAnswer = { agreed: false, ai: false, guardianName: "" };

/** The consent fields of a signup, walk-in or consent request. */
export function consentBody(answer: ConsentAnswer, minor: boolean) {
  return {
    privacy_consent: answer.agreed,
    privacy_notice_version: NOTICE_VERSION,
    ai_consent: answer.ai,
    ...(minor ? { consent_guardian_name: answer.guardianName.trim() } : {}),
  };
}

/** What is still missing, or an empty string. The API checks the same things. */
export function consentProblem(answer: ConsentAnswer, minor: boolean): string {
  if (minor && answer.guardianName.trim().length < 2) return "Enter the name of the parent or guardian who agrees.";
  if (!answer.agreed) return "Agree to the Privacy Notice to continue.";
  return "";
}

export function saveConsent(answer: ConsentAnswer, minor: boolean): Promise<unknown> {
  return apiRequest("/patients/me/consent", { method: "POST", body: JSON.stringify(consentBody(answer, minor)) });
}

/** Full years on the clinic calendar for a `YYYY-MM-DD` date of birth, or null. */
export function ageFromDateOfBirth(dateOfBirth: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) return null;
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const years = Number(today.slice(0, 4)) - Number(dateOfBirth.slice(0, 4));
  const age = today.slice(5) < dateOfBirth.slice(5) ? years - 1 : years;
  return age >= 0 ? age : null;
}

export function isMinor(dateOfBirth: string): boolean {
  const age = ageFromDateOfBirth(dateOfBirth);
  return age !== null && age < 18;
}
