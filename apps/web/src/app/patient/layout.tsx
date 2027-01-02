"use client";

import { ReactNode, useEffect, useState } from "react";
import { ApiError, apiRequest } from "@/lib/api";
import { ConsentScreen } from "./consent-screen";

export default function PatientLayout({ children }: { children: ReactNode }) {
  return (
    <div className="patient-text">
      <PatientGate>{children}</PatientGate>
    </div>
  );
}

function PatientGate({ children }: { children: ReactNode }) {
  const [authorized, setAuthorized] = useState(false);
  const [consent, setConsent] = useState({ required: false, minor: false });
  const [authError, setAuthError] = useState("");

  useEffect(() => {
    let cancelled = false;
    apiRequest<{ user: { role?: string; consent_required?: boolean; guardian_required?: boolean } }>("/auth/me", { method: "GET" })
      .then(({ user }) => {
        if (cancelled) return;
        if (user?.role === "patient") {
          setConsent({ required: user.consent_required ?? false, minor: user.guardian_required ?? false });
          setAuthorized(true);
        } else {
          window.location.assign("/staff/compliance");
        }
      })
      .catch((error) => {
        if (cancelled) return;
        if (error instanceof ApiError && error.status === 401) {
          window.location.assign("/login");
        } else {
          setAuthError(error instanceof ApiError ? error.message : "Unable to verify your session.");
        }
      });
    return () => { cancelled = true; };
  }, []);

  if (!authorized) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f7f8f6]">
        {authError ? (
          <p role="alert" className="text-sm font-semibold text-red-700">{authError}</p>
        ) : (
          <p role="status" className="text-sm font-semibold text-slate-600">Checking session...</p>
        )}
      </main>
    );
  }

  if (consent.required) {
    return <ConsentScreen minor={consent.minor} onDone={() => setConsent({ ...consent, required: false })} />;
  }

  return children;
}
