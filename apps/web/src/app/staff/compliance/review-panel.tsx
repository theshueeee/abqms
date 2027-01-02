"use client";

import { useEffect, useRef, useState } from "react";
import { formatClinicTime } from "@/lib/datetime";
import { MODERATION_EVENTS, type AiAction, type MediationAction, type Timeline, type TimelineEvent } from "@/lib/mediation";
import { Avatar, ConcernChip, StatusChip, formatShortDate, signalSummary } from "./review-table";

function eventDate(value: string): string {
  return formatShortDate(value).toUpperCase();
}

function visitTime(value: string): string {
  return `${formatShortDate(value)}, ${formatClinicTime(value)}`;
}

// "Cancelled 15 mins prior", "Cancelled 1 hour prior", "Cancelled 5 mins after the start".
export function leadText(minutes: number): string {
  const after = minutes < 0;
  const value = Math.abs(minutes);
  let amount: string;
  if (value < 60) amount = `${value} ${value === 1 ? "min" : "mins"}`;
  else if (value < 24 * 60) {
    const hours = Math.round(value / 60);
    amount = `${hours} ${hours === 1 ? "hour" : "hours"}`;
  } else {
    const days = Math.round(value / (24 * 60));
    amount = `${days} ${days === 1 ? "day" : "days"}`;
  }
  return after ? `Cancelled ${amount} after the start` : `Cancelled ${amount} prior`;
}

function EventDetails({ event }: { event: TimelineEvent }) {
  const { details } = event;
  if (event.type === "flagged") {
    return details.reason ? (
      <span className="mt-1 inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
        ⚠ {details.reason}
      </span>
    ) : null;
  }
  if (event.type === "late_cancellation" || event.type === "cancellation") {
    const lead = details.minutes_before == null ? "" : ` (${leadText(details.minutes_before)})`;
    return (
      <p className="mt-1 text-sm text-slate-600">
        {details.reason_text ? <>Reason: &ldquo;{details.reason_text}&rdquo;</> : <em>Reason: None provided</em>}
        {lead}
      </p>
    );
  }
  if (event.type === "no_show") {
    return (
      <p className="mt-1 text-sm text-slate-600">
        {details.scheduled_datetime ? `Booked for ${visitTime(details.scheduled_datetime)}` : null}
        {details.reason_text !== undefined ? " · Cancelled after the visit was missed" : null}
      </p>
    );
  }
  if (event.type === "reschedule" && details.old_scheduled_datetime && details.new_scheduled_datetime) {
    return (
      <p className="mt-1 text-sm text-slate-600">
        Moved from {visitTime(details.old_scheduled_datetime)} to {visitTime(details.new_scheduled_datetime)}
      </p>
    );
  }
  return null;
}

type ActionConfig = { action: MediationAction; label: string; confirm?: string };

function actionFor(timeline: Timeline): ActionConfig | null {
  if (timeline.review_status === "suspended") return { action: "reinstate", label: "Unsuspend Account" };
  if (!timeline.suggested) return null;
  return {
    action: "suspend",
    label: "Suspend Account",
    confirm: `Suspend ${timeline.patient.full_name}? They will not be able to sign in or book until unsuspended.`,
  };
}

const AI_ACTIONS: Record<AiAction, string> = {
  dismiss: "No action needed",
  suspend: "Suspend Account",
  reinstate: "Unsuspend Account",
  keep_suspended: "Keep suspended",
};

type AiCardProps = { timeline: Timeline; enabled: boolean; summarising: boolean; error: string; saving: boolean; onSummarise: () => void };

// FR-AIR-05/08/12: text only. The suggested action presses nothing.
function AiCard({ timeline, enabled, summarising, error, saving, onSummarise }: AiCardProps) {
  const summary = timeline.ai_summary;
  if (!summary && !enabled) return null;
  return (
    <section aria-label="AI summary" aria-live="polite" className="mt-4 rounded-xl border border-slate-200 p-4">
      {summary ? (
        <div>
          <h3 className="text-base font-black text-slate-900">AI summary</h3>
          <p className="mt-2 break-words text-sm text-slate-700">{summary.summary}</p>
          <p className="mt-2 text-sm text-slate-900">
            Suggested action: <strong>{AI_ACTIONS[summary.suggested_action]}</strong>
          </p>
          <p className="mt-2 text-xs text-slate-500">AI-generated. Check the timeline before deciding.</p>
        </div>
      ) : timeline.ai_consent === false ? (
        <p className="text-sm text-slate-600">Patient has not agreed to AI summaries</p>
      ) : (
        <>
          {error ? (
            <p role="alert" className="mb-3 text-sm text-red-700">
              {error}
            </p>
          ) : null}
          <button
            type="button"
            disabled={summarising || saving}
            onClick={onSummarise}
            className="h-10 w-full rounded-full border border-[#0b5b57] text-sm font-semibold text-[#0b5b57] hover:bg-teal-50 disabled:opacity-60"
          >
            {summarising ? "Summarising..." : error ? "Try again" : "Summarise with AI"}
          </button>
        </>
      )}
    </section>
  );
}

type PanelProps = {
  timeline: Timeline | null;
  loading: boolean;
  error: string;
  saving: boolean;
  message: string;
  actionError: string;
  onRetry: () => void;
  onClose: () => void;
  onAction: (action: MediationAction) => Promise<void>;
  aiEnabled: boolean;
  summarising: boolean;
  summaryError: string;
  onSummarise: () => void;
};

