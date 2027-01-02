"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError, apiRequest } from "@/lib/api";
import { clinicNow, syncClinicClock } from "@/lib/clinic-clock";
import { formatClinicTime } from "@/lib/datetime";
import { patientsAhead, QUEUE_STATUS_LABELS, useLiveQueue, type LiveQueue, type QueueStatus } from "@/lib/use-live-queue";
import { PatientShell } from "../../patient-shell";
import { CheckInPanel, MissedVisitPrompt, type CheckInResult } from "./check-in-panel";
import { NotificationBanner } from "./notification-banner";

type AppointmentStatus = "pending" | "confirmed" | "checked_in" | "completed" | "cancelled" | "no_show";

type Appointment = {
  appointment_id: string;
  scheduled_datetime: string;
  status: AppointmentStatus;
  appointment_type: { appointment_type: string };
  doctor: { full_name: string };
};

type PolicyLimits = {
  limit: number;
  window_days: number;
  used: number;
  remaining: number;
};

const UPCOMING_STATUSES: AppointmentStatus[] = ["pending", "confirmed", "checked_in"];

const STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  confirmed: "Confirmed",
  checked_in: "Checked in",
  no_show: "Missed",
  cancelled: "Cancelled",
  completed: "Completed",
};

const STATUS_STYLES: Record<string, string> = {
  pending: "border-slate-200 bg-slate-50 text-slate-600",
  confirmed: "border-emerald-200 bg-emerald-50 text-emerald-700",
  checked_in: "border-teal-200 bg-teal-50 text-[#087b78]",
};

function formatClinicDate(value: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-MY", { timeZone: "Asia/Kuala_Lumpur", ...options }).format(new Date(value));
}

function isToday(value: string, now: number): boolean {
  const day: Intl.DateTimeFormatOptions = { year: "numeric", month: "numeric", day: "numeric" };
  return formatClinicDate(value, day) === formatClinicDate(new Date(now).toISOString(), day);
}

/** The clinic's current time, refreshed so check-in opens without a reload. */
function useNow(): number {
  const [, refresh] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => refresh((count) => count + 1), 5000);
    return () => window.clearInterval(timer);
  }, []);
  // Read on every render, so the first synced time applies as soon as the appointments show.
  return clinicNow();
}

function ClockIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

function DoctorIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20a7 7 0 0 1 14 0" />
    </svg>
  );
}

