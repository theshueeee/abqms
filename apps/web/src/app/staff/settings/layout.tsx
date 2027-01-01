"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { ApiError, apiRequest } from "@/lib/api";
import { StaffNavigation } from "../staff-navigation";

/** One entry per Settings page. Add an entry only together with its page. */
const settingsSections = [
  { label: "Doctors & rooms", href: "/staff/settings" },
  { label: "Doctor time off", href: "/staff/settings/time-off" },
  { label: "Services", href: "/staff/settings/services" },
  { label: "Admin accounts", href: "/staff/settings/admins" },
  { label: "Patient privacy", href: "/staff/settings/privacy" },
];

export default function SettingsLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [session, setSession] = useState<"checking" | "admin" | "unverified">("checking");

  const checkSession = useCallback(async () => {
    setSession("checking");
    try {
      const body = await apiRequest<{ user: { role?: string } }>("/auth/me", { method: "GET" });
      if (body.user.role !== "admin") {
        window.location.assign("/patient/dashboard");
        return;
      }
      setSession("admin");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        window.location.assign("/login");
        return;
      }
      setSession("unverified");
    }
  }, []);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  return (
    <div className="min-h-screen bg-[#f5f7f6] text-slate-900">
      <StaffNavigation active="settings" />
      <main className="min-w-0 lg:ml-60">
        <div className="mx-auto flex max-w-6xl flex-col gap-5 px-4 py-6 sm:px-7 lg:flex-row lg:gap-8 lg:px-9 lg:py-8">
          <nav aria-label="Settings sections" className="shrink-0 lg:w-44">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Settings</p>
            <ul className="mt-2 flex flex-wrap gap-1 lg:flex-col">
              {settingsSections.map((section) => {
                const isCurrent = pathname === section.href;
                return (
                  <li key={section.href}>
                    <Link
                      href={section.href}
                      aria-current={isCurrent ? "page" : undefined}
                      className={`flex min-h-10 items-center rounded-lg px-3 text-sm ${
                        isCurrent
                          ? "bg-teal-50 font-bold text-teal-900"
                          : "font-semibold text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      {section.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
          <div className="min-w-0 flex-1">
            {session === "admin" ? children : null}
            {session === "checking" ? <p role="status" className="text-sm text-slate-600">Checking session…</p> : null}
            {session === "unverified" ? (
              <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
                <p>Unable to verify your session.</p>
                <button
                  type="button"
                  onClick={() => void checkSession()}
                  className="mt-3 inline-flex h-10 items-center rounded-full border border-rose-300 bg-white px-5 font-bold"
                >
                  Try again
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </main>
    </div>
  );
}