export function ReviewPanel({
  timeline,
  loading,
  error,
  saving,
  message,
  actionError,
  onRetry,
  onClose,
  onAction,
  aiEnabled,
  summarising,
  summaryError,
  onSummarise,
}: PanelProps) {
  const [confirming, setConfirming] = useState<ActionConfig | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const patientId = timeline?.patient.patient_id;

  useEffect(() => {
    setConfirming(null);
  }, [patientId]);

  useEffect(() => {
    if (timeline) headingRef.current?.focus();
  }, [patientId, timeline?.events]);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !saving) {
        if (confirming) setConfirming(null);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirming, onClose, saving]);

  function run(config: ActionConfig) {
    setConfirming(null);
    void onAction(config.action);
  }

  const action = timeline ? actionFor(timeline) : null;
  const label = timeline ? `Mediation review for ${timeline.patient.full_name}` : "Mediation review";

  return (
    <div
      role="dialog"
      aria-label={label}
      className="fixed inset-0 z-40 flex flex-col bg-white shadow-2xl md:inset-y-0 md:left-auto md:right-0 md:w-[420px] md:border-l md:border-slate-200"
    >
      <header className="flex items-center gap-2 border-b border-slate-200 px-5 py-4">
        <button
          type="button"
          onClick={onClose}
          className="-ml-2 rounded-full px-2 py-1 text-sm font-semibold text-[#087b78] md:hidden"
        >
          ← Back
        </button>
        <h2 className="flex-1 text-lg font-black text-slate-900">Mediation Review</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close review"
          className="hidden h-9 w-9 items-center justify-center rounded-full text-xl text-slate-600 hover:bg-slate-100 md:flex"
        >
          ×
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-5 py-5">
        {error ? (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            <p>{error}</p>
            <button type="button" onClick={onRetry} className="mt-3 inline-flex h-9 items-center rounded-full border border-red-300 px-4 font-bold">
              Try again
            </button>
          </div>
        ) : loading || !timeline ? (
          <div role="status" aria-label="Loading timeline" className="space-y-4">
            <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
            <div className="h-4 w-40 animate-pulse rounded bg-slate-200" />
            <div className="h-16 animate-pulse rounded bg-slate-100" />
            <div className="h-16 animate-pulse rounded bg-slate-100" />
          </div>
        ) : (
          <>
            <section className="flex items-start gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <Avatar name={timeline.patient.full_name} large />
              <div className="min-w-0">
                <h3 ref={headingRef} tabIndex={-1} className="break-words text-lg font-black text-slate-900 outline-none">
                  {timeline.patient.full_name}
                </h3>
                <p className="break-words text-sm text-slate-600">
                  {timeline.patient.ic_number ?? "—"} • {timeline.patient.phone_number}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <StatusChip status={timeline.review_status} />
                  <ConcernChip level={timeline.concern} />
                </div>
                <p className="mt-2 text-sm text-slate-600">{signalSummary(timeline.signals)}</p>
              </div>
            </section>

            {action ? (
              <AiCard
                timeline={timeline}
                enabled={aiEnabled}
                summarising={summarising}
                error={summaryError}
                saving={saving}
                onSummarise={onSummarise}
              />
            ) : null}

            <h3 className="mt-6 text-base font-black text-slate-900">Incident Timeline</h3>
            {timeline.events.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">No incidents recorded.</p>
            ) : (
              <ol className="mt-3 space-y-5 border-l-2 border-slate-200 pl-5">
                {timeline.events.map((event, index) => {
                  const moderation = MODERATION_EVENTS.has(event.type);
                  return (
                    <li key={`${event.type}-${event.at}-${index}`} className="relative">
                      <span
                        aria-hidden="true"
                        className={`absolute -left-[27px] top-1 h-3 w-3 rounded-full border-2 border-white ${moderation ? "bg-red-600" : "bg-slate-300"}`}
                      />
                      <p className="text-xs font-semibold text-slate-500">
                        <time dateTime={event.at}>{eventDate(event.at)}</time> • {event.source}
                      </p>
                      <p className="text-sm font-semibold text-slate-900">{event.title}</p>
                      <EventDetails event={event} />
                    </li>
                  );
                })}
              </ol>
            )}

          </>
        )}
      </div>

      {timeline && !loading && !error ? (
        <footer className="space-y-2 border-t border-slate-200 px-5 py-4">
          {message ? (
            <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
              {message}
            </p>
          ) : null}
          {actionError ? (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {actionError}
            </p>
          ) : null}
          {action ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => (action.confirm ? setConfirming(action) : run(action))}
              className={`h-11 w-full rounded-full text-sm font-bold text-white disabled:opacity-60 ${
                action.action === "suspend" ? "bg-red-600 hover:bg-red-700" : "bg-[#0b5b57] hover:bg-[#08504c]"
              }`}
            >
              {saving ? "Saving..." : action.label}
            </button>
          ) : (
            <p className="text-center text-sm text-slate-500">No action needed. Showing history only.</p>
          )}
        </footer>
      ) : null}

      {confirming ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <h3 id="confirm-title" className="text-base font-black text-slate-900">
              {confirming.label}
            </h3>
            <p className="mt-2 text-sm text-slate-600">{confirming.confirm}</p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setConfirming(null)} className="h-10 rounded-full px-4 text-sm font-semibold text-slate-700 hover:bg-slate-100">
                Cancel
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => run(confirming)}
                className="h-10 rounded-full bg-red-600 px-4 text-sm font-bold text-white"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
