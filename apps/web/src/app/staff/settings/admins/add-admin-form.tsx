"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import type { NewAdmin } from "@/lib/admins";
import { primaryButtonClass, secondaryButtonClass } from "../settings-dialog";

const MIN_PASSWORD_LENGTH = 12;

const fields = [
  { key: "full_name", label: "Full name", type: "text", autoComplete: "off" },
  { key: "email", label: "Email", type: "email", autoComplete: "off" },
  { key: "phone_number", label: "Phone number", type: "tel", autoComplete: "off" },
  { key: "password", label: "First password", type: "password", autoComplete: "new-password" },
] as const;

function problemWith(admin: NewAdmin): string {
  if (!admin.full_name.trim()) return "Enter a name.";
  if (!/^\S+@\S+\.\S+$/.test(admin.email.trim())) return "Enter a valid email address.";
  if (!admin.phone_number.trim()) return "Enter a phone number.";
  if (admin.password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters for the password.`;
  return "";
}

/** The fields live only here, so the password is gone as soon as the dialog closes. */
export function AddAdminForm({
  busy,
  error,
  onCancel,
  onSubmit,
}: {
  busy: boolean;
  error: string;
  onCancel: () => void;
  onSubmit: (admin: NewAdmin) => void;
}) {
  const [admin, setAdmin] = useState<NewAdmin>({ full_name: "", email: "", phone_number: "", password: "" });
  const [invalid, setInvalid] = useState("");
  const message = invalid || error;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problem = problemWith(admin);
    setInvalid(problem);
    if (problem) return;
    onSubmit({
      full_name: admin.full_name.trim(),
      email: admin.email.trim(),
      phone_number: admin.phone_number.trim(),
      password: admin.password,
    });
  }

  return (
    <form onSubmit={submit} noValidate>
      {fields.map((field) => (
        <div key={field.key} className="mb-3">
          <label htmlFor={`admin-${field.key}`} className="mb-1.5 block text-sm font-semibold text-slate-700">
            {field.label}
          </label>
          <input
            id={`admin-${field.key}`}
            type={field.type}
            autoComplete={field.autoComplete}
            value={admin[field.key]}
            onChange={(event) => setAdmin({ ...admin, [field.key]: event.target.value })}
            readOnly={busy}
            className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
          />
        </div>
      ))}
      <p className="text-xs text-slate-600">
        At least {MIN_PASSWORD_LENGTH} characters. Share it with them privately; the app can&apos;t email it.
      </p>
      {message ? (
        <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {message}
        </p>
      ) : null}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onCancel} disabled={busy} className={secondaryButtonClass}>
          Cancel
        </button>
        <button type="submit" disabled={busy} className={primaryButtonClass}>
          {busy ? "Saving…" : "Add admin"}
        </button>
      </div>
    </form>
  );
}
