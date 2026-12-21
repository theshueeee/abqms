"use client";

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "@/lib/api";
import type { ClinicResourceItem } from "@/lib/clinic-resources";
import { addTimeOff, clinicDateTime, describeTimeOff, nextDay, removeTimeOff } from "@/lib/time-off";
import type { TimeOff } from "@/lib/time-off";
import {
  dangerButtonClass,
  primaryButtonClass,
  secondaryButtonClass,
  SettingsDialog,
} from "./settings/settings-dialog";

export const emptyTimeOffForm = {
  doctorId: "",
  startDate: "",
  endDate: "",
  allDay: true,
  startTime: "",
  endTime: "",
  reason: "",
  notes: "",
};

export type TimeOffForm = typeof emptyTimeOffForm;

/** Add time off (optionally pre-filled, as the schedule does from a cell) or confirm removing one. */
export type TimeOffDialogMode = { kind: "add"; initial?: Partial<TimeOffForm> } | { kind: "remove"; block: TimeOff };

const inputClass =
  "h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-base outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15";
const labelClass = "mb-1.5 block text-sm font-semibold text-slate-700";

function isStatus(error: unknown, status: number): boolean {
  return error instanceof ApiError && error.status === status;
}

/** The time range the form describes, or the reason it can't be sent. */
function range(form: TimeOffForm): { start: string; end: string } | string {
  if (!form.doctorId) return "Choose a doctor.";
  if (!form.startDate || !form.endDate) return "Enter a start date and an end date.";
  if (!form.allDay && (!form.startTime || !form.endTime)) return "Enter a start time and an end time.";
  // For all day the end date is included, so the time off ends at the following midnight.
  const start = clinicDateTime(form.startDate, form.allDay ? "00:00" : form.startTime);
  const end = form.allDay
    ? clinicDateTime(nextDay(form.endDate), "00:00")
    : clinicDateTime(form.endDate, form.endTime);
  if (Date.parse(end) <= Date.parse(start)) return "The end must be after the start.";
  if (Date.parse(end) <= Date.now()) return "This time off has already ended.";
  if (!form.reason.trim()) return "Enter a reason.";
  return { start, end };
}

/**
 * The F-11 time-off dialog, shared by Settings › Doctor time off and the schedule (F-18).
 * `onDone` should reload what the page shows and then unmount the dialog.
 */
