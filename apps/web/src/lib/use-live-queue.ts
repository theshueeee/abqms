"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "@/lib/api";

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
  | { view: "ticket"; queue: LiveQueue; outOfDate: boolean };

type Appointment = { doctor_id: string; scheduled_datetime: string; status: string };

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

async function findQueue(): Promise<{ doctorId: string; queue: LiveQueue } | null> {
  const { appointments } = await get<{ appointments: Appointment[] }>("/appointments");
  const today = clinicDay(new Date());
  const doctorIds = appointments
    .filter((entry) => entry.status === "checked_in" && clinicDay(entry.scheduled_datetime) === today)
    .sort((left, right) => Date.parse(right.scheduled_datetime) - Date.parse(left.scheduled_datetime))
    .map((entry) => entry.doctor_id);

  for (const doctorId of new Set(doctorIds)) {
    const queue = await fetchQueue(doctorId);
    if (queue) return { doctorId, queue };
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
    let doctorId: string | null = null;

    async function load() {
      const current = doctorId ? await fetchQueue(doctorId) : null;
      if (current) return current;
      // No doctor yet, or the ticket has gone: look again before saying there is none.
      const found = await findQueue();
      doctorId = found?.doctorId ?? null;
      return found?.queue ?? null;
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
        const queue = await load();
        if (!stopped) {
          setState(queue ? { view: "ticket", queue, outOfDate: false } : { view: "empty", outOfDate: false });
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
