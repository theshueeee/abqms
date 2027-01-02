"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { adminsApi } from "@/lib/admins";
import type { AdminAccount, NewAdmin } from "@/lib/admins";
import { ApiError } from "@/lib/api";
import {
  dangerButtonClass,
  primaryButtonClass,
  secondaryButtonClass,
  SettingsDialog,
} from "../settings-dialog";
import { AddAdminForm } from "./add-admin-form";

type OpenDialog = { kind: "add" } | { kind: "deactivate"; admin: AdminAccount };

function isStatus(error: unknown, status: number): boolean {
  return error instanceof ApiError && error.status === status;
}

/** Sends an ended session to sign-in; otherwise returns the message to show. */
function failureMessage(error: unknown, fallback: string): string {
  if (isStatus(error, 401)) window.location.assign("/login");
  return error instanceof ApiError ? error.message : fallback;
}

export default function AdminAccountsPage() {
  const [admins, setAdmins] = useState<AdminAccount[] | null>(null);
  const [currentId, setCurrentId] = useState("");
  const [loadError, setLoadError] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [actionError, setActionError] = useState("");
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [dialogError, setDialogError] = useState("");
  const [busy, setBusy] = useState(false);
  const focusTarget = useRef<HTMLElement | null>(null);
  // A ref, because a second click can arrive before the buttons are re-rendered as disabled.
  const saving = useRef(false);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const [id, list] = await Promise.all([adminsApi.currentId(), adminsApi.list()]);
      setCurrentId(id);
      setAdmins(list);
    } catch (error) {
      setAdmins(null);
      setLoadError(failureMessage(error, "Unable to load admin accounts."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function open(next: OpenDialog, opener: HTMLElement) {
    focusTarget.current = opener;
    setDialogError("");
    setActionError("");
    setAnnouncement("");
    setDialog(next);
  }

  /** Saves once, then reloads before closing the dialog. */
  async function save(change: () => Promise<void>, message: string, showError: (text: string) => void) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    showError("");
    try {
      await change();
      await load();
      setDialog(null);
      setAnnouncement(message);
    } catch (error) {
      showError(failureMessage(error, "Unable to save the change."));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function add(admin: NewAdmin) {
    void save(() => adminsApi.add(admin), `${admin.full_name} added`, setDialogError);
  }

  function deactivate(admin: AdminAccount) {
    void save(() => adminsApi.setActive(admin.staff_id, false), `${admin.full_name} deactivated`, setDialogError);
  }

  function reactivate(admin: AdminAccount) {
    setAnnouncement("");
    void save(() => adminsApi.setActive(admin.staff_id, true), `${admin.full_name} reactivated`, setActionError);
  }

  return (
    <>
      <h1 className="text-3xl font-black tracking-tight text-slate-900">Admin accounts</h1>
      <p className="mt-1 text-sm text-slate-600">Everyone listed as active has full admin access.</p>

      <section
        aria-labelledby="admins-heading"
        className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_8px_24px_rgba(24,33,31,0.04)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <h2 id="admins-heading" className="text-lg font-black text-slate-900">Admins</h2>
          {admins ? (
            <button type="button" onClick={(event) => open({ kind: "add" }, event.currentTarget)} className={primaryButtonClass}>
              + Add admin
            </button>
          ) : null}
        </div>

        <p role="status" className={announcement ? "mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 [overflow-wrap:anywhere]" : ""}>
          {announcement}
        </p>
        {actionError ? (
          <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
            {actionError}
          </p>
        ) : null}

        {loadError ? (
          <div role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            <p>{loadError}</p>
            <button type="button" onClick={() => void load()} className={`${secondaryButtonClass} mt-3 bg-white`}>
              Try again
            </button>
          </div>
        ) : admins === null ? (
          <p role="status" className="mt-4 text-sm text-slate-500">Loading admin accounts…</p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-100">
            {admins.map((admin) => {
              const isYou = admin.staff_id === currentId;
              return (
                <li key={admin.staff_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <p className="text-sm font-bold">
                      {admin.full_name}
                      {isYou ? <span className="ml-2 rounded-full bg-teal-50 px-2 py-0.5 text-xs text-teal-900">You</span> : null}
                      <span
                        className={`ml-2 rounded-full px-2 py-0.5 text-xs ${
                          admin.is_active ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"
                        }`}
                      >
                        {admin.is_active ? "Active" : "Inactive"}
                      </span>
                    </p>
                    <p className="text-sm text-slate-600">{admin.email} · {admin.phone_number}</p>
                  </div>
                  {admin.is_active ? (
                    <button
                      type="button"
                      aria-label={`Deactivate ${admin.full_name}`}
                      disabled={isYou || busy}
                      onClick={(event) => open({ kind: "deactivate", admin }, event.currentTarget)}
                      className={secondaryButtonClass}
                    >
                      Deactivate
                    </button>
                  ) : (
                    <button
                      type="button"
                      aria-label={`Reactivate ${admin.full_name}`}
                      disabled={busy}
                      onClick={() => reactivate(admin)}
                      className={secondaryButtonClass}
                    >
                      Reactivate
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {dialog ? (
        <SettingsDialog
          title={dialog.kind === "add" ? "Add admin" : `Deactivate ${dialog.admin.full_name}`}
          busy={busy}
          onClose={() => setDialog(null)}
          returnFocus={() => focusTarget.current}
        >
          {dialog.kind === "add" ? (
            <AddAdminForm busy={busy} error={dialogError} onCancel={() => setDialog(null)} onSubmit={add} />
          ) : (
            <>
              <p className="text-sm text-slate-700 [overflow-wrap:anywhere]">
                {dialog.admin.full_name} is signed out immediately and can&apos;t sign in until reactivated.
              </p>
              {dialogError ? (
                <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
                  {dialogError}
                </p>
              ) : null}
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button type="button" onClick={() => setDialog(null)} disabled={busy} className={secondaryButtonClass}>
                  Cancel
                </button>
                <button type="button" onClick={() => deactivate(dialog.admin)} disabled={busy} className={dangerButtonClass}>
                  {busy ? "Saving…" : "Deactivate"}
                </button>
              </div>
            </>
          )}
        </SettingsDialog>
      ) : null}
    </>
  );
}
