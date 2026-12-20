"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "@/lib/api";
import type { BlockingCounts } from "@/lib/clinic-resources";
import { servicesApi } from "@/lib/services";
import type { Service } from "@/lib/services";
import {
  dangerButtonClass,
  primaryButtonClass,
  secondaryButtonClass,
  SettingsDialog,
} from "../settings-dialog";

type OpenDialog = { kind: "add" } | { kind: "edit" | "activate" | "deactivate"; service: Service };

const DURATIONS = [30, 60, 90, 120, 150, 180, 210, 240, 270, 300];
const submitLabel = { add: "Save", edit: "Save", activate: "Activate", deactivate: "Deactivate" } as const;
const fieldClass =
  "h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15";

function count(total: number, singular: string): string {
  return `${total} ${singular}${total === 1 ? "" : "s"}`;
}

function inUseMessage(name: string, blocking: BlockingCounts): string {
  const parts = [
    blocking.active_tickets ? `${count(blocking.active_tickets, "patient")} in today's queue` : "",
    blocking.upcoming_appointments ? count(blocking.upcoming_appointments, "upcoming appointment") : "",
  ].filter(Boolean);
  return `${name} has ${parts.join(" and ")}, so its duration cannot change. Add a new service instead.`;
}

function isStatus(error: unknown, status: number): boolean {
  return error instanceof ApiError && error.status === status;
}

