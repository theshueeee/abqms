"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "@/lib/api";
import {
  callNext,
  fetchMasterView,
  type MasterTicket,
  type MasterView,
  type MasterViewDoctor,
} from "@/lib/master-view";
import { doctorsApi } from "@/lib/clinic-resources";
import { clinicToday, shiftDate } from "@/lib/schedule";
import { StaffNavigation } from "../staff-navigation";
import { BookingPanel } from "../schedule/booking-panel";
import { OverrideDialog } from "./override-dialog";
import type { FollowUpOf } from "../schedule/booking-panel";

const POLL_MS = 5000;

type ViewState =
  | { view: "loading" }
  | { view: "error"; message: string }
  | { view: "ready"; data: MasterView; outOfDate: boolean };

type Notice = { tone: "info" | "success" | "error"; text: string } | null;

function formatTime(value: string | null): string {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(value));
}

function formatDay(value: string): string {
  return new Intl.DateTimeFormat("en-MY", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00Z`));
}

/** Polls Master View every 5 s (OQ-18), pausing while the tab is hidden. */
function useMasterView(enabled: boolean) {
  const [state, setState] = useState<ViewState>({ view: "loading" });
  const refreshRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let running = false;
    let again = false;
    let timer: number | undefined;

    async function poll() {
      window.clearTimeout(timer);
      if (stopped || document.hidden) return;
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        const data = await fetchMasterView();
        if (!stopped) setState({ view: "ready", data, outOfDate: false });
      } catch (error) {
        if (stopped) return;
        if (error instanceof ApiError && error.status === 401) {
          stopped = true;
          window.location.assign("/login");
          return;
        }
        const message = error instanceof ApiError ? error.message : "Unable to load the queue.";
        setState((previous) => (previous.view === "ready" ? { ...previous, outOfDate: true } : { view: "error", message }));
      } finally {
        running = false;
      }
      if (stopped) return;
      if (again) {
        again = false;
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
  }, [enabled]);

  /** Shows a doctor's fresh state from a call-next response without waiting for the next poll. */
  const applyDoctor = useCallback((doctor: MasterViewDoctor) => {
    setState((previous) => previous.view !== "ready" ? previous : {
      ...previous,
      data: {
        ...previous.data,
        doctors: previous.data.doctors.map((entry) => (entry.doctor_id === doctor.doctor_id ? doctor : entry)),
      },
    });
  }, []);

  const retry = useCallback(() => {
    setState({ view: "loading" });
    refreshRef.current();
  }, []);

  /** Polls now, keeping what is on screen until the answer arrives. */
  const refresh = useCallback(() => refreshRef.current(), []);

  return { state, applyDoctor, retry, refresh };
}

type FollowUpRequest = { ticket: MasterTicket; doctorId: string; opener: HTMLElement };

function TicketRow({ ticket, onFollowUp }: { ticket: MasterTicket; onFollowUp?: (opener: HTMLElement) => void }) {
  const time = ticket.completed_at ?? ticket.called_at ?? ticket.arrived_at;
  const timeLabel = ticket.completed_at ? "Finished" : ticket.called_at ? "Called" : "Arrived";
  return (
    <li className="rounded-xl border border-slate-200 bg-white px-4 py-3" data-cy="queue-ticket">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-black text-slate-900">
            {ticket.queue_number}
            {ticket.is_emergency_override ? (
              <span className="ml-2 rounded-full bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-700">Emergency</span>
            ) : null}
            {ticket.status === "called" ? (
              <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">Called</span>
            ) : null}
          </p>
          <p className="truncate text-sm font-semibold text-slate-700">{ticket.patient_name}</p>
          <p className="text-xs text-slate-500">
            {ticket.service} · {ticket.room_name ?? "No room"} · {ticket.doctor_name}
          </p>
        </div>
        <time dateTime={time} className="shrink-0 text-xs text-slate-500">
          {timeLabel} {formatTime(time)}
        </time>
      </div>
      {ticket.is_follow_up ? (
        <span className="mt-1 inline-block rounded-full bg-violet-100 px-2 py-0.5 text-xs font-bold text-violet-800">Follow-up</span>
      ) : null}
      {onFollowUp ? (
        <button
          type="button"
          onClick={(event) => onFollowUp(event.currentTarget)}
          aria-label={`Book follow-up for ${ticket.patient_name} (${ticket.queue_number})`}
          className="mt-2 text-sm font-bold text-teal-800 underline"
        >
          Book follow-up
        </button>
      ) : null}
    </li>
  );
}

function Column({
  title,
  tickets,
  empty,
  onFollowUp,
}: {
  title: string;
  tickets: MasterTicket[];
  empty: string;
  onFollowUp?: (ticket: MasterTicket, opener: HTMLElement) => void;
}) {
  const id = `col-${title.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <section aria-labelledby={id} className="rounded-2xl bg-slate-50 p-4">
      <h3 id={id} className="mb-3 flex items-center justify-between text-sm font-black uppercase tracking-wide text-slate-600">
        {title}
        <span className="rounded-full bg-white px-2 py-0.5 text-xs text-slate-700">{tickets.length}</span>
      </h3>
      {tickets.length === 0 ? (
        <p className="text-sm text-slate-500">{empty}</p>
      ) : (
        <ul className="space-y-2">
          {tickets.map((ticket) => (
            <TicketRow
              key={ticket.ticket_id}
              ticket={ticket}
              onFollowUp={onFollowUp ? (opener) => onFollowUp(ticket, opener) : undefined}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function DoctorQueue({
  doctor,
  onDoctor,
  onRefresh,
  onFollowUp,
}: {
  doctor: MasterViewDoctor;
  onDoctor: (doctor: MasterViewDoctor) => void;
  onRefresh: () => void;
  onFollowUp: (request: FollowUpRequest) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [overriding, setOverriding] = useState(false);
  const overrideButton = useRef<HTMLButtonElement>(null);
  const serving = doctor.in_progress[0];
  const nextUp = doctor.waiting[0];
  const canOverride = doctor.waiting.some((ticket) => !ticket.is_emergency_override);

  async function press() {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await callNext(doctor.doctor_id, doctor.current_ticket_id);
      // Every answer, the refusal included, carries the doctor's queue as it now stands.
      onDoctor(result.doctor);
      if (result.kind === "stale") {
        setNotice({ tone: "info", text: "The queue had already moved on. It has been refreshed; check it and try again." });
      } else if (result.kind === "empty") {
        setNotice({ tone: "info", text: "No one is waiting." });
      } else {
        const called = result.doctor.in_progress[0];
        setNotice({
          tone: "success",
          text: called ? `Now serving ${called.queue_number}.` : "Consultation finished. No one else is waiting.",
        });
      }
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof ApiError ? error.message : "Unable to call the next patient." });
    } finally {
      setBusy(false);
    }
  }

  const buttonLabel = busy
    ? "Calling…"
    : serving
      ? nextUp ? `Finish ${serving.queue_number} and call ${nextUp.queue_number}` : `Finish ${serving.queue_number}`
      : nextUp ? `Call ${nextUp.queue_number}` : "Call next";

  return (
    <article
      aria-labelledby={`doctor-${doctor.doctor_id}`}
      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_10px_30px_rgba(24,33,31,0.05)]"
      data-cy="doctor-queue"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id={`doctor-${doctor.doctor_id}`} className="text-lg font-black text-slate-900">{doctor.doctor_name}</h2>
          <p className="text-sm text-slate-600">
            Now serving:{" "}
            <span className="font-bold text-teal-800" data-cy="now-serving">{serving ? serving.queue_number : "No one"}</span>
            {" · "}
            {doctor.waiting.length} waiting
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <button
            ref={overrideButton}
            type="button"
            onClick={() => {
              setNotice(null);
              setOverriding(true);
            }}
            disabled={busy || !canOverride}
            className="inline-flex h-11 items-center justify-center rounded-full border border-red-300 bg-white px-5 text-sm font-bold text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Emergency override
          </button>
          <button
            type="button"
            onClick={() => void press()}
            disabled={busy || (!serving && !nextUp)}
            className="inline-flex h-11 items-center justify-center rounded-full bg-[#087b78] px-5 text-sm font-bold text-white transition hover:bg-[#066764] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {buttonLabel}
          </button>
        </div>
      </div>
      {overriding ? (
        <OverrideDialog
          doctor={doctor}
          returnFocus={() => overrideButton.current}
          onClose={() => setOverriding(false)}
          onApplied={(updated, queueNumber) => {
            setOverriding(false);
            onDoctor(updated);
            setNotice({ tone: "success", text: `${queueNumber} moved to the front of the queue.` });
          }}
          onRefused={(message) => {
            setOverriding(false);
            setNotice({ tone: "error", text: message });
            onRefresh();
          }}
        />
      ) : null}
      {notice ? (
        <p
          role={notice.tone === "error" ? "alert" : "status"}
          className={`mt-3 rounded-lg border px-3 py-2 text-sm ${
            notice.tone === "error"
              ? "border-red-200 bg-red-50 text-red-700"
              : notice.tone === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-sky-200 bg-sky-50 text-sky-800"
          }`}
        >
          {notice.text}
        </p>
      ) : null}
      <div className="mt-5 grid gap-4 lg:grid-cols-3">
        <Column title="Waiting" tickets={doctor.waiting} empty="No one waiting." />
        <Column title="In progress" tickets={doctor.in_progress} empty="No one in consultation." />
        <Column
          title="Completed"
          tickets={doctor.completed}
          empty="No finished visits yet today."
          onFollowUp={(ticket, opener) => onFollowUp({ ticket, doctorId: doctor.doctor_id, opener })}
        />
      </div>
    </article>
  );
}

export default function StaffQueuePage() {
  const [role, setRole] = useState<"pending" | "admin">("pending");
  const [sessionError, setSessionError] = useState("");
  const [doctorFilter, setDoctorFilter] = useState("all");
  const { state, applyDoctor, retry, refresh } = useMasterView(role === "admin");
  const [followUp, setFollowUp] = useState<FollowUpRequest | null>(null);
  const [activeDoctors, setActiveDoctors] = useState<Array<{ doctor_id: string; full_name: string }>>([]);
  const [announcement, setAnnouncement] = useState("");

  async function openFollowUp(request: FollowUpRequest) {
    setAnnouncement("");
    try {
      // The panel offers only doctors who can still be booked.
      const list = await doctorsApi.list();
      setActiveDoctors(list.map((entry) => ({ doctor_id: entry.id, full_name: entry.name })));
      setFollowUp(request);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) window.location.assign("/login");
      else setAnnouncement(error instanceof ApiError ? error.message : "Unable to load doctors.");
    }
  }

  useEffect(() => {
    let cancelled = false;
    apiRequest<{ user: { role?: string } }>("/auth/me", { method: "GET" })
      .then((body) => {
        if (cancelled) return;
        if (body.user?.role === "admin") setRole("admin");
        else window.location.assign("/patient/dashboard");
      })
      .catch((error) => {
        if (cancelled) return;
        if (error instanceof ApiError && error.status === 401) window.location.assign("/login");
        else setSessionError("Unable to verify your session.");
      });
    return () => { cancelled = true; };
  }, []);

  if (role === "pending") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f7f8f6]">
        <p role={sessionError ? "alert" : "status"} className="text-sm font-semibold text-slate-600">
          {sessionError || "Checking session..."}
        </p>
      </main>
    );
  }

  const doctors = state.view === "ready" ? state.data.doctors : [];
  const shown = doctorFilter === "all" ? doctors : doctors.filter((doctor) => doctor.doctor_id === doctorFilter);

  return (
    <div className="min-h-screen bg-[#f7f8f6] lg:pl-60">
      <StaffNavigation active="queue" />
      <main className="mx-auto max-w-6xl px-5 py-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-black tracking-tight text-slate-900">Queue</h1>
            <p className="text-sm text-slate-600">
              {state.view === "ready" ? formatDay(state.data.queue_date) : "Today's walk-in and checked-in patients"}
            </p>
          </div>
          {doctors.length > 1 ? (
            <label className="text-sm font-semibold text-slate-800">
              Doctor
              <select
                value={doctorFilter}
                onChange={(event) => setDoctorFilter(event.target.value)}
                className="ml-2 h-10 rounded-xl border border-[#cbd8d4] bg-white px-3 text-base"
              >
                <option value="all">All doctors</option>
                {doctors.map((doctor) => (
                  <option key={doctor.doctor_id} value={doctor.doctor_id}>{doctor.doctor_name}</option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        <p role="status" className={announcement ? "mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800" : "sr-only"}>
          {announcement}
        </p>

        {state.view === "ready" && state.outOfDate ? (
          <p role="status" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            Could not refresh the queue. Showing the last update; retrying.
          </p>
        ) : null}

        <div className="mt-6 space-y-6">
          {state.view === "loading" ? (
            <p role="status" className="text-sm font-semibold text-slate-600">Loading queue…</p>
          ) : state.view === "error" ? (
            <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
              <p>{state.message}</p>
              <button type="button" onClick={retry} className="mt-3 font-bold underline">Try again</button>
            </div>
          ) : shown.length === 0 ? (
            <p className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
              No doctors are set up. Add one in Settings.
            </p>
          ) : (
            shown.map((doctor) => (
              <DoctorQueue key={doctor.doctor_id} doctor={doctor} onDoctor={applyDoctor} onRefresh={refresh} onFollowUp={(request) => void openFollowUp(request)} />
            ))
          )}
        </div>
      </main>
      {followUp ? (
        <BookingPanel
          prefill={{
            doctorId: activeDoctors.some((entry) => entry.doctor_id === followUp.doctorId) ? followUp.doctorId : "",
            date: shiftDate(clinicToday(), 1),
            time: "",
          }}
          followUpOf={{
            appointmentId: followUp.ticket.appointment_id,
            patient: { full_name: followUp.ticket.patient_name },
            description: `Follow-up to today's ${followUp.ticket.queue_number} visit (${formatTime(followUp.ticket.arrived_at)}) with ${followUp.ticket.doctor_name}`,
          } satisfies FollowUpOf}
          doctors={activeDoctors}
          onClose={() => {
            followUp.opener.focus();
            setFollowUp(null);
          }}
          onBooked={async (message) => {
            const opener = followUp.opener;
            setFollowUp(null);
            setAnnouncement(message);
            opener.focus();
          }}
          onConflict={() => undefined}
        />
      ) : null}
    </div>
  );
}
