"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "@/lib/api";
import type { BlockingCounts, ClinicResourceApi, ClinicResourceItem } from "@/lib/clinic-resources";
import {
  dangerButtonClass,
  primaryButtonClass,
  secondaryButtonClass,
  SettingsDialog,
} from "./settings-dialog";

export type ResourceCardProps = {
  title: string;
  singular: string;
  nameLabel: string;
  lastItemWarning: string;
  api: ClinicResourceApi;
};

type OpenDialog = { kind: "add" } | { kind: "rename" | "delete"; item: ClinicResourceItem };

const dialogTitle = { add: "Add", rename: "Rename", delete: "Delete" } as const;

function count(total: number, singular: string): string {
  return `${total} ${singular}${total === 1 ? "" : "s"}`;
}

function blockedMessage(name: string, blocking: BlockingCounts): string {
  const parts = [
    blocking.active_tickets ? `${count(blocking.active_tickets, "patient")} in today's queue` : "",
    blocking.upcoming_appointments ? count(blocking.upcoming_appointments, "upcoming appointment") : "",
  ].filter(Boolean);
  return `${name} has ${parts.join(" and ")}.`;
}

function isStatus(error: unknown, status: number): boolean {
  return error instanceof ApiError && error.status === status;
}

/** The list of one kind of clinic resource, with its add, rename and delete dialogs. */
export function ResourceCard({ title, singular, nameLabel, lastItemWarning, api }: ResourceCardProps) {
  const [items, setItems] = useState<ClinicResourceItem[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [name, setName] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const focusTarget = useRef<HTMLElement | null>(null);
  // A ref, because a second click can arrive before the buttons are re-rendered as disabled.
  const saving = useRef(false);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      setItems(await api.list());
    } catch (error) {
      if (isStatus(error, 401)) {
        window.location.assign("/login");
        return;
      }
      setItems(null);
      setLoadError(error instanceof ApiError ? error.message : `Unable to load ${title.toLowerCase()}.`);
    }
  }, [api, title]);

  useEffect(() => {
    void load();
  }, [load]);

  function open(next: OpenDialog, opener: HTMLElement) {
    focusTarget.current = opener;
    setName(next.kind === "rename" ? next.item.name : "");
    setDialogError("");
    setBlocked(false);
    setAnnouncement("");
    setDialog(next);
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
    if (current.kind !== "add" && isStatus(error, 404)) {
      await finish(`${current.item.name} no longer exists.`, true);
      return;
    }
    const blocking = error instanceof ApiError
      ? (error.body as { blocking?: BlockingCounts } | undefined)?.blocking
      : undefined;
    if (current.kind === "delete" && blocking) {
      setBlocked(true);
      setDialogError(blockedMessage(current.item.name, blocking));
      return;
    }
    setDialogError(error instanceof ApiError ? error.message : `Unable to save the ${singular}.`);
    nameInput.current?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog || saving.current) return;
    const trimmed = name.trim();
    if (dialog.kind !== "delete" && (trimmed.length < 1 || trimmed.length > 100)) {
      setDialogError(trimmed ? "Use 100 characters or fewer." : "Enter a name.");
      nameInput.current?.focus();
      return;
    }
    saving.current = true;
    setBusy(true);
    setDialogError("");
    try {
      if (dialog.kind === "add") {
        await api.add(trimmed);
        await finish(`${trimmed} added`, false);
      } else if (dialog.kind === "rename") {
        await api.rename(dialog.item.id, trimmed);
        await finish(`${dialog.item.name} renamed to ${trimmed}`, false);
      } else {
        await api.remove(dialog.item.id);
        await finish(`${dialog.item.name} deleted`, true);
      }
    } catch (error) {
      await handleFailure(error, dialog);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const headingId = `${singular}-heading`;
  return (
    <section
      aria-labelledby={headingId}
      className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_8px_24px_rgba(24,33,31,0.04)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <h2 id={headingId} ref={heading} tabIndex={-1} className="text-lg font-black text-slate-900">{title}</h2>
        {items ? (
          <button type="button" onClick={(event) => open({ kind: "add" }, event.currentTarget)} className={primaryButtonClass}>
            + Add {singular}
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
      ) : items === null ? (
        <p role="status" className="mt-4 text-sm text-slate-500">Loading {title.toLowerCase()}…</p>
      ) : items.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-600">
          No {title.toLowerCase()} yet. Walk-in registration needs at least one doctor and one room.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-slate-100">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <span className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">{item.name}</span>
              <span className="flex gap-2">
                <button
                  type="button"
                  aria-label={`Rename ${item.name}`}
                  onClick={(event) => open({ kind: "rename", item }, event.currentTarget)}
                  className={secondaryButtonClass}
                >
                  Rename
                </button>
                <button
                  type="button"
                  aria-label={`Delete ${item.name}`}
                  onClick={(event) => open({ kind: "delete", item }, event.currentTarget)}
                  className={secondaryButtonClass}
                >
                  Delete
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      {dialog ? (
        <SettingsDialog
          title={`${dialogTitle[dialog.kind]} ${dialog.kind === "add" ? singular : dialog.item.name}`}
          busy={busy}
          onClose={() => setDialog(null)}
          returnFocus={() => focusTarget.current}
        >
          <form onSubmit={submit} noValidate>
            {dialog.kind === "delete" ? (
              <div className="text-sm text-slate-700">
                <p className="[overflow-wrap:anywhere]">Delete {dialog.item.name}? Past records keep the name.</p>
                {items?.length === 1 ? (
                  <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-amber-800">{lastItemWarning}</p>
                ) : null}
              </div>
            ) : (
              <>
                <label htmlFor={`${singular}-name`} className="mb-1.5 block text-sm font-semibold text-slate-700">
                  {nameLabel}
                </label>
                <input
                  ref={nameInput}
                  id={`${singular}-name`}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  readOnly={busy}
                  autoComplete="off"
                  aria-invalid={Boolean(dialogError)}
                  aria-describedby={dialogError ? `${singular}-error` : undefined}
                  className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
                />
              </>
            )}
            {dialogError ? (
              <p id={`${singular}-error`} role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800 [overflow-wrap:anywhere]">
                {dialogError}
              </p>
            ) : null}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setDialog(null)} disabled={busy} className={secondaryButtonClass}>
                {blocked ? "Close" : "Cancel"}
              </button>
              {blocked ? null : (
                <button
                  type="submit"
                  disabled={busy}
                  className={dialog.kind === "delete" ? dangerButtonClass : primaryButtonClass}
                >
                  {busy ? "Saving…" : dialog.kind === "delete" ? "Delete" : "Save"}
                </button>
              )}
            </div>
          </form>
        </SettingsDialog>
      ) : null}
    </section>
  );
}
