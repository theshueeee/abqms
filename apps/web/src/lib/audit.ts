import { apiRequest } from "./api";

// F-15 audit trail reader (docs/api/audit.md). Admin only; the server enforces it.

export type AuditActorType = "patient" | "staff" | "system";

export const AUDIT_MODULES = [
  { id: "appointments", label: "Appointments" },
  { id: "queue", label: "Queue Master" },
  { id: "walkin", label: "Walk-in" },
  { id: "authentication", label: "Authentication" },
  { id: "user_management", label: "User Management" },
  { id: "account_review", label: "Account Review" },
  { id: "patient_data", label: "Patient Data" },
  { id: "clinic_settings", label: "Clinic Settings" },
] as const;

export type AuditModule = (typeof AUDIT_MODULES)[number]["id"];

export const AUDIT_ROLES: { id: AuditActorType; label: string }[] = [
  { id: "patient", label: "Patient" },
  { id: "staff", label: "Admin" },
  { id: "system", label: "System" },
];

export type AuditEntry = {
  log_id: string;
  created_at: string;
  actor_type: AuditActorType;
  actor_id: string | null;
  actor_name: string | null;
  event: string;
  module: AuditModule | null;
  action: string;
  resource: string;
  ip_address: string | null;
  details: Record<string, unknown> | null;
};

export type AuditPage = { entries: AuditEntry[]; page: number; page_size: number; total: number };

export type AuditFilters = { date: string; actorType: AuditActorType | ""; module: AuditModule | ""; page: number };

export const AUDIT_PAGE_SIZE = 20;

export function listAuditLogs(filters: AuditFilters): Promise<AuditPage> {
  const params = new URLSearchParams({ page: String(filters.page), page_size: String(AUDIT_PAGE_SIZE) });
  if (filters.date) params.set("date", filters.date);
  if (filters.actorType) params.set("actor_type", filters.actorType);
  if (filters.module) params.set("module", filters.module);
  return apiRequest<AuditPage>(`/audit-logs?${params.toString()}`, { method: "GET" });
}

export type ActionTone = "created" | "override" | "plain";

const ACTION_LABELS: Record<string, { label: string; tone: ActionTone }> = {
  "auth.signup": { label: "Signed Up", tone: "created" },
  "auth.login": { label: "Login Success", tone: "plain" },
  "auth.logout": { label: "Logout", tone: "plain" },
  "auth.password_reset_requested": { label: "Reset Requested", tone: "plain" },
  "auth.password_reset": { label: "Password Reset", tone: "plain" },
  "staff.create": { label: "Created", tone: "created" },
  "staff.activate": { label: "Status Updated", tone: "plain" },
  "staff.deactivate": { label: "Status Updated", tone: "plain" },
  "appointment.book": { label: "Created", tone: "created" },
  "appointment.follow_up": { label: "Created", tone: "created" },
  "appointment.checkin": { label: "Checked In", tone: "plain" },
  "appointment.no_show": { label: "Status Updated", tone: "plain" },
  "appointment.reschedule": { label: "Rescheduled", tone: "plain" },
  "appointment.cancel": { label: "Cancelled", tone: "plain" },
  "account.system_flag": { label: "Auto-flagged", tone: "override" },
  "account.suspend": { label: "Status Updated", tone: "plain" },
  "account.reinstate": { label: "Status Updated", tone: "plain" },
  "account.warn": { label: "Warned", tone: "plain" },
  "account.keep_suspended": { label: "Status Updated", tone: "plain" },
  "account.flag": { label: "Flagged", tone: "override" },
  "account.dismiss_suggestion": { label: "Suggestion Dismissed", tone: "plain" },
  "account.ai_summary": { label: "AI Summary", tone: "plain" },
  "account.erase": { label: "Data Deleted", tone: "override" },
  "timeblock.create": { label: "Created", tone: "created" },
  "timeblock.release": { label: "Deleted", tone: "plain" },
  "doctor.create": { label: "Created", tone: "created" },
  "doctor.update": { label: "Updated", tone: "plain" },
  "doctor.delete": { label: "Deleted", tone: "plain" },
  "room.create": { label: "Created", tone: "created" },
  "room.update": { label: "Updated", tone: "plain" },
  "room.delete": { label: "Deleted", tone: "plain" },
  "service.create": { label: "Created", tone: "created" },
  "service.update": { label: "Updated", tone: "plain" },
  "queue.call_next": { label: "Called Next", tone: "plain" },
  "queue.emergency_override": { label: "Override", tone: "override" },
  "walkin.register": { label: "Created", tone: "created" },
  "privacy.consent": { label: "Consent Recorded", tone: "plain" },
  "privacy.update": { label: "Details Updated", tone: "plain" },
  "privacy.ai_consent": { label: "AI Consent Changed", tone: "plain" },
  "patient.search": { label: "Patients Searched", tone: "plain" },
  "patient.view": { label: "Patient Viewed", tone: "plain" },
};

export function actionOf(event: string): { label: string; tone: ActionTone } {
  return ACTION_LABELS[event] ?? { label: event, tone: "plain" };
}

export function moduleLabel(module: AuditModule | null): string {
  return AUDIT_MODULES.find((entry) => entry.id === module)?.label ?? "Other";
}

/** `YYYY-MM-DD HH:mm:ss` on the clinic clock (Asia/Kuala_Lumpur). */
export function formatAuditTimestamp(value: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}:${part("second")}`;
}

/** Page buttons around the current page, with `null` where an ellipsis goes. */
export function pageItems(current: number, last: number): (number | null)[] {
  if (last <= 5) return Array.from({ length: last }, (_, index) => index + 1);
  const pages = new Set([1, last, current - 1, current, current + 1].filter((page) => page >= 1 && page <= last));
  const sorted = [...pages].sort((a, b) => a - b);
  const items: (number | null)[] = [];
  sorted.forEach((page, index) => {
    if (index > 0 && page - sorted[index - 1] > 1) items.push(null);
    items.push(page);
  });
  return items;
}
