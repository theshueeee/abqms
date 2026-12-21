import { ApiError, apiRequest } from "@/lib/api";

const REQUEST_TIMEOUT_MS = 10000;

export type MasterTicket = {
  ticket_id: string;
  /** F-16: the visit behind the ticket, so a completed one can be followed up. */
  appointment_id: string;
  is_follow_up: boolean;
  queue_number: string;
  status: "waiting" | "called" | "in_progress" | "completed";
  patient_name: string;
  service: string;
  doctor_name: string;
  room_name: string | null;
  is_emergency_override: boolean;
  arrived_at: string;
  called_at: string | null;
  completed_at: string | null;
};

export type MasterViewDoctor = {
  doctor_id: string;
  doctor_name: string;
  current_ticket_id: string | null;
  waiting: MasterTicket[];
  in_progress: MasterTicket[];
  completed: MasterTicket[];
};

export type MasterView = { queue_date: string; doctors: MasterViewDoctor[] };

export type CallNextResult =
  | { kind: "advanced"; calledTicketId: string | null; doctor: MasterViewDoctor }
  | { kind: "empty"; doctor: MasterViewDoctor }
  | { kind: "stale"; doctor: MasterViewDoctor };

export function fetchMasterView(): Promise<MasterView> {
  // A request that never answers would otherwise stop the polling for good.
  return apiRequest<MasterView>("/queue/master-view", {
    method: "GET",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
}

/** Sends the ticket this screen shows in consultation, so a second press cannot advance twice (OQ-13). */
export async function callNext(doctorId: string, expectedCurrentTicketId: string | null): Promise<CallNextResult> {
  try {
    const body = await apiRequest<{ advanced: boolean; called_ticket_id?: string | null; doctor: MasterViewDoctor }>(
      "/queue/call-next",
      {
        method: "POST",
        body: JSON.stringify({ doctor_id: doctorId, expected_current_ticket_id: expectedCurrentTicketId }),
      },
    );
    return body.advanced
      ? { kind: "advanced", calledTicketId: body.called_ticket_id ?? null, doctor: body.doctor }
      : { kind: "empty", doctor: body.doctor };
  } catch (error) {
    const doctor = (error instanceof ApiError && error.status === 409
      ? (error.body as { doctor?: MasterViewDoctor } | undefined)?.doctor
      : undefined);
    if (doctor) return { kind: "stale", doctor };
    throw error;
  }
}

/** F-10: the dialog's quick-reason chips. They only fill the reason text; the API takes any reason. */
export const QUICK_REASONS = ["Medical Emergency", "Doctor Referral", "Admin Priority"] as const;

export type OverridePreview = {
  ticket: {
    ticket_id: string;
    queue_number: string;
    patient_name: string;
    service: string;
    duration_minutes: number;
    current_place: number;
    new_place: number;
  };
  displaced: {
    ticket_id: string;
    queue_number: string;
    patient_name: string;
    current_place: number;
    new_place: number;
    /** The queue number that held the new place before the override. */
    pushed_to_slot: string;
    delay_minutes: number;
  }[];
  /** The waiting order the preview was computed from; confirm sends it back. */
  waiting_ticket_ids: string[];
};

export type OverrideResult =
  | { kind: "applied"; doctor: MasterViewDoctor }
  | { kind: "stale"; preview: OverridePreview }
  | { kind: "refused"; message: string };

export function previewOverride(ticketId: string): Promise<OverridePreview> {
  return apiRequest<OverridePreview>(
    `/queue/emergency-override/preview?ticket_id=${encodeURIComponent(ticketId)}`,
    { method: "GET", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
  );
}

/** Sends the order the preview showed, so an outdated preview is refused rather than applied (OQ-13). */
export async function confirmOverride(preview: OverridePreview, reason: string): Promise<OverrideResult> {
  try {
    const body = await apiRequest<{ doctor: MasterViewDoctor }>("/queue/emergency-override", {
      method: "POST",
      body: JSON.stringify({
        ticket_id: preview.ticket.ticket_id,
        reason,
        expected_waiting_ticket_ids: preview.waiting_ticket_ids,
      }),
    });
    return { kind: "applied", doctor: body.doctor };
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      const body = error.body as { code?: string; preview?: OverridePreview } | undefined;
      if (body?.code === "stale" && body.preview) return { kind: "stale", preview: body.preview };
      return { kind: "refused", message: error.message };
    }
    throw error;
  }
}
