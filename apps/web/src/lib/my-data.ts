import { apiRequest } from "./api";

// F-23 client for a patient's own data and for deleting a patient (api/auth.md, api/accounts.md).

export type NextOfKin = {
  name: string;
  relationship: string | null;
  contact: string;
  email: string | null;
  address: string | null;
};

export type MyData = {
  full_name: string;
  email: string;
  phone_number: string;
  date_of_birth: string;
  title: string | null;
  gender: string | null;
  nationality: string | null;
  registration_no: string | null;
  registration_date: string | null;
  is_external_patient: boolean;
  referred_by: string | null;
  last_known_id_type: string | null;
  last_known_id_number: string | null;
  use_parent_id_number: boolean;
  home_address: string | null;
  home_postcode: string | null;
  home_city: string | null;
  home_state: string | null;
  home_office_phone: string | null;
  mobile_phone: string | null;
  matric_no: string | null;
  year_of_study: number | null;
  faculty: string | null;
  account_status: "active" | "flagged" | "suspended";
  suspension_reason: string | null;
  privacy_notice_version: string | null;
  privacy_consent_at: string | null;
  consent_guardian_name: string | null;
  ai_consent_at: string | null;
  created_at: string;
  next_of_kin: NextOfKin | null;
};

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export const myDataApi = {
  get: async () => (await apiRequest<{ patient: MyData }>("/patients/me", { method: "GET" })).patient,
  save: async (changes: Record<string, unknown>) =>
    (await apiRequest<{ patient: MyData }>("/patients/me", json("PATCH", changes))).patient,
  setAiConsent: (ai_consent: boolean) => apiRequest("/patients/me/ai-consent", json("PUT", { ai_consent })),
  erase: (password: string) => apiRequest("/patients/me/erase", json("POST", { password })),
};

/** F-24: nothing from the patient in 24 months. `last_visit` is null when they never had one. */
export type InactivePatient = {
  patient_id: string;
  full_name: string;
  email: string;
  phone_number: string;
  created_at: string;
  last_visit: string | null;
};

export const listInactivePatients = () =>
  apiRequest<{ patients: InactivePatient[]; total: number }>("/patients/inactive", { method: "GET" });

export const erasePatient = (patientId: string) => apiRequest(`/accounts/${patientId}/erase`, { method: "POST" });
