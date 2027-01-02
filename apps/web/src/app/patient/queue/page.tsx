"use client";

import Link from "next/link";
import { patientsAhead, QUEUE_STATUS_LABELS, useLiveQueue, type LiveQueue } from "@/lib/use-live-queue";
import { PatientShell } from "../../patient-shell";

const actionClass =
  "mt-5 inline-flex h-12 items-center justify-center rounded-full bg-white px-6 text-sm font-black text-[#015b59] hover:bg-teal-50";

function TicketCard({ ticket, patientName }: { ticket: LiveQueue["ticket"]; patientName: string | null }) {
  return (
    <section aria-labelledby="your-ticket" className="mx-auto mt-6 max-w-sm rounded-2xl border border-white/20 bg-white/10 p-5 shadow-lg">
      <h2 id="your-ticket" className="text-sm font-semibold text-teal-50">Your Ticket</h2>
      <p className="mt-2 text-4xl font-black">{ticket.queue_number}</p>
      {patientName && <p className="mt-1 break-words text-base font-semibold">{patientName}</p>}
      {ticket.status === "waiting" ? (
        ticket.distance_to_turn === 0 ? (
          <p className="mt-4 inline-block rounded-full border border-amber-400 bg-amber-400/20 px-4 py-1.5 text-sm font-semibold text-amber-300">
            You&apos;re next
          </p>
        ) : (
          <div className="mt-4 flex flex-wrap justify-center gap-3 text-sm font-semibold">
            <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-4 py-1.5">
              <svg viewBox="0 0 24 24" className="h-4 w-4 text-teal-200" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <circle cx="9" cy="8" r="3" />
                <path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5.5a3 3 0 0 1 0 5.8M17 14a5 5 0 0 1 4 4.9V20" />
              </svg>
              {patientsAhead(ticket.distance_to_turn)}
            </span>
            <span className="inline-flex items-center gap-2 rounded-full border border-amber-400 bg-amber-400/20 px-4 py-1.5 text-amber-300">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" />
              </svg>
              ~{ticket.estimated_wait_minutes} min wait
            </span>
          </div>
        )
      ) : (
        <p className="mt-4 rounded-xl bg-white px-4 py-2 text-sm font-black text-[#015b59]">
          {ticket.status === "called" ? "It's your turn. Please go in now." : "Your visit is in progress."}
        </p>
      )}
      {ticket.room && <p className="mt-4 break-words text-sm font-semibold text-teal-50">Room: {ticket.room}</p>}
    </section>
  );
}

function UpNext({ entries }: { entries: LiveQueue["up_next"] }) {
  return (
    <section aria-labelledby="up-next" className="mt-10">
      <h2 id="up-next" className="text-base font-bold">Up Next</h2>
      <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {entries.map((entry) => {
          const inProgress = entry.status === "in_progress" && !entry.is_you;
          const tone = entry.is_you
            ? "border-2 border-teal-200 bg-white/5 text-white"
            : inProgress
              ? "border-l-4 border-emerald-500 bg-white text-slate-700"
              : "bg-slate-300 text-slate-800";
          return (
            <li key={entry.queue_number} className={`relative rounded-lg px-4 py-3 ${tone}`}>
              {entry.is_you && (
                <span className="absolute right-0 top-0 rounded-bl-lg rounded-tr-md bg-teal-200 px-2 py-0.5 text-[10px] font-black text-[#015b59]">
                  YOU
                </span>
              )}
              <p className="text-xs font-bold">{QUEUE_STATUS_LABELS[entry.status]}</p>
              <p className={`mt-1 text-lg font-black ${inProgress ? "text-emerald-600" : ""}`}>{entry.queue_number}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default function PatientQueuePage() {
  const { state, retry } = useLiveQueue();
  const outOfDate = (state.view === "ticket" || state.view === "empty") && state.outOfDate;
  const announcement =
    state.view === "ticket"
      ? `Your ticket ${state.queue.ticket.queue_number}: ${QUEUE_STATUS_LABELS[state.queue.ticket.status]}`
      : state.view === "empty" ? "You have no active queue ticket." : "";

  return (
    <PatientShell active="queue">
      <div className="flex min-h-[calc(100dvh-65px)] p-3 sm:p-5 lg:min-h-[100dvh]">
        <div className="flex min-w-0 flex-1 flex-col rounded-2xl border-t-4 border-amber-400 bg-[#015b59] p-5 text-white sm:p-8">
          <header className="border-b border-white/10 pb-4">
            <h1 className="text-2xl font-black tracking-tight sm:text-3xl">Live Queue Ticket Tracker</h1>
            <p className="mt-1 flex items-center gap-2 text-base font-semibold text-teal-50">
              <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${outOfDate ? "bg-amber-400" : "bg-emerald-400"}`} />
              Dental Clinic UM
            </p>
          </header>

          <p aria-live="polite" className="sr-only">{announcement}</p>
          {outOfDate && (
            <p role="status" className="mt-4 rounded-lg bg-amber-100 px-4 py-2 text-sm font-semibold text-amber-900">
              This may be out of date. We&apos;re trying to reconnect.
            </p>
          )}

          {state.view === "loading" && <p role="status" className="my-auto py-16 text-center text-sm">Loading your queue...</p>}
          {state.view === "error" && (
            <div role="alert" className="my-auto py-16 text-center">
              <p className="text-sm font-semibold">{state.message}</p>
              <button type="button" onClick={retry} className={actionClass}>Try again</button>
            </div>
          )}
          {state.view === "empty" && (
            <div className="flex flex-1 flex-col text-center">
              <div className="my-auto py-16">
                <p className="text-2xl font-black">No active queue ticket</p>
                <p className="mt-2 text-lg text-teal-50">Your place in the queue appears here once you are checked in today.</p>
              </div>
              <Link href="/patient/dashboard" className="-mx-2 -mb-2 flex min-h-12 items-center justify-center rounded-xl bg-white px-6 text-base font-black text-[#015b59] hover:bg-teal-50 sm:-mx-4 sm:-mb-4">
                Back to home
              </Link>
            </div>
          )}
          {state.view === "ticket" && (
            <>
              <div className="my-auto pt-10 text-center">
                <section aria-labelledby="now-serving">
                  <h2 id="now-serving" className="text-xs font-bold uppercase tracking-wide text-teal-200">Now serving</h2>
                  {state.queue.now_serving
                    ? <p className="mt-2 text-5xl font-black">{state.queue.now_serving}</p>
                    : <p className="mt-3 text-lg font-bold">No one is being served right now</p>}
                </section>
                <TicketCard ticket={state.queue.ticket} patientName={state.patientName} />
              </div>
              <UpNext entries={state.queue.up_next} />
            </>
          )}
        </div>
      </div>
    </PatientShell>
  );
}
