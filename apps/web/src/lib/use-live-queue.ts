"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "@/lib/api";
import { clinicNow, syncClinicClock } from "@/lib/clinic-clock";

const POLL_MS = 5000;
const REQUEST_TIMEOUT_MS = 10000;

export type QueueStatus = "waiting" | "called" | "in_progress";

export const QUEUE_STATUS_LABELS: Record<QueueStatus, string> = {
  waiting: "Waiting",
  called: "Called",
  in_progress: "In Progress",
};

export type LiveQueue = {
  queue_date: string;
  active_ticket_count: number;
  now_serving: string | null;
  up_next: { queue_number: string; status: QueueStatus; is_you: boolean }[];
  ticket: {
    room: string | null;
    queue_number: string;
    status: QueueStatus;
    position: number;
    distance_to_turn: number;
    estimated_wait_minutes: number;
    is_emergency_override: boolean;
  };
};

type QueueState =
  | { view: "loading" }
  | { view: "error"; message: string }
  | { view: "empty"; outOfDate: boolean }
  // The signed-in patient's own name; the queue response carries no names (FR-QUEUE-05).
  | { view: "ticket"; queue: LiveQueue; patientName: string | null; outOfDate: boolean };

type Appointment = {
  doctor_id: string;
  scheduled_datetime: string;
  status: string;
  patient?: { full_name: string };
};

type FoundQueue = { doctorId: string; patientName: string | null; queue: LiveQueue };

function get<T>(path: string): Promise<T> {
  // A request that never answers would otherwise stop the polling for good.
  return apiRequest<T>(path, { method: "GET", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}

function clinicDay(value: string | Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur" }).format(new Date(value));
}

/** The doctor's queue for this patient, or null when they hold no active ticket there. */
async function fetchQueue(doctorId: string): Promise<LiveQueue | null> {
  try {
    return await get<LiveQueue>(`/queue/live/${doctorId}`);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

async function findQueue(): Promise<FoundQueue | null> {
  const { appointments, now } = await get<{ appointments: Appointment[]; now?: string }>("/appointments");
  syncClinicClock(now);
  const today = clinicDay(new Date(clinicNow()));
  const doctorIds = appointments
    .filter((entry) => entry.status === "checked_in" && clinicDay(entry.scheduled_datetime) === today)
    .sort((left, right) => Date.parse(right.scheduled_datetime) - Date.parse(left.scheduled_datetime))
    .map((entry) => entry.doctor_id);

  for (const doctorId of new Set(doctorIds)) {
    const queue = await fetchQueue(doctorId);
    if (queue) return { doctorId, patientName: appointments[0]?.patient?.full_name ?? null, queue };
  }
  return null;
}

/** Polls the signed-in patient's live queue (FR-QUEUE-04). Pauses while the tab is hidden. */
export function useLiveQueue() {
  const [state, setState] = useState<QueueState>({ view: "loading" });
  const refreshRef = useRef<() => void>(() => {});

  useEffect(() => {
    let stopped = false;
    let running = false;
    let refreshAgain = false;
    let timer: number | undefined;
    let last: FoundQueue | null = null;

    async function load() {
      const current = last ? await fetchQueue(last.doctorId) : null;
      if (last && current) return (last = { ...last, queue: current });
      // No doctor yet, or the ticket has gone: look again before saying there is none.
      last = await findQueue();
      return last;
    }

    async function poll() {
      window.clearTimeout(timer);
      if (stopped || document.hidden) return;
      if (running) {
        refreshAgain = true;
        return;
      }
      running = true;
      try {
        const found = await load();
        if (!stopped) {
          setState(found
            ? { view: "ticket", queue: found.queue, patientName: found.patientName, outOfDate: false }
            : { view: "empty", outOfDate: false });
        }
      } catch (error) {
        if (stopped) return;
        if (error instanceof ApiError && error.status === 401) {
          stopped = true;
          window.location.assign("/login");
          return;
        }
        const message = error instanceof ApiError ? error.message : "Unable to load the live queue.";
        setState((previous) =>
          previous.view === "ticket" || previous.view === "empty"
            ? { ...previous, outOfDate: true }
            : { view: "error", message });
      } finally {
        running = false;
      }
      if (stopped) return;
      if (refreshAgain) {
        refreshAgain = false;
        void poll();
      } else {
        timer = window.setTimeout(poll, POLL_MS);
      }
    }

    function onVisibilityChange() {
      if (document.hidden) window.clearTimeout(timer);
      else void poll();
    }

    refreshRef.current = () => void poll();
    document.addEventListener("visibilitychange", onVisibilityChange);
    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  const retry = useCallback(() => {
    setState({ view: "loading" });
    refreshRef.current();
  }, []);

  return { state, retry };
}

export function patientsAhead(count: number): string {
  return `${count} ${count === 1 ? "patient" : "patients"} ahead`;
}
