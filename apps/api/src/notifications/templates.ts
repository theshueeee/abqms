// F-14: fixed message templates. Visit messages name the time in clinic time (OQ-14), the doctor and
// the appointment type (FR-NOTIF-08). The warning never carries the admin's notes (FR-MED-12).
import type { EmailMessage, PushMessage } from "./adapters";

export type VisitDetails = {
  appointment_id: string;
  scheduled_datetime: Date;
  doctor: { full_name: string };
  appointment_type: { appointment_type: string };
};

const DASHBOARD_URL = "/patient/dashboard";

const clinicTime = new Intl.DateTimeFormat("en-MY", {
  timeZone: "Asia/Kuala_Lumpur",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/** For example "Fri, 26 Dec, 2:30 pm", in clinic time whatever the server's zone. */
export function formatClinicTime(instant: Date): string {
  return clinicTime.format(instant);
}

function visitLine(visit: VisitDetails): string {
  return `${visit.appointment_type.appointment_type} with ${visit.doctor.full_name}, ${formatClinicTime(visit.scheduled_datetime)}.`;
}

export function bookingConfirmation(visit: VisitDetails): PushMessage {
  return {
    title: "Booking confirmed",
    body: `${visitLine(visit)} Check-in opens 30 minutes before your time and closes 15 minutes after it.`,
    url: DASHBOARD_URL,
    tag: `confirmation-${visit.appointment_id}`,
  };
}

export function dayBeforeReminder(visit: VisitDetails): PushMessage {
  return {
    title: "Your appointment is tomorrow",
    body: `${visitLine(visit)} Check-in opens 30 minutes before your time and closes 15 minutes after it.`,
    url: DASHBOARD_URL,
    tag: `reminder-${visit.appointment_id}`,
  };
}

export function accountWarning(): PushMessage {
  return {
    title: "Your account has a warning",
    body: "The clinic reviewed your account and restored access with a warning. Further late changes or missed visits may lead to suspension.",
    url: DASHBOARD_URL,
    tag: "account-warning",
  };
}

export function passwordResetEmail(link: string, validMinutes: number): EmailMessage {
  return {
    subject: "Reset your DentaQueue password",
    text: [
      "We received a request to reset the password for your DentaQueue account.",
      "",
      `Open this link to choose a new password. It works once and expires in ${validMinutes} minutes:`,
      link,
      "",
      "If you did not ask for this, you can ignore this email; your password has not changed.",
    ].join("\n"),
  };
}