export function TimeOffDialog({
  mode,
  doctors,
  onClose,
  onDone,
  onDoctorsStale,
  returnFocus,
}: {
  mode: TimeOffDialogMode;
  doctors: ClinicResourceItem[];
  onClose: () => void;
  onDone: (message: string, itemRemoved: boolean) => Promise<void>;
  /** The chosen doctor was deleted after the page loaded. */
  onDoctorsStale: () => Promise<void>;
  returnFocus: () => HTMLElement | null;
}) {
  const [form, setForm] = useState<TimeOffForm>(() => ({
    ...emptyTimeOffForm,
    ...(mode.kind === "add" ? mode.initial : {}),
  }));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // A ref, because a second click can arrive before the buttons are re-rendered as disabled.
  const saving = useRef(false);

  const doctorName = (id: string) => doctors.find((doctor) => doctor.id === id)?.name ?? "Deleted doctor";

  function update<K extends keyof TimeOffForm>(field: K, value: TimeOffForm[K]) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function handleFailure(failure: unknown) {
    if (isStatus(failure, 401)) {
      window.location.assign("/login");
      return;
    }
    if (mode.kind === "remove" && isStatus(failure, 404)) {
      await onDone("That time off was already removed.", true);
      return;
    }
    const message = failure instanceof ApiError ? failure.message : "Unable to save the time off.";
    // Nothing is cancelled automatically, so say what the admin has to do first.
    setError(isStatus(failure, 409) && message.includes("appointment")
      ? `${message}. Reschedule or cancel that appointment first.`
      : message);
    if (isStatus(failure, 404)) await onDoctorsStale();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    const chosen = mode.kind === "add" ? range(form) : null;
    if (typeof chosen === "string") {
      setError(chosen);
      return;
    }
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      if (mode.kind === "remove") {
        await removeTimeOff(mode.block.block_id);
        await onDone(`Time off removed for ${doctorName(mode.block.doctor_id)}`, true);
      } else {
        await addTimeOff({
          doctor_id: form.doctorId,
          start_datetime: chosen!.start,
          end_datetime: chosen!.end,
          block_reason: form.reason.trim(),
          notes: form.notes.trim() || undefined,
        });
        await onDone(`Time off added for ${doctorName(form.doctorId)}`, false);
      }
    } catch (failure) {
      await handleFailure(failure);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <SettingsDialog
      title={mode.kind === "add" ? "Add time off" : "Remove time off"}
      busy={busy}
      onClose={onClose}
      returnFocus={returnFocus}
    >
      <form onSubmit={submit} noValidate>
        {mode.kind === "remove" ? (
          <p className="text-sm text-slate-700 [overflow-wrap:anywhere]">
            Remove the time off for {doctorName(mode.block.doctor_id)} ({describeTimeOff(mode.block)})? These
            times become bookable again.
          </p>
        ) : (
          <fieldset disabled={busy} className="min-w-0 space-y-3 border-0 p-0">
            <legend className="sr-only">Time off details</legend>
            <div>
              <label htmlFor="time-off-doctor" className={labelClass}>Doctor</label>
              <select id="time-off-doctor" value={form.doctorId} onChange={(event) => update("doctorId", event.target.value)} className={inputClass}>
                <option value="">Select doctor</option>
                {doctors.map((doctor) => <option key={doctor.id} value={doctor.id}>{doctor.name}</option>)}
              </select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="time-off-start-date" className={labelClass}>Start date</label>
                <input id="time-off-start-date" type="date" value={form.startDate} onChange={(event) => update("startDate", event.target.value)} className={inputClass} />
              </div>
              <div>
                <label htmlFor="time-off-end-date" className={labelClass}>End date</label>
                <input id="time-off-end-date" type="date" value={form.endDate} onChange={(event) => update("endDate", event.target.value)} className={inputClass} />
              </div>
            </div>
            <label htmlFor="time-off-all-day" className="flex min-h-10 items-center gap-2 text-sm font-semibold text-slate-700">
              <input id="time-off-all-day" type="checkbox" checked={form.allDay} onChange={(event) => update("allDay", event.target.checked)} className="h-4 w-4 accent-teal-700" />
              All day
            </label>
            {form.allDay ? null : (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="time-off-start-time" className={labelClass}>Start time</label>
                  <input id="time-off-start-time" type="time" value={form.startTime} onChange={(event) => update("startTime", event.target.value)} className={inputClass} />
                </div>
                <div>
                  <label htmlFor="time-off-end-time" className={labelClass}>End time</label>
                  <input id="time-off-end-time" type="time" value={form.endTime} onChange={(event) => update("endTime", event.target.value)} className={inputClass} />
                </div>
              </div>
            )}
            <div>
              <label htmlFor="time-off-reason" className={labelClass}>Reason</label>
              <input id="time-off-reason" value={form.reason} onChange={(event) => update("reason", event.target.value)} autoComplete="off" className={inputClass} />
            </div>
            <div>
              <label htmlFor="time-off-notes" className={labelClass}>Notes (optional)</label>
              <textarea id="time-off-notes" value={form.notes} onChange={(event) => update("notes", event.target.value)} rows={2} className={`${inputClass} h-auto py-2`} />
            </div>
          </fieldset>
        )}
        {error ? (
          <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800 [overflow-wrap:anywhere]">
            {error}
          </p>
        ) : null}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className={secondaryButtonClass}>
            Cancel
          </button>
          <button type="submit" disabled={busy} className={mode.kind === "remove" ? dangerButtonClass : primaryButtonClass}>
            {busy ? "Saving…" : mode.kind === "remove" ? "Remove" : "Save"}
          </button>
        </div>
      </form>
    </SettingsDialog>
  );
}