export default function ServicesPage() {
  const [services, setServices] = useState<Service[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [name, setName] = useState("");
  const [duration, setDuration] = useState(30);
  const [dialogError, setDialogError] = useState("");
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const focusTarget = useRef<HTMLElement | null>(null);
  // A ref, because a second click can arrive before the buttons are re-rendered as disabled.
  const saving = useRef(false);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      setServices(await servicesApi.list());
    } catch (error) {
      if (isStatus(error, 401)) {
        window.location.assign("/login");
        return;
      }
      setServices(null);
      setLoadError(error instanceof ApiError ? error.message : "Unable to load services.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function open(next: OpenDialog, opener: HTMLElement) {
    focusTarget.current = opener;
    setName(next.kind === "edit" ? next.service.appointment_type : "");
    setDuration(next.kind === "edit" ? next.service.default_duration_minutes : 30);
    setDialogError("");
    setAnnouncement("");
    setDialog(next);
  }

  /** Reloads the list before closing, so the table is current when focus returns to it. */
  async function finish(message: string) {
    await load();
    setDialog(null);
    setAnnouncement(message);
  }

  async function save(current: OpenDialog, trimmed: string) {
    if (current.kind === "add") {
      await servicesApi.add({ appointment_type: trimmed, default_duration_minutes: duration });
      await finish(`${trimmed} added`);
      return;
    }
    const { appointment_type_id: id, appointment_type: oldName } = current.service;
    if (current.kind !== "edit") {
      await servicesApi.update(id, { is_active: current.kind === "activate" });
      await finish(`${oldName} ${current.kind}d`);
      return;
    }
    // Only what changed, so renaming is never refused because of the duration.
    const changes = {
      ...(trimmed === oldName ? {} : { appointment_type: trimmed }),
      ...(duration === current.service.default_duration_minutes ? {} : { default_duration_minutes: duration }),
    };
    if (Object.keys(changes).length === 0) {
      setDialog(null);
      return;
    }
    await servicesApi.update(id, changes);
    await finish(`${trimmed} saved`);
  }

  async function handleFailure(error: unknown, current: OpenDialog) {
    if (isStatus(error, 401)) {
      window.location.assign("/login");
      return;
    }
    if (current.kind !== "add" && isStatus(error, 404)) {
      focusTarget.current = heading.current;
      await finish(`${current.service.appointment_type} no longer exists.`);
      return;
    }
    const blocking = error instanceof ApiError
      ? (error.body as { blocking?: BlockingCounts } | undefined)?.blocking
      : undefined;
    if (current.kind === "edit" && blocking) {
      setDialogError(inUseMessage(current.service.appointment_type, blocking));
      return;
    }
    setDialogError(error instanceof ApiError ? error.message : "Unable to save the service.");
    nameInput.current?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog || saving.current) return;
    const trimmed = name.trim();
    const named = dialog.kind === "add" || dialog.kind === "edit";
    if (named && (trimmed.length < 1 || trimmed.length > 100)) {
      setDialogError(trimmed ? "Use 100 characters or fewer." : "Enter a name.");
      nameInput.current?.focus();
      return;
    }
    saving.current = true;
    setBusy(true);
    setDialogError("");
    try {
      await save(dialog, trimmed);
    } catch (error) {
      await handleFailure(error, dialog);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-black tracking-tight text-teal-900 sm:text-3xl">
        Services
      </h1>
      <p className="mt-1 text-sm text-slate-600">What patients can be booked in for, and how long each takes.</p>
      <section
        aria-label="Service list"
        className="mt-6 min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_8px_24px_rgba(24,33,31,0.04)]"
      >
        {services ? (
          <div className="flex justify-end">
            <button type="button" onClick={(event) => open({ kind: "add" }, event.currentTarget)} className={primaryButtonClass}>
              + Add service
            </button>
          </div>
        ) : null}

        <p role="status" className={announcement ? "mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 [overflow-wrap:anywhere]" : ""}>
          {announcement}
        </p>

        {loadError ? (
          <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            <p>{loadError}</p>
            <button type="button" onClick={() => void load()} className={`${secondaryButtonClass} mt-3 bg-white`}>
              Try again
            </button>
          </div>
        ) : services === null ? (
          <p role="status" className="text-sm text-slate-500">Loading services…</p>
        ) : services.length === 0 ? (
          <p className="mt-2 rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-600">
            No services yet. Booking and walk-in registration need at least one.
          </p>
        ) : (
          <table className="mt-3 block w-full text-left text-sm sm:table">
            <thead className="hidden text-xs uppercase tracking-wider text-slate-500 sm:table-header-group">
              <tr className="border-b border-slate-200">
                <th scope="col" className="py-2 pr-3">Service</th>
                <th scope="col" className="py-2 pr-3">Duration</th>
                <th scope="col" className="py-2 pr-3">Status</th>
                <th scope="col" className="py-2"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="block sm:table-row-group">
              {services.map((service) => (
                <tr
                  key={service.appointment_type_id}
                  className="mb-3 block rounded-xl border border-slate-200 p-3 sm:mb-0 sm:table-row sm:rounded-none sm:border-0 sm:border-b sm:border-slate-100 sm:p-0"
                >
                  <td className="block font-semibold [overflow-wrap:anywhere] sm:table-cell sm:py-3 sm:pr-3">
                    {service.appointment_type}
                  </td>
                  <td className="mt-1 block text-slate-600 sm:mt-0 sm:table-cell sm:whitespace-nowrap sm:py-3 sm:pr-3">
                    {service.default_duration_minutes} min
                  </td>
                  <td className="mt-1 block sm:mt-0 sm:table-cell sm:py-3 sm:pr-3">
                    <span
                      className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${
                        service.is_active ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {service.is_active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="mt-3 block sm:mt-0 sm:table-cell sm:py-3">
                    <span className="flex gap-2 sm:justify-end">
                      <button
                        type="button"
                        aria-label={`Edit ${service.appointment_type}`}
                        onClick={(event) => open({ kind: "edit", service }, event.currentTarget)}
                        className={secondaryButtonClass}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        aria-label={`${service.is_active ? "Deactivate" : "Activate"} ${service.appointment_type}`}
                        onClick={(event) =>
                          open({ kind: service.is_active ? "deactivate" : "activate", service }, event.currentTarget)
                        }
                        className={secondaryButtonClass}
                      >
                        {service.is_active ? "Deactivate" : "Activate"}
                      </button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {dialog ? (
        <SettingsDialog
          title={dialog.kind === "add" ? "Add service" : `${dialog.kind === "edit" ? "Edit" : submitLabel[dialog.kind]} ${dialog.service.appointment_type}`}
          busy={busy}
          onClose={() => setDialog(null)}
          returnFocus={() => focusTarget.current}
        >
          <form onSubmit={submit} noValidate>
            {dialog.kind === "add" || dialog.kind === "edit" ? (
              <>
                <label htmlFor="service-name" className="mb-1.5 block text-sm font-semibold text-slate-700">
                  Service name
                </label>
                <input
                  ref={nameInput}
                  id="service-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  readOnly={busy}
                  autoComplete="off"
                  aria-invalid={Boolean(dialogError)}
                  aria-describedby={dialogError ? "service-error" : undefined}
                  className={fieldClass}
                />
                <label htmlFor="service-duration" className="mb-1.5 mt-4 block text-sm font-semibold text-slate-700">
                  Duration
                </label>
                <select
                  id="service-duration"
                  value={duration}
                  onChange={(event) => setDuration(Number(event.target.value))}
                  disabled={busy}
                  className={fieldClass}
                >
                  {/* A service stored before these rules may have another length; keep it selectable. */}
                  {(DURATIONS.includes(duration) ? DURATIONS : [duration, ...DURATIONS]).map((minutes) => (
                    <option key={minutes} value={minutes}>{minutes} minutes</option>
                  ))}
                </select>
              </>
            ) : (
              <p className="text-sm text-slate-700 [overflow-wrap:anywhere]">
                {dialog.kind === "deactivate"
                  ? `Deactivate ${dialog.service.appointment_type}? It can no longer be chosen for new bookings or walk-ins. Existing ones keep it.`
                  : `Activate ${dialog.service.appointment_type}? It can be chosen for new bookings and walk-ins again.`}
              </p>
            )}
            {dialogError ? (
              <p id="service-error" role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800 [overflow-wrap:anywhere]">
                {dialogError}
              </p>
            ) : null}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setDialog(null)} disabled={busy} className={secondaryButtonClass}>
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className={dialog.kind === "deactivate" ? dangerButtonClass : primaryButtonClass}
              >
                {busy ? "Saving…" : submitLabel[dialog.kind]}
              </button>
            </div>
          </form>
        </SettingsDialog>
      ) : null}
    </>
  );
}
