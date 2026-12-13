"use client";

import { ReactNode, useEffect, useState } from "react";
import { ApiError, apiRequest } from "@/lib/api";

export default function PatientLayout({ children }: { children: ReactNode }) {
  const [authorized, setAuthorized] = useState(false);
  const [authError, setAuthError] = useState("");

  useEffect(() => {
    let cancelled = false;
    apiRequest<{ user: { role?: string } }>("/auth/me", { method: "GET" })
      .then(({ user }) => {
        if (cancelled) return;
        if (user?.role === "patient") {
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

  return children;
}
