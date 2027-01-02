"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import {
  confirmOverride,
  previewOverride,
  QUICK_REASONS,
  type MasterViewDoctor,
  type OverridePreview,
} from "@/lib/master-view";

const MAX_REASON = 500;

type PreviewState =
  | { view: "idle" }
  | { view: "loading" }
  | { view: "error"; message: string }
  | { view: "ready"; preview: OverridePreview };

/**
 * F-10 Emergency Queue Override (design: docs/frontend/staff-emergency-override-prototype.png).
 * The design's WhatsApp checkbox is left out: there is no WhatsApp channel.
 */
export function OverrideDialog({
  doctor,
  onClose,
  onApplied,
  onRefused,
  returnFocus,
}: {
  doctor: MasterViewDoctor;
  onClose: () => void;
  onApplied: (doctor: MasterViewDoctor, queueNumber: string) => void;
  onRefused: (message: string) => void;
  returnFocus: () => HTMLElement | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const patientId = useId();
  const reasonId = useId();
  const returnFocusRef = useRef(returnFocus);
  returnFocusRef.current = returnFocus;
  const [ticketId, setTicketId] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<PreviewState>({ view: "idle" });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const request = useRef(0);

  // The doctor's waiting patients who are not already emergencies.
  const candidates = doctor.waiting.filter((ticket) => !ticket.is_emergency_override);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => {
      element.close();
      returnFocusRef.current()?.focus();
    };
  }, []);

  async function choose(id: string) {
    setTicketId(id);
    setNotice("");
    setError("");
    if (!id) {
      setPreview({ view: "idle" });
      return;
    }
    const mine = ++request.current;
    setPreview({ view: "loading" });
    try {
      const result = await previewOverride(id);
      if (mine === request.current) setPreview({ view: "ready", preview: result });
    } catch (failure) {
      if (mine !== request.current) return;
      if (failure instanceof ApiError && failure.status === 401) {
        window.location.assign("/login");
        return;
      }
      setPreview({
        view: "error",
        message: failure instanceof ApiError ? failure.message : "Unable to load the queue impact.",
      });
    }
  }

  async function confirm() {
    if (preview.view !== "ready" || busy) return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const result = await confirmOverride(preview.preview, reason);
      if (result.kind === "applied") {
        onApplied(result.doctor, preview.preview.ticket.queue_number);
      } else if (result.kind === "stale") {
        setPreview({ view: "ready", preview: result.preview });
        setNotice("The queue changed. Check the new impact and confirm again.");
      } else {
        onRefused(result.message);
      }
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        window.location.assign("/login");
        return;
      }
      setError(failure instanceof ApiError ? failure.message : "Unable to apply the override.");
    } finally {
      setBusy(false);
    }
  }

  const canConfirm = !busy && ticketId !== "" && reason.trim().length > 0 && preview.view === "ready";

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      data-cy="override-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClose={() => {
        // The browser can close a dialog despite onCancel, for example on a second Escape.
        const element = dialog.current;
        if (!element || element.open) return;
        if (busy) element.showModal();
        else onClose();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg flex-col overflow-hidden rounded-2xl bg-white p-0 open:flex text-slate-900 shadow-[0_18px_50px_rgba(24,33,31,0.25)] backdrop:bg-slate-900/50"
    >
      <header className="flex shrink-0 items-center justify-between gap-3 bg-gradient-to-r from-red-700 to-red-600 px-5 py-4 text-white">
        <h2 id={titleId} className="flex items-center gap-2 text-lg font-black">
          <span aria-hidden="true">⚠</span> Emergency Queue Override
        </h2>
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          aria-label="Close"
          className="rounded-full p-1 text-xl leading-none text-white/90 hover:bg-white/15 disabled:opacity-60"
        >
          ×
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto bg-slate-50 px-5 py-5">
        <p className="text-sm text-slate-600">
          This action will immediately move the selected patient to the front of the queue. Use only for
          verified clinical emergencies.
        </p>

        <div>
          <label htmlFor={patientId} className="text-sm font-semibold text-slate-800">
            Select Patient <span className="text-red-600" aria-hidden="true">*</span>
          </label>
          <select
            id={patientId}
            required
            value={ticketId}
            disabled={busy}
            onChange={(event) => void choose(event.target.value)}
            className="mt-2 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base"
          >
            <option value="">Choose patient from queue…</option>
            {candidates.map((ticket) => (
              <option key={ticket.ticket_id} value={ticket.ticket_id}>
                {ticket.queue_number} · {ticket.patient_name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor={reasonId} className="text-sm font-semibold text-slate-800">
            Reason for Override <span className="text-red-600" aria-hidden="true">*</span>
          </label>
          <textarea
            id={reasonId}
            required
            rows={3}
            maxLength={MAX_REASON}
            value={reason}
            disabled={busy}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Enter clinical justification…"
            className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base"
          />
          <p className="mt-3 text-sm font-semibold text-slate-800">Quick Reason Select</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {QUICK_REASONS.map((label) => (
              <button
                key={label}
                type="button"
                disabled={busy}
                aria-pressed={reason === label}
                onClick={() => setReason(label)}
                className={`rounded-full border px-3 py-1.5 text-sm transition ${
                  reason === label
                    ? "border-red-600 bg-red-50 text-red-700"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {preview.view !== "idle" ? (
          <section
            aria-labelledby={`${titleId}-impact`}
            aria-live="polite"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3"
            data-cy="override-impact"
          >
            <h3 id={`${titleId}-impact`} className="flex items-center gap-2 text-base font-black text-red-700">
              <span aria-hidden="true">❗</span> Queue Impact Preview
            </h3>
            {preview.view === "loading" ? (
              <p className="mt-2 text-sm text-slate-600">Checking the queue…</p>
            ) : preview.view === "error" ? (
              <p role="alert" className="mt-2 text-sm text-red-700">{preview.message}</p>
            ) : preview.preview.displaced.length === 0 ? (
              <p className="mt-2 text-sm text-slate-700">Nobody is displaced.</p>
            ) : (
              <ul className="mt-2 space-y-1 text-sm text-slate-800">
                {preview.preview.displaced.map((entry) => (
                  <li key={entry.ticket_id}>
                    <span aria-hidden="true">⚠️ </span>
                    <span className="font-semibold">{entry.queue_number}</span> pushed to slot{" "}
                    <span className="font-semibold">{entry.pushed_to_slot}</span>{" "}
                    <span className="text-red-700">(+{entry.delay_minutes} min)</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}

      </div>

      {/* Outside the scrolling area, so a message is never hidden below the fold. */}
      {notice ? (
        <p role="status" className="shrink-0 border-t border-amber-200 bg-amber-50 px-5 py-2 text-sm text-amber-800">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="shrink-0 border-t border-red-200 bg-red-50 px-5 py-2 text-sm text-red-700">
          {error}
        </p>
      ) : null}

      <footer className="flex shrink-0 items-center justify-end gap-3 border-t border-slate-200 bg-white px-5 py-4">
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="rounded-full px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void confirm()}
          disabled={!canConfirm}
          className="rounded-full bg-red-700 px-5 py-2 text-sm font-bold text-white transition hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? "Applying…" : "Confirm Emergency Override"}
        </button>
      </footer>
    </dialog>
  );
}