function StatusChip({ status }: { status: AppointmentStatus }) {
  const style = STATUS_STYLES[status] ?? "border-slate-200 bg-slate-50 text-slate-600";
  return (
    <span className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-bold ${style}`}>
      {STATUS_LABELS[status] ?? status}
    </span>
  );
}

function AppointmentCard({ appointment, now }: { appointment: Appointment; now: number }) {
  const [checkIn, setCheckIn] = useState<CheckInResult | null>(null);
  const status = (checkIn?.status as AppointmentStatus | undefined) ?? appointment.status;
  const scheduled = appointment.scheduled_datetime;
  const fullDate = formatClinicDate(scheduled, { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  return (
    <li className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_10px_30px_rgba(24,33,31,0.05)]">
      <div className="flex items-start gap-4">
        <time
          dateTime={scheduled}
          className="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-2xl bg-slate-50 text-slate-700"
        >
          <span aria-hidden="true" className="text-xs font-black uppercase tracking-wide">
            {formatClinicDate(scheduled, { month: "short" }).toUpperCase()}
          </span>
          <span aria-hidden="true" className="text-2xl font-black leading-none">
            {formatClinicDate(scheduled, { day: "numeric" })}
          </span>
          <span className="sr-only">{fullDate}</span>
        </time>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h3 className="text-base font-black text-slate-900">{appointment.appointment_type.appointment_type}</h3>
            <StatusChip status={status} />
          </div>
          <p className="mt-2 flex items-center gap-2 text-sm font-semibold text-slate-600">
            <ClockIcon />
            <span>
              {formatClinicDate(scheduled, { weekday: "short" })}, {formatClinicTime(scheduled)}
            </span>
          </p>
          <p className="mt-1 flex items-center gap-2 text-sm text-slate-700">
            <DoctorIcon />
            {appointment.doctor.full_name}
          </p>
        </div>
      </div>
      {appointment.status === "confirmed" && isToday(scheduled, now) && (
        <CheckInPanel
          appointmentId={appointment.appointment_id}
          scheduled={scheduled}
          now={now}
          result={checkIn}
          onResult={setCheckIn}
        />
      )}
      {appointment.status === "no_show" && isToday(scheduled, now) && (
        <div className="mt-4 border-t border-slate-100 pt-4">
          <MissedVisitPrompt withMessage />
        </div>
      )}
    </li>
  );
}

/** Large and high contrast, and full width on phones, so older patients can find and tap it easily. */
function BookAppointmentButton() {
  return (
    <Link
      href="/patient/book"
      className="mt-6 inline-flex min-h-16 w-full items-center justify-center gap-3 rounded-full bg-[#045a57] px-3 py-3 text-base font-bold text-white shadow-lg hover:bg-[#034543] sm:w-auto sm:px-10 sm:text-xl"
    >
      <svg viewBox="0 0 24 24" className="h-7 w-7 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M7 3v4M17 3v4M3 10h18" />
      </svg>
      Book an appointment
    </Link>
  );
}

function QuickActionTile({
  href,
  label,
  icon,
  tone = "brand",
}: {
  href: string;
  label: string;
  icon: ReactNode;
  tone?: "brand" | "danger";
}) {
  const iconStyle = tone === "danger" ? "text-red-600 bg-red-50" : "text-[#087b78] bg-[#087b78]/10";
  return (
    <Link
      href={href}
      className="flex flex-col items-center gap-3 rounded-2xl border border-slate-200 bg-white p-5 text-center shadow-[0_10px_30px_rgba(24,33,31,0.05)] hover:border-[#087b78]/40"
    >
      <span className={`flex h-12 w-12 items-center justify-center rounded-xl ${iconStyle}`}>{icon}</span>
      <span className="text-lg font-bold text-slate-900">{label}</span>
    </Link>
  );
}

function PolicyLimitsPanel({
  limits,
  loading,
  error,
}: {
  limits: PolicyLimits | null;
  loading: boolean;
  error: string;
}) {
  if (loading) {
    return (
      <p role="status" className="mt-4 text-sm text-slate-700">
        Loading policy limits...
      </p>
    );
  }
  if (error || !limits) {
    return (
      <p role="alert" className="mt-4 text-sm text-red-700">
        {error || "Unable to load policy limits."}
      </p>
    );
  }

  const percentUsed = limits.limit > 0 ? Math.min(100, (limits.used / limits.limit) * 100) : 0;
  const exhausted = limits.remaining === 0;

  return (
    <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_10px_30px_rgba(24,33,31,0.05)]">
      <div className="flex items-center gap-2">
        <svg viewBox="0 0 24 24" className="h-4 w-4 text-[#087b78]" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M4 12a8 8 0 1 1 2.3 5.6M4 12H2m2 0V8" />
          <path d="M12 8v4l3 2" />
        </svg>
        <p className="text-sm font-black text-slate-900">Reschedule allowance</p>
      </div>
      <p className="mt-3 text-base text-slate-700">
        You have used {limits.used} of {limits.limit} reschedules in the last {limits.window_days} days.
      </p>
      <div
        role="progressbar"
        aria-valuenow={limits.used}
        aria-valuemin={0}
        aria-valuemax={limits.limit}
        aria-label="Reschedules used"
        className="mt-4 h-2 w-full overflow-hidden rounded-full bg-slate-200"
      >
        <div
          className={`h-full rounded-full ${exhausted ? "bg-amber-500" : "bg-[#087b78]"}`}
          style={{ width: `${percentUsed}%` }}
        />
      </div>
      <p className="mt-3 flex items-baseline gap-2">
        <span className="text-2xl font-black text-slate-900">{limits.remaining}</span>
        <span className="text-sm font-bold text-slate-700">
          {exhausted ? "No reschedules remaining" : "remaining"}
        </span>
      </p>
    </div>
  );
}

const TICKET_CHIP_STYLES: Record<QueueStatus, { chip: string; dot: string }> = {
  waiting: { chip: "bg-amber-200/70 text-amber-950", dot: "bg-amber-500" },
  called: { chip: "bg-emerald-100 text-emerald-900", dot: "bg-emerald-600" },
  in_progress: { chip: "bg-teal-100 text-teal-900", dot: "bg-teal-600" },
};

const TICKET_HINTS: Record<QueueStatus, string> = {
  waiting: "Please stay nearby while you wait.",
  called: "The dentist is ready for you.",
  in_progress: "You are with the dentist now.",
};

function ActiveTicketCard({ ticket, outOfDate }: { ticket: LiveQueue["ticket"]; outOfDate: boolean }) {
  const style = TICKET_CHIP_STYLES[ticket.status];
  const ahead = ticket.distance_to_turn > 0
    ? `${patientsAhead(ticket.distance_to_turn)} of you`
    : "You're next";

  return (
    <section
      id="queue"
      aria-labelledby="queue-heading"
      className="mt-8 rounded-3xl border border-slate-300/70 bg-gradient-to-br from-[#fbe9cb] via-[#e6e9df] to-[#dceae9] p-5 shadow-[0_18px_50px_rgba(24,33,31,0.08)] sm:p-6"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-base font-black uppercase tracking-[0.12em] text-amber-800 sm:text-lg">Active queue</p>
          <h2 id="queue-heading" className="mt-2 text-xl font-black text-slate-900 sm:text-2xl">Dental Clinic UM</h2>
        </div>
        <span aria-live="polite" className={`inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-1 text-sm font-bold ${style.chip}`}>
          <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${style.dot}`} />
          {QUEUE_STATUS_LABELS[ticket.status]}
        </span>
      </div>

      <div className="py-8 text-center">
        {outOfDate && (
          <p role="status" className="mb-4 text-sm font-semibold text-amber-900">This may be out of date.</p>
        )}
        <p className="text-base text-slate-600">Your Queue Number</p>
        <p className="mt-1 text-6xl font-black tracking-tight text-[#045a57]">{ticket.queue_number}</p>
        <p className="mx-auto mt-5 flex w-fit max-w-full items-center gap-3 rounded-xl border border-slate-300/70 bg-white/50 px-5 py-3 text-base font-bold text-slate-900 sm:text-lg">
          <svg viewBox="0 0 24 24" className="h-6 w-6 shrink-0 text-amber-800" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="9" cy="8" r="3" />
            <path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5.5a3 3 0 0 1 0 5.8M17 14a5 5 0 0 1 4 4.9V20" />
          </svg>
          {ticket.status === "waiting" ? ahead
            : ticket.status === "called" ? "It's your turn. Please go in now." : "Your visit is in progress."}
        </p>
        {ticket.room && <p className="mt-3 text-sm font-semibold text-slate-600">Room: {ticket.room}</p>}
      </div>

      <div className="flex flex-col gap-4 border-t border-slate-300/80 pt-5 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-2 text-sm text-slate-600">
          <ClockIcon />
          {TICKET_HINTS[ticket.status]}
        </p>
        <Link href="/patient/queue" className="inline-flex h-12 shrink-0 items-center justify-center gap-3 rounded-full bg-[#045a57] px-7 text-sm font-black text-white hover:bg-[#034543]">
          View Live Queue
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </Link>
      </div>
    </section>
  );
}

