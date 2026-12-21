"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ApiError, apiRequest } from "@/lib/api";
import { formatClinicTime } from "@/lib/datetime";
import { PatientShell } from "../../patient-shell";

type VisitRecord = {
  appointment_id: string;
  scheduled_datetime: string;
  status: string;
  booking_channel: "online" | "walk_in";
  appointment_type: { appointment_type: string };
  doctor: { full_name: string };
  cancellation_reason: { reason_text: string } | null;
  queue_ticket: { queue_number: string; queue_status: string } | null;
  /** F-16: the visit this one follows up, and the follow-ups booked from this one. */
  parent: { appointment_id: string; scheduled_datetime: string } | null;
  follow_ups: { appointment_id: string; scheduled_datetime: string; status: string }[];
  reschedule_logs: {
    old_scheduled_datetime: string;
    new_scheduled_datetime: string;
    reason: string;
    rescheduled_at: string;
  }[];
};

const STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  confirmed: "Confirmed",
  checked_in: "Checked in",
  completed: "Completed",
  cancelled: "Cancelled",
  no_show: "Missed",
};

const QUEUE_LABELS: Record<string, string> = {
  waiting: "Waiting",
  called: "Called",
  in_progress: "In progress",
  completed: "Completed",
  no_show: "Missed",
};

const UPCOMING_STATUSES = ["pending", "confirmed", "checked_in"];

function clinicDay(value: string | Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur" }).format(new Date(value));
}

function formatVisitTime(value: string): string {
  const date = new Intl.DateTimeFormat("en-MY", {
    timeZone: "Asia/Kuala_Lumpur", weekday: "short", day: "numeric", month: "long", year: "numeric",
  }).format(new Date(value));
  return `${date}, ${formatClinicTime(value)}`;
}

/** Today's unfinished visits stay upcoming after their start time has passed. */
function isUpcoming(record: VisitRecord): boolean {
  return UPCOMING_STATUSES.includes(record.status) && clinicDay(record.scheduled_datetime) >= clinicDay(new Date());
}

function visitDay(value: string): string {
  return new Intl.DateTimeFormat("en-MY", {
    timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "long", year: "numeric",
  }).format(new Date(value));
}

function RecordCard({ record }: { record: VisitRecord }) {
  // A cancelled follow-up is no longer "booked", so only live ones are named on the original visit.
  const followUps = record.follow_ups.filter((entry) => entry.status !== "cancelled");
  return (
    <li className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_10px_30px_rgba(24,33,31,0.05)]">
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 break-words text-base font-black text-slate-900">
          {record.appointment_type.appointment_type}
        </h3>
        <span className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-bold text-slate-600">
          {STATUS_LABELS[record.status] ?? record.status}
        </span>
      </div>
      <p className="mt-2 text-sm font-semibold text-slate-600">
        <time dateTime={record.scheduled_datetime}>{formatVisitTime(record.scheduled_datetime)}</time>
      </p>
      <p className="mt-1 break-words text-sm text-slate-500">{record.doctor.full_name}</p>
      <p className="mt-1 text-sm text-slate-500">
        {record.booking_channel === "walk_in" ? "Walk-in" : "Booked online"}
      </p>
      {record.queue_ticket && (
        <p className="mt-1 text-sm text-slate-500">
          Queue number {record.queue_ticket.queue_number} ·{" "}
          {QUEUE_LABELS[record.queue_ticket.queue_status] ?? record.queue_ticket.queue_status}
        </p>
      )}
      {record.parent && (
        <p data-cy="follow-up-of" className="mt-1 text-sm font-semibold text-teal-800">
          Follow-up to your {visitDay(record.parent.scheduled_datetime)} visit
        </p>
      )}
      {followUps.map((entry) => (
        <p key={entry.appointment_id} data-cy="follow-up-booked" className="mt-1 text-sm font-semibold text-teal-800">
          Follow-up booked for {formatVisitTime(entry.scheduled_datetime)}
        </p>
      ))}
      {record.cancellation_reason && (
        <p className="mt-1 break-words text-sm text-slate-500">
          Cancellation reason: {record.cancellation_reason.reason_text}
        </p>
      )}
      {record.reschedule_logs.length > 0 && (
        <div className="mt-3 border-t border-slate-100 pt-3">
          <h4 className="text-xs font-black uppercase tracking-wide text-slate-500">Reschedule history</h4>
          <ul className="mt-2 space-y-2 text-sm text-slate-600">
            {record.reschedule_logs.map((log) => (
              <li key={log.rescheduled_at} className="break-words">
                Moved from {formatVisitTime(log.old_scheduled_datetime)} to{" "}
                {formatVisitTime(log.new_scheduled_datetime)}
                <span className="block text-slate-500">Reason: {log.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

function RecordSection({ id, title, empty, records }: {
  id: string;
  title: string;
  empty: string;
  records: VisitRecord[];
}) {
  return (
    <section className="mt-8" aria-labelledby={id}>
      <h2 id={id} className="text-lg font-black text-slate-900">{title}</h2>
      {records.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">{empty}</p>
      ) : (
        <ul className="mt-4 grid gap-4">
          {records.map((record) => <RecordCard key={record.appointment_id} record={record} />)}
        </ul>
      )}
    </section>
  );
}

export default function PatientRecordsPage() {
  const [records, setRecords] = useState<VisitRecord[] | null>(null);
  const [error, setError] = useState("");
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setRecords(null);
    setError("");
    apiRequest<{ records: VisitRecord[] }>("/patients/me/records", { method: "GET" })
      .then((body) => {
        if (!cancelled) setRecords(body.records);
      })
      .catch((requestError) => {
        if (cancelled) return;
        if (requestError instanceof ApiError && requestError.status === 401) {
          window.location.assign("/login");
          return;
        }
        setError(requestError instanceof ApiError ? requestError.message : "Unable to load your records.");
      });
    return () => { cancelled = true; };
  }, [reloadToken]);

  return (
    <PatientShell active="records">
      <div className="mx-auto max-w-3xl px-5 py-8 sm:px-8 lg:py-10">
        <h1 className="text-3xl font-black tracking-tight text-slate-900 sm:text-4xl">My Records</h1>

        {error ? (
          <div role="alert" className="mt-6 rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
            <p>{error}</p>
            <button
              type="button"
              onClick={() => setReloadToken((token) => token + 1)}
              className="mt-3 inline-flex h-10 items-center justify-center rounded-full border border-red-300 px-4 font-bold"
            >
              Try again
            </button>
          </div>
        ) : records === null ? (
          <p role="status" className="mt-6 text-sm text-slate-500">Loading your records...</p>
        ) : records.length === 0 ? (
          <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center">
            <p className="text-sm text-slate-500">You have no records yet.</p>
            <Link href="/patient/book" className="mt-4 inline-flex h-10 items-center justify-center rounded-full bg-[#087b78] px-5 text-sm font-black text-white hover:bg-[#066764]">
              Book an appointment
            </Link>
          </div>
        ) : (
          <>
            <RecordSection
              id="upcoming-visits"
              title="Upcoming visits"
              empty="No upcoming visits."
              records={records.filter(isUpcoming)}
            />
            <RecordSection
              id="past-visits"
              title="Past and cancelled visits"
              empty="No past visits."
              records={records.filter((record) => !isUpcoming(record))}
            />
          </>
        )}
      </div>
    </PatientShell>
  );
}
