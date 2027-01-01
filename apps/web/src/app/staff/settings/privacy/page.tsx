"use client";

import { FormEvent, useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import { erasePatient } from "@/lib/my-data";
import { searchPatients } from "@/lib/schedule";
import type { PatientMatch } from "@/lib/schedule";
import { dangerButtonClass, primaryButtonClass, secondaryButtonClass, SettingsDialog } from "../settings-dialog";

// F-23: deletes the data of a patient who asked the clinic, such as a walk-in or suspended patient.

function failureMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.status === 401) window.location.assign("/login");
  return error instanceof ApiError ? error.message : fallback;
}

export default function PatientPrivacyPage() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PatientMatch[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [target, setTarget] = useState<PatientMatch | null>(null);
  const [dialogError, setDialogError] = useState("");
  const [busy, setBusy] = useState(false);
  const searchBox = useRef<HTMLInputElement>(null);

  async function search(event: FormEvent) {
    event.preventDefault();
    setSearching(true);
    setError("");
    setAnnouncement("");
    try {
      setResults(await searchPatients(query.trim()));
    } catch (failure) {
      setResults(null);
      setError(failureMessage(failure, "Unable to search patients."));
    } finally {
      setSearching(false);
    }
  }

  async function erase(patient: PatientMatch) {
    setBusy(true);
    setDialogError("");
    try {
      await erasePatient(patient.patient_id);
      setResults((current) => current?.filter((row) => row.patient_id !== patient.patient_id) ?? null);
      setTarget(null);
      setAnnouncement("The patient’s personal data was deleted.");
    } catch (failure) {
      setDialogError(failureMessage(failure, "Unable to delete the patient’s data."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1 className="text-2xl font-black tracking-tight">Patient privacy</h1>
      <p className="mt-1 text-sm text-slate-600">
        Delete a patient’s personal data when they ask for it. Check who is asking first. Patients who can sign in can do this
        themselves in My Data.
      </p>

      <section aria-labelledby="delete-heading" className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_8px_24px_rgba(24,33,31,0.04)]">
        <h2 id="delete-heading" className="text-base font-black">Delete patient data</h2>
        <form onSubmit={(event) => void search(event)} className="mt-4 flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-60">
            <label htmlFor="privacy-search" className="mb-1.5 block text-sm font-semibold">Find a patient</label>
            <input
              id="privacy-search"
              ref={searchBox}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Name, email, phone or IC"
              required
              minLength={2}
              maxLength={100}
              autoComplete="off"
              className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
          </div>
          <button type="submit" disabled={searching} className={primaryButtonClass}>{searching ? "Searching…" : "Search"}</button>
        </form>

        <p role="status" className={announcement ? "mt-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800" : ""}>{announcement}</p>
        {error ? <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p> : null}

        {results?.length === 0 && !announcement ? <p className="mt-4 text-sm text-slate-600">No patients found</p> : null}
        {results && results.length > 0 ? (
          <ul aria-label="Patients found" className="mt-3 divide-y divide-slate-100">
            {results.map((patient) => (
              <li key={patient.patient_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p className="text-sm font-bold">{patient.full_name}</p>
                  <p className="text-sm text-slate-600">
                    {patient.email} · {patient.phone_number}{patient.id_last4 ? ` · ID ending ${patient.id_last4}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={`Delete data of ${patient.full_name}`}
                  onClick={() => { setDialogError(""); setAnnouncement(""); setTarget(patient); }}
                  className={secondaryButtonClass}
                >
                  Delete data
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {target ? (
        <SettingsDialog title={`Delete ${target.full_name}’s data?`} busy={busy} onClose={() => setTarget(null)} returnFocus={() => searchBox.current}>
          <p className="text-sm text-slate-700">
            This permanently deletes their personal data, account and review history, and cancels their upcoming visits. Visit counts
            stay, with nothing that identifies the patient. It cannot be undone.
          </p>
          {dialogError ? <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{dialogError}</p> : null}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => setTarget(null)} disabled={busy} className={secondaryButtonClass}>Cancel</button>
            <button type="button" onClick={() => void erase(target)} disabled={busy} className={dangerButtonClass}>{busy ? "Deleting…" : "Delete permanently"}</button>
          </div>
        </SettingsDialog>
      ) : null}
    </>
  );
}
