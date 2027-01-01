"use client";

import { FormEvent, useState } from "react";
import { ApiError } from "@/lib/api";
import { consentProblem, emptyConsent, saveConsent } from "@/lib/privacy";
import { useSignOut } from "@/lib/use-sign-out";
import { AuthShell, FormAlert } from "../auth-components";
import { ConsentFields } from "../consent-fields";

/** FR-PRIV-06: shown instead of the portal until the patient agrees to the current notice. */
export function ConsentScreen({ minor, onDone }: { minor: boolean; onDone: () => void }) {
  const [answer, setAnswer] = useState(emptyConsent);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { signOut, signingOut } = useSignOut();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problem = consentProblem(answer, minor);
    setError(problem);
    if (problem) return;
    setSaving(true);
    try {
      await saveConsent(answer, minor);
      onDone();
    } catch (requestError) {
      setError(requestError instanceof ApiError ? requestError.message : "Unable to save your consent.");
      setSaving(false);
    }
  }

  return (
    <AuthShell>
      <h2 className="text-2xl font-bold tracking-tight text-slate-900">
        Your privacy / <span lang="ms">Privasi anda</span>
      </h2>
      <p className="mt-2 text-sm leading-6 text-slate-600">
        Please read our Privacy Notice and answer below to continue.{" "}
        <span lang="ms">Sila baca Notis Privasi kami dan jawab di bawah untuk meneruskan.</span>
      </p>
      <form className="mt-6 space-y-4" onSubmit={submit} noValidate>
        <ConsentFields value={answer} onChange={setAnswer} minor={minor} disabled={saving} />
        {error ? <FormAlert>{error}</FormAlert> : null}
        <button type="submit" disabled={saving} className="h-12 w-full rounded-full bg-[#087b78] px-5 text-base font-bold text-white hover:bg-[#066764] disabled:opacity-60">
          {saving ? "Saving..." : "Continue / Teruskan"}
        </button>
        <button type="button" onClick={() => void signOut()} disabled={signingOut} className="h-11 w-full text-sm font-bold text-slate-600 hover:underline disabled:opacity-60">
          Sign out / Log keluar
        </button>
      </form>
    </AuthShell>
  );
}
