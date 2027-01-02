"use client";

import Link from "next/link";
import { FormEvent, ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { FormAlert } from "../../auth-components";
import { PatientShell } from "../../patient-shell";
import { ApiError } from "@/lib/api";
import { MyData, myDataApi } from "@/lib/my-data";

// F-23: a patient sees, corrects, prints and deletes their own data.

const inputClass =
  "h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 disabled:bg-slate-50";
const primaryClass =
  "inline-flex h-11 items-center justify-center rounded-full bg-[#087b78] px-6 text-sm font-bold text-white hover:bg-[#066764] disabled:opacity-60";
const secondaryClass =
  "inline-flex h-11 items-center justify-center rounded-full border border-slate-300 px-6 text-sm font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-60";

const STATUS: Record<MyData["account_status"], string> = { active: "Active", flagged: "Under review", suspended: "Suspended" };
const ID_TYPES: Record<string, string> = { ic: "IC", matric: "Matric card", passport: "Passport" };

function day(value: string | null): string | null {
  if (!value) return null;
  return new Intl.DateTimeFormat("en-MY", {
    timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "long", year: "numeric",
  }).format(new Date(value));
}

/** Ends up at sign-in when the session is over; otherwise returns the message to show. */
function messageOf(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.status === 401) window.location.assign("/login");
  return error instanceof ApiError ? error.message : fallback;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
      <h2 className="text-lg font-black text-slate-900">{title}</h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** Empty values are left out, so the page lists exactly what the clinic holds. */
function Facts({ rows }: { rows: [string, string | number | null][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {rows.filter(([, value]) => value !== null && value !== "").map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs font-bold uppercase tracking-wide text-slate-700">{label}</dt>
          <dd className="mt-0.5 break-words text-sm text-slate-900">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

type Form = Record<
  "full_name" | "email" | "phone_number" | "date_of_birth" | "home_address" | "home_postcode" | "home_city" | "home_state"
  | "kin_name" | "kin_relationship" | "kin_contact" | "kin_email" | "kin_address" | "password",
  string
>;

const formFrom = (data: MyData): Form => ({
  full_name: data.full_name,
  email: data.email,
  phone_number: data.phone_number,
  date_of_birth: data.date_of_birth.slice(0, 10),
  home_address: data.home_address ?? "",
  home_postcode: data.home_postcode ?? "",
  home_city: data.home_city ?? "",
  home_state: data.home_state ?? "",
  kin_name: data.next_of_kin?.name ?? "",
  kin_relationship: data.next_of_kin?.relationship ?? "",
  kin_contact: data.next_of_kin?.contact ?? "",
  kin_email: data.next_of_kin?.email ?? "",
  kin_address: data.next_of_kin?.address ?? "",
  password: "",
});

const KIN_FIELDS = ["kin_name", "kin_relationship", "kin_contact", "kin_email", "kin_address"] as const;

/** Only what changed is sent, so an old value the API no longer accepts cannot block another correction. */
function changesIn(form: Form, before: Form): Record<string, unknown> {
  const changes: Record<string, unknown> = {};
  for (const key of ["full_name", "email", "phone_number", "date_of_birth", "home_address", "home_postcode", "home_city", "home_state"] as const) {
    if (form[key].trim() !== before[key].trim()) changes[key] = form[key].trim();
  }
  if (changes.email) changes.current_password = form.password;
  if (KIN_FIELDS.some((key) => form[key].trim() !== before[key].trim())) {
    changes.next_of_kin = KIN_FIELDS.every((key) => !form[key].trim())
      ? null
      : {
          name: form.kin_name.trim(),
          relationship: form.kin_relationship.trim(),
          contact: form.kin_contact.trim(),
          email: form.kin_email.trim(),
          address: form.kin_address.trim(),
        };
  }
  return changes;
}

function EditForm({ data, onSaved, onCancel }: { data: MyData; onSaved: (data: MyData) => void; onCancel: () => void }) {
  const [before] = useState(() => formFrom(data));
  const [form, setForm] = useState(before);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const emailChanged = form.email.trim().toLowerCase() !== before.email.toLowerCase();
  const hasKin = KIN_FIELDS.some((key) => form[key].trim());

  async function save(event: FormEvent) {
    event.preventDefault();
    const changes = changesIn(form, before);
    if (Object.keys(changes).length === 0) {
      onCancel();
      return;
    }
    setSaving(true);
    setError("");
    try {
      onSaved(await myDataApi.save(changes));
    } catch (failure) {
      const text = messageOf(failure, "Unable to save your details.");
      setError(text === "Invalid request" ? "Check the details you entered and try again." : text);
      setSaving(false);
    }
  }

  const field = (key: keyof Form, label: string, options: { type?: string; required?: boolean; maxLength?: number; minLength?: number; autoComplete?: string } = {}) => (
    <div>
      <label htmlFor={key} className="mb-1.5 block text-sm font-semibold text-slate-800">
        {label}{options.required ? <span aria-hidden="true"> *</span> : null}
      </label>
      <input
        id={key}
        value={form[key]}
        onChange={(event) => setForm({ ...form, [key]: event.target.value })}
        disabled={saving}
        className={inputClass}
        {...options}
      />
    </div>
  );

  return (
    <form onSubmit={(event) => void save(event)} className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        {field("full_name", "Full name", { required: true, minLength: 2, maxLength: 120, autoComplete: "name" })}
        {field("date_of_birth", "Date of birth", { type: "date", required: true })}
        {field("phone_number", "Phone number", { type: "tel", required: true, minLength: 6, maxLength: 30, autoComplete: "tel" })}
        {field("email", "Email", { type: "email", required: true, maxLength: 254, autoComplete: "email" })}
        {emailChanged ? field("password", "Current password, to change your email", { type: "password", required: true, autoComplete: "current-password" }) : null}
      </div>
      <fieldset>
        <legend className="text-sm font-black text-slate-900">Home address</legend>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          {field("home_address", "Address", { maxLength: 500, autoComplete: "street-address" })}
          {field("home_postcode", "Postcode", { maxLength: 20, autoComplete: "postal-code" })}
          {field("home_city", "City", { maxLength: 100 })}
          {field("home_state", "State", { maxLength: 100 })}
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-sm font-black text-slate-900">Next of kin</legend>
        <p className="mt-1 text-sm text-slate-600">Clear every box to remove your next of kin.</p>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          {field("kin_name", "Name", { required: hasKin, minLength: 2, maxLength: 120 })}
          {field("kin_contact", "Contact number", { type: "tel", required: hasKin, minLength: 6, maxLength: 30 })}
          {field("kin_relationship", "Relationship", { maxLength: 80 })}
          {field("kin_email", "Next of kin’s email", { type: "email", maxLength: 254 })}
          {field("kin_address", "Next of kin’s address", { maxLength: 500 })}
        </div>
      </fieldset>
      {error ? <FormAlert>{error}</FormAlert> : null}
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={saving} className={primaryClass}>{saving ? "Saving…" : "Save changes"}</button>
        <button type="button" onClick={onCancel} disabled={saving} className={secondaryClass}>Cancel</button>
      </div>
    </form>
  );
}

function AiConsent({ agreed, onChanged }: { agreed: boolean; onChanged: () => Promise<void> }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function change() {
    setSaving(true);
    setError("");
    try {
      await myDataApi.setAiConsent(!agreed);
      await onChanged();
    } catch (failure) {
      setError(messageOf(failure, "Unable to save your choice."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-5 border-t border-slate-100 pt-5">
      <label className="flex items-start gap-3 text-sm leading-6 text-slate-800">
        <input id="ai-consent" type="checkbox" checked={agreed} onChange={() => void change()} disabled={saving} className="mt-1 h-4 w-4 shrink-0 accent-[#087b78]" />
        <span>
          Optional: the clinic may send my attendance record, without my name or contact details, to an AI service in the United
          States to help staff review my account. Turning this off deletes any summary already made.
        </span>
      </label>
      {error ? <div className="mt-3"><FormAlert>{error}</FormAlert></div> : null}
    </div>
  );
}

function DeleteAccount() {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  async function erase(event: FormEvent) {
    event.preventDefault();
    setDeleting(true);
    setError("");
    try {
      await myDataApi.erase(password);
      window.location.assign("/login");
    } catch (failure) {
      setError(messageOf(failure, "Unable to delete your account."));
      setDeleting(false);
    }
  }

  return (
    <div className="print:hidden">
      <Section title="Delete my account">
        <p className="text-sm leading-6 text-slate-700">
          This permanently deletes your personal data and cancels your upcoming visits. The clinic keeps only the number of visits,
          with nothing that identifies you. It cannot be undone.
        </p>
        {open ? (
          <form onSubmit={(event) => void erase(event)} className="mt-4 max-w-sm space-y-4">
            <div>
              <label htmlFor="delete-password" className="mb-1.5 block text-sm font-semibold text-slate-800">Enter your password to confirm</label>
              <input id="delete-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} required autoFocus autoComplete="current-password" disabled={deleting} className={inputClass} />
            </div>
            {error ? <FormAlert>{error}</FormAlert> : null}
            <div className="flex flex-wrap gap-3">
              <button type="submit" disabled={deleting} className="inline-flex h-11 items-center justify-center rounded-full bg-rose-700 px-6 text-sm font-bold text-white hover:bg-rose-800 disabled:opacity-60">
                {deleting ? "Deleting…" : "Permanently delete"}
              </button>
              <button type="button" onClick={() => { setOpen(false); setPassword(""); setError(""); }} disabled={deleting} className={secondaryClass}>Keep my account</button>
            </div>
          </form>
        ) : (
          <button type="button" onClick={() => setOpen(true)} className="mt-4 inline-flex h-11 items-center justify-center rounded-full border border-rose-300 px-6 text-sm font-bold text-rose-800 hover:bg-rose-50">
            Delete my account
          </button>
        )}
      </Section>
    </div>
  );
}

export default function MyDataPage() {
  const [data, setData] = useState<MyData | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState("");
  const editButton = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    setError("");
    try {
      setData(await myDataApi.get());
    } catch (failure) {
      setError(messageOf(failure, "Unable to load your data."));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  function closeForm(message: string) {
    setEditing(false);
    setSaved(message);
    setTimeout(() => editButton.current?.focus(), 0);
  }

  const address = data ? [data.home_address, data.home_postcode, data.home_city, data.home_state].filter(Boolean).join(", ") : "";

  return (
    <PatientShell active="my data">
      <div className="mx-auto max-w-3xl px-5 py-8 sm:px-8 lg:py-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-3xl font-black tracking-tight text-slate-900 sm:text-4xl">My Data</h1>
          {data && !editing ? (
            <button type="button" onClick={() => window.print()} className={`${secondaryClass} print:hidden`}>Print or save a copy</button>
          ) : null}
        </div>
        <p role="status" className={saved ? "mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 print:hidden" : ""}>{saved}</p>

        {error ? (
          <div role="alert" className="mt-6 rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
            <p>{error}</p>
            <button type="button" onClick={() => void load()} className="mt-3 inline-flex h-10 items-center rounded-full border border-red-300 px-4 font-bold">Try again</button>
          </div>
        ) : data === null ? (
          <p role="status" className="mt-6 text-sm text-slate-700">Loading your data…</p>
        ) : (
          <>
            <Section title="My details">
              {editing ? (
                <EditForm data={data} onCancel={() => closeForm("")} onSaved={(next) => { setData(next); closeForm("Your details were saved."); }} />
              ) : (
                <>
                  <Facts rows={[
                    ["Full name", data.full_name],
                    ["Date of birth", day(data.date_of_birth)],
                    ["Phone number", data.phone_number],
                    ["Email", data.email],
                    ["Home address", address],
                    ["Next of kin", data.next_of_kin?.name ?? null],
                    ["Next of kin’s relationship", data.next_of_kin?.relationship ?? null],
                    ["Next of kin’s contact", data.next_of_kin?.contact ?? null],
                    ["Next of kin’s email", data.next_of_kin?.email ?? null],
                    ["Next of kin’s address", data.next_of_kin?.address ?? null],
                  ]} />
                  <button ref={editButton} type="button" onClick={() => { setSaved(""); setEditing(true); }} className={`${primaryClass} mt-5 print:hidden`}>Edit my details</button>
                </>
              )}
            </Section>

            <Section title="Details the clinic recorded">
              <Facts rows={[
                [data.use_parent_id_number ? "Parent’s identity document" : "Identity document", data.last_known_id_number
                  ? `${ID_TYPES[data.last_known_id_type ?? ""] ?? data.last_known_id_type ?? ""} ${data.last_known_id_number}`.trim() : null],
                ["Registration number", data.registration_no],
                ["Registration date", day(data.registration_date)],
                ["Title", data.title],
                ["Gender", data.gender],
                ["Nationality", data.nationality],
                ["Referred by", data.referred_by],
                ["Home or office phone", data.home_office_phone],
                ["Mobile phone at the counter", data.mobile_phone],
                ["Matric number", data.matric_no],
                ["Year of study", data.year_of_study],
                ["Faculty", data.faculty],
                ["External patient", data.is_external_patient ? "Yes" : null],
                ["Account status", STATUS[data.account_status]],
                ["Reason for the status", data.suspension_reason],
                ["Account created", day(data.created_at)],
              ]} />
              <p className="mt-4 text-sm text-slate-600">
                To correct these, ask the clinic using the contact in the <Link href="/privacy" className="font-semibold text-[#087b78] underline">Privacy Notice</Link>.
                Your visits are in <Link href="/patient/records" className="font-semibold text-[#087b78] underline">My Records</Link>.
              </p>
            </Section>

            <Section title="Privacy choices">
              <Facts rows={[
                ["Agreed to the Privacy Notice", day(data.privacy_consent_at)],
                ["Notice version", data.privacy_notice_version],
                ["Parent or guardian who agreed", data.consent_guardian_name],
              ]} />
              <AiConsent agreed={data.ai_consent_at !== null} onChanged={load} />
            </Section>

            <DeleteAccount />
          </>
        )}
      </div>
    </PatientShell>
  );
}