function QueueCard() {
  const { state, retry } = useLiveQueue();
  if (state.view === "ticket") return <ActiveTicketCard ticket={state.queue.ticket} outOfDate={state.outOfDate} />;

  const outOfDate = state.view === "empty" && state.outOfDate;
  const chip = state.view === "empty" ? null : state.view === "loading" ? "Loading" : "Unavailable";
  const heading = state.view === "empty" ? "No queue ticket yet"
    : state.view === "loading" ? "Checking your queue ticket" : "Queue ticket unavailable";

  return (
    <section id="queue" className="mt-8 rounded-3xl border border-slate-200 bg-white p-6 shadow-[0_18px_50px_rgba(24,33,31,0.08)]" aria-labelledby="queue-heading">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-base font-black uppercase tracking-[0.12em] text-[#087b78] sm:text-lg">Queue status</p>
          <h2 id="queue-heading" aria-live="polite" className="mt-2 text-2xl font-bold text-slate-900">{heading}</h2>
        </div>
        {chip && <span className="rounded-full border border-slate-200 px-3 py-1 text-xs font-bold text-slate-700">{chip}</span>}
      </div>
      <div className="mt-8 border-t border-slate-100 pt-8 text-center">
        {outOfDate && (
          <p role="status" className="mb-4 text-sm font-semibold text-amber-700">This may be out of date.</p>
        )}
        {state.view === "loading" ? (
          <p role="status" className="text-sm text-slate-700">Loading your queue...</p>
        ) : state.view === "error" ? (
          <div role="alert" className="text-sm text-red-700">
            <p>{state.message}</p>
            <button type="button" onClick={retry} className="mt-3 inline-flex h-10 items-center justify-center rounded-full border border-red-300 px-4 font-bold">
              Retry queue
            </button>
          </div>
        ) : (
          <p className="text-lg font-semibold text-slate-900">You get a queue number when you check in for your appointment.</p>
        )}
        <BookAppointmentButton />
      </div>
    </section>
  );
}

export default function PatientDashboardPage() {
  const [name, setName] = useState("");
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loadingAppointments, setLoadingAppointments] = useState(true);
  const [appointmentError, setAppointmentError] = useState("");
  const [reloadToken, setReloadToken] = useState(0);
  const [policyLimits, setPolicyLimits] = useState<PolicyLimits | null>(null);
  const [loadingLimits, setLoadingLimits] = useState(true);
  const [limitsError, setLimitsError] = useState("");
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  // Read on every visit, so a name changed on My Data shows here. Without it the greeting has no name.
  useEffect(() => {
    let cancelled = false;
    apiRequest<{ user: { full_name?: string } }>("/auth/me", { method: "GET" })
      .then(({ user }) => {
        if (!cancelled) setName(user.full_name ?? "");
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoadingAppointments(true);
    setAppointmentError("");
    apiRequest<{ appointments: Appointment[]; now?: string }>("/appointments", { method: "GET" })
      .then((body) => {
        syncClinicClock(body.now);
        if (!cancelled) setAppointments(body.appointments);
      })
      .catch((requestError) => {
        if (!cancelled) {
          setAppointmentError(requestError instanceof ApiError ? requestError.message : "Unable to load appointments.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingAppointments(false);
      });
    return () => { cancelled = true; };
  }, [reloadToken]);

  // BR-02 allowance shown in the Policy Limits panel (F-06).
  useEffect(() => {
    let cancelled = false;
    setLoadingLimits(true);
    setLimitsError("");
    apiRequest<PolicyLimits>("/appointments/policy-limits", { method: "GET" })
      .then((body) => {
        if (!cancelled) setPolicyLimits(body);
      })
      .catch((requestError) => {
        if (!cancelled) {
          setLimitsError(requestError instanceof ApiError ? requestError.message : "Unable to load policy limits.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingLimits(false);
      });
    return () => { cancelled = true; };
  }, []);

  const now = useNow();
  const upcoming = useMemo(() => {
    return appointments
      .filter((appointment) =>
        // Today's confirmed visits stay after their start time, so the patient can check in (F-05);
        // today's missed ones stay too, so the patient sees why and can book again (OQ-24).
        ((appointment.status === "confirmed" || appointment.status === "no_show") &&
          isToday(appointment.scheduled_datetime, now)) ||
        (UPCOMING_STATUSES.includes(appointment.status) &&
          new Date(appointment.scheduled_datetime).getTime() >= now))
      .sort((left, right) =>
        new Date(left.scheduled_datetime).getTime() - new Date(right.scheduled_datetime).getTime());
  }, [appointments, now]);

  return (
    <PatientShell active="home">
      <div className="mx-auto max-w-5xl px-5 py-8 sm:px-8 lg:px-12 lg:py-10">
        <header className="flex items-start justify-between gap-4">
          <h1 className="min-w-0 break-words text-3xl font-black tracking-tight text-slate-900 sm:text-4xl">
            Hello{name && `, ${name}`}
          </h1>
          <button
            type="button"
            aria-label="Notification settings"
            aria-expanded={notificationsOpen}
            onClick={() => setNotificationsOpen((value) => !value)}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
            </svg>
          </button>
        </header>

        <NotificationBanner open={notificationsOpen} onClose={() => setNotificationsOpen(false)} />

        <QueueCard />

        <section className="mt-8" aria-labelledby="quick-actions">
          <h2 id="quick-actions" className="text-lg font-black text-slate-900">Quick actions</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <QuickActionTile
              href="/patient/book"
              label="Book Appointment"
              icon={
                <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <rect x="3" y="5" width="18" height="16" rx="2" />
                  <path d="M7 3v4M17 3v4M3 10h18" />
                </svg>
              }
            />
            <QuickActionTile
              href="/patient/reschedule"
              label="Reschedule"
              icon={
                <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <path d="M4 12a8 8 0 1 1 2.3 5.6M4 12H2m2 0V8" />
                  <path d="M12 8v4l3 2" />
                </svg>
              }
            />
            <QuickActionTile
              href="/patient/cancel"
              label="Cancel Visit"
              tone="danger"
              icon={
                <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              }
            />
            <QuickActionTile
              href="/patient/records"
              label="My Records"
              icon={
                <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <path d="M6 3h9l3 3v15H6zM15 3v4h4M9 12h6M9 16h6" />
                </svg>
              }
            />
          </div>
        </section>

        <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
          <section aria-labelledby="upcoming-heading">
            <div className="flex items-center justify-between gap-3">
              <h2 id="upcoming-heading" className="text-lg font-black text-slate-900">
                Upcoming Appointments
              </h2>
              <Link href="/patient/records" className="text-sm font-bold text-[#087b78] hover:underline">
                View All
              </Link>
            </div>

            {loadingAppointments ? (
              <p role="status" className="mt-4 text-sm text-slate-700">Loading appointments...</p>
            ) : appointmentError ? (
              <div role="alert" className="mt-4 rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
                <p>{appointmentError}</p>
                <button
                  type="button"
                  onClick={() => setReloadToken((token) => token + 1)}
                  className="mt-3 inline-flex h-10 items-center justify-center rounded-full border border-red-300 px-4 font-bold"
                >
                  Try again
                </button>
              </div>
            ) : upcoming.length === 0 ? (
              <div className="mt-4 rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center">
                <p className="text-lg font-semibold text-slate-900">No upcoming appointments.</p>
                <BookAppointmentButton />
              </div>
            ) : (
              <ul className="mt-4 grid gap-4">
                {upcoming.map((appointment) => (
                  <AppointmentCard key={appointment.appointment_id} appointment={appointment} now={now} />
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="policy-limits-heading">
            <h2 id="policy-limits-heading" className="text-lg font-black text-slate-900">
              Policy Limits
            </h2>
            <PolicyLimitsPanel limits={policyLimits} loading={loadingLimits} error={limitsError} />
          </section>
        </div>
      </div>
    </PatientShell>
  );
}
