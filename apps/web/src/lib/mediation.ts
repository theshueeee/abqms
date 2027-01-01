import { apiRequest } from "./api";

// F-19 suspension mediation portal and F-20 suggestions client (api/accounts.md).

export type ReviewTab = "all" | "suggested" | "flagged" | "suspended" | "warned";
export type ReviewStatus = "flagged" | "suspended" | "warned" | "active";
export type AccountStatus = "active" | "flagged" | "suspended";
export type SignalKey = "late_cancellations" | "no_shows" | "reschedules";
export type Signals = Record<SignalKey, number> & { strongest: SignalKey | null; window_days: number };
export type ConcernLevel = "low" | "medium" | "high";

export type ReviewPatient = {
  patient_id: string;
  full_name: string;
  ic_number: string | null;
  phone_number: string;
  email: string;
  account_status: AccountStatus;
};

export type ReviewItem = {
  patient: ReviewPatient;
  // Only a suggested patient can be "active" here.
  review_status: ReviewStatus;
  signals: Signals;
  concern: ConcernLevel;
  last_action: { label: string; at: string; by: string | null } | null;
};

export type AiAction = "flag" | "dismiss" | "suspend" | "warn" | "clear_flag" | "reinstate" | "keep_suspended";

export type AiSummary = { summary_id: string; summary: string; suggested_action: AiAction; created_at: string };

export type ReviewPage = {
  items: ReviewItem[];
  counts: Record<ReviewTab, number>;
  page: number;
  page_size: number;
  total: number;
  // Optional because the web app and API deploy separately.
  ai?: { enabled: boolean; decided: number; followed: number };
};

export type TimelineEvent = {
  type:
    | "flagged"
    | "suspended"
    | "reinstated"
    | "flag_cleared"
    | "warned"
    | "kept_suspended"
    | "suggestion_dismissed"
    | "late_cancellation"
    | "cancellation"
    | "no_show"
    | "reschedule";
  at: string;
  source: string;
  title: string;
  details: {
    reason?: string;
    notes?: string | null;
    service?: string;
    doctor?: string;
    scheduled_datetime?: string;
    reason_text?: string | null;
    minutes_before?: number | null;
    old_scheduled_datetime?: string;
    new_scheduled_datetime?: string;
  };
};

export type Timeline = {
  patient: ReviewPatient;
  review_status: ReviewStatus;
  signals: Signals;
  concern: ConcernLevel;
  suggested: boolean;
  // Optional because the web app and API deploy separately. False hides the AI button (FR-PRIV-07).
  ai_consent?: boolean;
  // Null when there is no summary, or the account changed since it was made (FR-AIR-09).
  ai_summary?: AiSummary | null;
  events: TimelineEvent[];
};

export type MediationAction = "suspend" | "warn" | "keep-suspended" | "reinstate" | "flag" | "dismiss-suggestion";

export const MODERATION_EVENTS = new Set<TimelineEvent["type"]>([
  "flagged",
  "suspended",
  "reinstated",
  "flag_cleared",
  "warned",
  "kept_suspended",
  "suggestion_dismissed",
]);

export function fetchReview(tab: ReviewTab, q: string, page: number): Promise<ReviewPage> {
  const params = new URLSearchParams({ status: tab, page: String(page) });
  if (q) params.set("q", q);
  return apiRequest<ReviewPage>(`/accounts/review?${params}`, { method: "GET" });
}

export function fetchTimeline(patientId: string): Promise<Timeline> {
  return apiRequest<Timeline>(`/accounts/${patientId}/timeline`, { method: "GET" });
}

export async function requestAiSummary(patientId: string): Promise<AiSummary> {
  const body = await apiRequest<{ ai_summary: AiSummary }>(`/accounts/${patientId}/ai-summary`, { method: "POST" });
  return body.ai_summary;
}

export function submitAction(
  patientId: string,
  action: MediationAction,
  notes: string,
  expectedStatus: AccountStatus,
  summaryId?: string,
): Promise<unknown> {
  const body: Record<string, string> = { expected_status: expectedStatus };
  // Records whether the admin followed the summary on screen (FR-AIR-10).
  if (summaryId) body.summary_id = summaryId;
  // Flagging sends only the reason the admin confirmed (FR-AIR-04).
  if (notes && action !== "flag") body.admin_notes = notes;
  // The F-12 suspend contract needs a reason; the portal uses the notes for it.
  if (action === "suspend" || action === "flag") body.reason = notes;
  return apiRequest(`/accounts/${patientId}/${action}`, { method: "PATCH", body: JSON.stringify(body) });
}
