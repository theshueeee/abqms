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
