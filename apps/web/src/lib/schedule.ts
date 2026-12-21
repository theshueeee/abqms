import { apiRequest } from "@/lib/api";

const REQUEST_TIMEOUT_MS = 10000;
// Every date and time here is clinic time (Asia/Kuala_Lumpur, UTC+8 all year), whatever the computer uses.
const CLINIC_OFFSET_MS = 8 * 60 * 60_000;
const SLOT_MINUTES = 30;
const PM_START_MINUTES = 12 * 60;
const PM_END_MINUTES = 17 * 60;

export type AppointmentStatus = "pending" | "confirmed" | "checked_in" | "completed" | "no_show";

export type ScheduleAppointment = {
  appointment_id: string;
  scheduled_datetime: string;
  end_datetime: string;
  status: AppointmentStatus;
  /** F-16: a follow-up names the visit it continues. */
  is_follow_up: boolean;
  parent: { appointment_id: string; scheduled_datetime: string } | null;
  appointment_type: { appointment_type_id: string; appointment_type: string };
  patient: { patient_id: string; full_name: string; email: string; phone_number: string };
};

export type ScheduleBlock = {
  block_id: string;
  start_datetime: string;
  end_datetime: string;
  block_reason: string;
  notes: string | null;
};

export type ScheduleDoctor = {
  doctor_id: string;
  full_name: string;
  status: "available" | "away" | null;
  appointments: ScheduleAppointment[];
  blocks: ScheduleBlock[];
};

export type Schedule = {
  date: string;
  window: { start: string; end: string };
  doctors: ScheduleDoctor[];
};

export type PatientMatch = {
  patient_id: string;
  full_name: string;
  email: string;
  phone_number: string;
  date_of_birth: string;
  account_status: "active" | "flagged" | "suspended";
  id_type: string | null;
  id_last4: string | null;
};

export type ActiveService = { appointment_type_id: string; appointment_type: string; default_duration_minutes: number };

export type Availability = {
  slots: Array<{ scheduled_datetime: string }>;
  appointment_type: ActiveService;
  doctor: { doctor_id: string; full_name: string };
};

export function fetchSchedule(date: string): Promise<Schedule> {
  // A request that never answers would otherwise stop the polling for good.
  return apiRequest<Schedule>(`/appointments/schedule?date=${date}`, {
    method: "GET",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
}

export async function searchPatients(q: string, signal?: AbortSignal): Promise<PatientMatch[]> {
  const body = await apiRequest<{ patients: PatientMatch[] }>(
    `/patients/search?q=${encodeURIComponent(q)}`,
    { method: "GET", signal },
  );
  return body.patients;
}

export async function listActiveServices(): Promise<ActiveService[]> {
  const body = await apiRequest<{ appointment_types: ActiveService[] }>("/appointment-types", { method: "GET" });
  return body.appointment_types;
}

export function fetchAvailability(date: string, doctorId: string, appointmentTypeId: string): Promise<Availability> {
  const query = new URLSearchParams({ date, doctor_id: doctorId, appointment_type_id: appointmentTypeId });
  return apiRequest<Availability>(`/appointments/availability?${query}`, { method: "GET" });
}

export type StaffBooking = {
  patient_id: string;
  doctor_id: string;
  appointment_type_id: string;
  scheduled_datetime: string;
};

export async function bookForPatient(input: StaffBooking): Promise<void> {
  await apiRequest("/appointments", { method: "POST", body: JSON.stringify(input) });
}

export type FollowUpBooking = Omit<StaffBooking, "patient_id">;

/** F-16: books the next visit of a completed one; the patient comes from that visit. */
export async function bookFollowUp(parentAppointmentId: string, input: FollowUpBooking): Promise<void> {
  await apiRequest(`/appointments/${parentAppointmentId}/follow-up`, { method: "POST", body: JSON.stringify(input) });
}

/** Today's date in clinic time, as YYYY-MM-DD. `now` is for tests. */
export function clinicToday(now = Date.now()): string {
  return new Date(now + CLINIC_OFFSET_MS).toISOString().slice(0, 10);
}

export function isDateKey(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 24 * 60 * 60_000).toISOString().slice(0, 10);
}

/** The PM grid's columns: 12:00 to 16:30 in 30-minute steps, as HH:MM. */
export const SLOT_TIMES: string[] = Array.from(
  { length: (PM_END_MINUTES - PM_START_MINUTES) / SLOT_MINUTES },
  (_, index) => {
    const minutes = PM_START_MINUTES + index * SLOT_MINUTES;
    return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  },
);

/** The instant a slot on `date` starts. */
export function slotInstant(date: string, time: string): string {
  return new Date(`${date}T${time}:00+08:00`).toISOString();
}

/** "12:00 PM" style label for an HH:MM column. */
export function slotLabel(time: string): string {
  const [hour, minute] = time.split(":").map(Number);
  return `${hour % 12 === 0 ? 12 : hour % 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

/**
 * Which columns an interval covers on the grid, clipped to the PM window: the first column and how many it spans.
 * Null when it misses the window entirely.
 */
export function gridSpan(date: string, start: string, end: string): { column: number; span: number } | null {
  const windowStart = Date.parse(slotInstant(date, SLOT_TIMES[0]));
  const windowEnd = windowStart + (PM_END_MINUTES - PM_START_MINUTES) * 60_000;
  const from = Math.max(Date.parse(start), windowStart);
  const to = Math.min(Date.parse(end), windowEnd);
  if (to <= from) return null;
  const slotMs = SLOT_MINUTES * 60_000;
  const column = Math.floor((from - windowStart) / slotMs);
  const last = Math.ceil((to - windowStart) / slotMs);
  return { column, span: last - column };
}

/** Whether something (an appointment or a block) already occupies a column. */
export function occupiedColumns(date: string, doctor: ScheduleDoctor): Set<number> {
  const taken = new Set<number>();
  const mark = (start: string, end: string) => {
    const span = gridSpan(date, start, end);
    if (!span) return;
    for (let index = span.column; index < span.column + span.span; index += 1) taken.add(index);
  };
  doctor.appointments.forEach((appointment) => mark(appointment.scheduled_datetime, appointment.end_datetime));
  doctor.blocks.forEach((block) => mark(block.start_datetime, block.end_datetime));
  return taken;
}

export const statusLabels: Record<AppointmentStatus, string> = {
  pending: "Pending",
  confirmed: "Confirmed",
  checked_in: "Checked in",
  completed: "Completed",
  no_show: "No-show",
};

export function initials(name: string): string {
  const words = name.replace(/^dr\.?\s+/i, "").split(/\s+/).filter(Boolean);
  return (words.length > 1 ? `${words[0][0]}${words[words.length - 1][0]}` : (words[0] ?? "?").slice(0, 2)).toUpperCase();
}
