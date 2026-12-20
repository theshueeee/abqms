"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "@/lib/api";
import { doctorsApi } from "@/lib/clinic-resources";
import type { ClinicResourceItem } from "@/lib/clinic-resources";
import { addTimeOff, clinicDateTime, describeTimeOff, listTimeOff, nextDay, removeTimeOff } from "@/lib/time-off";
import type { TimeOff } from "@/lib/time-off";
import {
  dangerButtonClass,
  primaryButtonClass,
  secondaryButtonClass,
  SettingsDialog,
} from "../settings-dialog";

type OpenDialog = { kind: "add" } | { kind: "remove"; block: TimeOff };

const emptyForm = {
  doctorId: "",
  startDate: "",
  endDate: "",
  allDay: true,
  startTime: "",
  endTime: "",
  reason: "",
  notes: "",
};

type Form = typeof emptyForm;

const inputClass =
  "h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-base outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15";
const labelClass = "mb-1.5 block text-sm font-semibold text-slate-700";

function isStatus(error: unknown, status: number): boolean {
  return error instanceof ApiError && error.status === status;
}

/** The time range the form describes, or the reason it can't be sent. */
function range(form: Form): { start: string; end: string } | string {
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

export default function TimeOffPage() {
  const [data, setData] = useState<{ blocks: TimeOff[]; doctors: ClinicResourceItem[] } | null>(null);
  const [loadError, setLoadError] = useState("");
  const [filter, setFilter] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [form, setForm] = useState<Form>(emptyForm);
  const [dialogError, setDialogError] = useState("");
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusTarget = useRef<HTMLElement | null>(null);
  // A ref, because a second click can arrive before the buttons are re-rendered as disabled.
  const saving = useRef(false);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const [blocks, doctors] = await Promise.all([listTimeOff(), doctorsApi.list()]);
      setData({ blocks, doctors });
    } catch (error) {
      if (isStatus(error, 401)) {
        window.location.assign("/login");
        return;
      }
      setData(null);
      setLoadError(error instanceof ApiError ? error.message : "Unable to load time off.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const doctorName = (id: string) => data?.doctors.find((doctor) => doctor.id === id)?.name ?? "Deleted doctor";

  function open(next: OpenDialog, opener: HTMLElement) {
    focusTarget.current = opener;
    setForm({ ...emptyForm, doctorId: next.kind === "add" ? filter : "" });
    setDialogError("");
    setAnnouncement("");
    setDialog(next);
  }

  function update<K extends keyof Form>(field: K, value: Form[K]) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  /** Reloads the list before closing, so focus is never returned to a button that is about to move. */
  async function finish(message: string, itemRemoved: boolean) {
    await load();
    if (itemRemoved) focusTarget.current = heading.current;
    setDialog(null);
    setAnnouncement(message);
  }

  async function handleFailure(error: unknown, current: OpenDialog) {
    if (isStatus(error, 401)) {
      window.location.assign("/login");
      return;
    }
    if (current.kind === "remove" && isStatus(error, 404)) {
      await finish("That time off was already removed.", true);
      return;
    }
    const message = error instanceof ApiError ? error.message : "Unable to save the time off.";
    // Nothing is cancelled automatically, so say what the admin has to do first.
    setDialogError(isStatus(error, 409) && message.includes("appointment")
      ? `${message}. Reschedule or cancel that appointment first.`
      : message);
    // The chosen doctor was deleted after the page loaded.
    if (isStatus(error, 404)) await load();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog || saving.current) return;
    const chosen = dialog.kind === "add" ? range(form) : null;
    if (typeof chosen === "string") {
      setDialogError(chosen);
      return;
    }
    saving.current = true;
    setBusy(true);
    setDialogError("");
    try {
      if (dialog.kind === "remove") {
        await removeTimeOff(dialog.block.block_id);
        await finish(`Time off removed for ${doctorName(dialog.block.doctor_id)}`, true);
      } else {
        await addTimeOff({
          doctor_id: form.doctorId,
          start_datetime: chosen!.start,
          end_datetime: chosen!.end,
          block_reason: form.reason.trim(),
          notes: form.notes.trim() || undefined,
        });
        await finish(`Time off added for ${doctorName(form.doctorId)}`, false);
      }
    } catch (error) {
      await handleFailure(error, dialog);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  // The API lists soonest first; time off that has ended is history.
  const visible = data?.blocks.filter(
    (block) => Date.parse(block.end_datetime) > Date.now() && (!filter || block.doctor_id === filter),
  ) ?? [];

  return (
    <>
      <h1 className="text-2xl font-black tracking-tight text-teal-900 sm:text-3xl">Doctor time off</h1>
      <p className="mt-1 text-sm text-slate-600">
        Patients can&apos;t book, and walk-ins can&apos;t be registered, while a doctor is away. Times are clinic time.
      </p>

      <section
        aria-labelledby="time-off-heading"
        className="mt-6 min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_8px_24px_rgba(24,33,31,0.04)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <h2 id="time-off-heading" ref={heading} tabIndex={-1} className="text-base font-black">
            Current and upcoming
          </h2>
          {data ? (
            <button type="button" onClick={(event) => open({ kind: "add" }, event.currentTarget)} className={primaryButtonClass}>
              + Add time off
            </button>
          ) : null}
        </div>

        <p role="status" className={announcement ? "mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 [overflow-wrap:anywhere]" : ""}>
          {announcement}
        </p>

        {loadError ? (
          <div role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            <p>{loadError}</p>
            <button type="button" onClick={() => void load()} className={`${secondaryButtonClass} mt-3 bg-white`}>
              Try again
            </button>
          </div>
        ) : data === null ? (
          <p role="status" className="mt-4 text-sm text-slate-500">Loading time off…</p>
        ) : (
          <>
            <div className="mt-4 sm:max-w-xs">
              <label htmlFor="time-off-filter" className={labelClass}>Filter by doctor</label>
              <select id="time-off-filter" value={filter} onChange={(event) => setFilter(event.target.value)} className={inputClass}>
                <option value="">All doctors</option>
                {data.doctors.map((doctor) => <option key={doctor.id} value={doctor.id}>{doctor.name}</option>)}
              </select>
            </div>
            {visible.length === 0 ? (
              <p className="mt-4 rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-600">
                {filter ? "This doctor has no current or upcoming time off." : "No current or upcoming time off."}
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100">
                {visible.map((block) => (
                  <li key={block.block_id} className="flex flex-wrap items-start justify-between gap-2 py-3">
                    <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
                      <p className="font-semibold">{doctorName(block.doctor_id)}</p>
                      <p className="text-slate-700">{describeTimeOff(block)}</p>
                      <p className="text-slate-600">{block.block_reason}</p>
                      {block.notes ? <p className="text-slate-500">{block.notes}</p> : null}
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove time off for ${doctorName(block.doctor_id)}, ${describeTimeOff(block)}`}
                      onClick={(event) => open({ kind: "remove", block }, event.currentTarget)}
                      className={secondaryButtonClass}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      {dialog ? (
        <SettingsDialog
          title={dialog.kind === "add" ? "Add time off" : "Remove time off"}
          busy={busy}
          onClose={() => setDialog(null)}
          returnFocus={() => focusTarget.current}
        >
          <form onSubmit={submit} noValidate>
            {dialog.kind === "remove" ? (
              <p className="text-sm text-slate-700 [overflow-wrap:anywhere]">
                Remove the time off for {doctorName(dialog.block.doctor_id)} ({describeTimeOff(dialog.block)})? These
                times become bookable again.
              </p>
            ) : (
              <fieldset disabled={busy} className="min-w-0 space-y-3 border-0 p-0">
                <legend className="sr-only">Time off details</legend>
                <div>
                  <label htmlFor="time-off-doctor" className={labelClass}>Doctor</label>
                  <select id="time-off-doctor" value={form.doctorId} onChange={(event) => update("doctorId", event.target.value)} className={inputClass}>
                    <option value="">Select doctor</option>
                    {data?.doctors.map((doctor) => <option key={doctor.id} value={doctor.id}>{doctor.name}</option>)}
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
            {dialogError ? (
              <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800 [overflow-wrap:anywhere]">
                {dialogError}
              </p>
            ) : null}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setDialog(null)} disabled={busy} className={secondaryButtonClass}>
                Cancel
              </button>
              <button type="submit" disabled={busy} className={dialog.kind === "remove" ? dangerButtonClass : primaryButtonClass}>
                {busy ? "Saving…" : dialog.kind === "remove" ? "Remove" : "Save"}
              </button>
            </div>
          </form>
        </SettingsDialog>
      ) : null}
    </>
  );
}
