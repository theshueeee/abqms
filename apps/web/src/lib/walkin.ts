import { apiRequest } from "@/lib/api";

export type WalkinDoctor = {
  doctor_id: string;
  full_name: string;
};

export type WalkinRoom = {
  room_id: string;
  name: string;
};

export type WalkinAppointmentType = {
  appointment_type_id: string;
  appointment_type: string;
};

export type WalkinOcrResult = {
  parsed_fields: {
    id_type: "ic";
    id_number: string | null;
  };
  image_retained: false;
};

type WalkinRegistrationCommon = {
  doctor_id: string;
  room_id: string;
  appointment_type_id: string;
  id_type: "ic" | "matric" | "passport";
  id_number: string;
  checkin_method: "ocr" | "manual";
  is_checkin_verified: boolean;
  privacy_consent: boolean;
  privacy_notice_version: string;
  ai_consent: boolean;
  consent_guardian_name?: string;
};

type LegacyWalkinRegistrationInput = WalkinRegistrationCommon & {
  full_name: string;
  phone_number: string;
  date_of_birth?: string;
};

type ExpandedWalkinRegistrationFields = WalkinRegistrationCommon & {
  full_name: string;
  date_of_birth: string;
  registration_date?: string;
  use_parent_id_number: boolean;
  is_external_patient: boolean;
  email?: string;
  title?: string;
  gender: string;
  race?: string;
  nationality?: string;
  marital_status?: string;
  religion?: string;
  educational_level?: string;
  occupation_status?: string;
  occupation?: string;
  referred_by?: string;
  oku_no?: string;
  pensioner_no?: string;
  home_address: string;
  home_postcode?: string;
  home_city?: string;
  home_state: string;
  office_address?: string;
  office_postcode?: string;
  office_city?: string;
  office_state?: string;
  home_office_phone: string;
  mobile_phone: string;
  next_of_kin_name: string;
  next_of_kin_relationship?: string;
  next_of_kin_contact: string;
  next_of_kin_email?: string;
  next_of_kin_address?: string;
  matric_no?: string;
  matric_year?: number;
  faculty?: string;
};

type AutoRegistrationInput = ExpandedWalkinRegistrationFields & {
  auto_rn: true;
  registration_no?: string;
};

type ManualRegistrationInput = ExpandedWalkinRegistrationFields & {
  auto_rn: false;
  registration_no: string;
};

export type WalkinRegistrationInput =
  | LegacyWalkinRegistrationInput
  | AutoRegistrationInput
  | ManualRegistrationInput;

export type WalkinRegistrationResult = {
  appointment: { appointment_id: string };
  queue_ticket: { ticket_id: string; queue_number: string };
  patient: { patient_id: string; registration_no: string | null; age: number };
};

export async function listWalkinDoctors(): Promise<WalkinDoctor[]> {
  const body = await apiRequest<{ doctors: WalkinDoctor[] }>("/doctors", { method: "GET" });
  return body.doctors;
}

export async function listWalkinRooms(): Promise<WalkinRoom[]> {
  const body = await apiRequest<{ rooms: WalkinRoom[] }>("/rooms", { method: "GET" });
  return body.rooms;
}

export async function listWalkinAppointmentTypes(): Promise<WalkinAppointmentType[]> {
  const body = await apiRequest<{ appointment_types: WalkinAppointmentType[] }>("/appointment-types", {
    method: "GET",
  });
  return body.appointment_types;
}

export function readWalkinIdImage(file: File): Promise<WalkinOcrResult> {
  const formData = new FormData();
  formData.append("image", file);
  return apiRequest<WalkinOcrResult>("/walkin/ocr", { method: "POST", body: formData });
}

export function registerWalkin(
  input: WalkinRegistrationInput,
): Promise<WalkinRegistrationResult> {
  return apiRequest<WalkinRegistrationResult>("/walkin/register", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
