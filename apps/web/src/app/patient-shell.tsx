"use client";

import Link from "next/link";
import { ReactNode } from "react";
import { useSignOut } from "@/lib/use-sign-out";

const navItems = [
  { label: "Home", href: "/patient/dashboard", icon: "home" },
  { label: "Book", href: "/patient/book", icon: "calendar" },
  { label: "Queue", href: "/patient/queue", icon: "users" },
  { label: "Records", href: "/patient/records", icon: "document" },
  { label: "My Data", href: "/patient/my-data", icon: "person" },
];

function NavIcon({ name }: { name: string }) {
  const paths: Record<string, ReactNode> = {
    home: <path d="M3 11.5 12 4l9 7.5M5.5 10v9h13v-9M9.5 19v-5h5v5" />,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4M17 3v4M3 10h18M8 14h3M13 14h3M8 17h3" /></>,
    users: <><circle cx="9" cy="8" r="3" /><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5.5a3 3 0 0 1 0 5.8M17 14a5 5 0 0 1 4 4.9V20" /></>,
    document: <><path d="M6 3h9l3 3v15H6zM15 3v4h4M9 12h6M9 16h6" /></>,
    person: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
    signOut: <path d="M14 4H5v16h9M10 12h11M17 8l4 4-4 4" />,
  };
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

export function PatientShell({
  children,
  active,
}: {
  children: ReactNode;
  active: "home" | "book" | "queue" | "records" | "my data";
}) {
  const { signOut, signingOut, error } = useSignOut();

  return (
    <main className="min-h-screen bg-[#f7f8f6] lg:grid lg:grid-cols-[260px_minmax(0,1fr)] print:block print:bg-white">
      <aside className="hidden border-r border-slate-200 bg-white lg:block print:hidden">
        <div className="sticky top-0 flex h-screen flex-col overflow-y-auto px-6 py-8">
          <Link href="/patient/dashboard" className="text-xl font-black tracking-tight text-[#087b78]">
            Dental Clinic UM
          </Link>
          <nav className="mt-12 space-y-2" aria-label="Patient navigation">
            {navItems.map((item) => {
              const isActive = item.label.toLowerCase() === active;
              return (
                <Link
                  key={item.label}
                  href={item.href}
                  aria-current={isActive ? "page" : undefined}
                  className={`flex h-12 items-center gap-3 rounded-lg px-4 text-base font-bold ${
                    isActive ? "bg-[#087b78] text-white" : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <NavIcon name={item.icon} />
                  {item.label}
                </Link>
              );
            })}
          </nav>
          <button
            type="button"
            onClick={() => void signOut()}
            disabled={signingOut}
            className="mt-auto flex h-12 shrink-0 items-center gap-3 rounded-lg px-4 text-base font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
          >
            <NavIcon name="signOut" />
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </aside>

      <section className="min-w-0">
        <nav className="flex items-center justify-between border-b border-slate-200 bg-white px-3 py-3 sm:px-5 lg:hidden print:hidden" aria-label="Mobile patient navigation">
          <Link href="/patient/dashboard" className="font-black text-[#087b78]">Dental Clinic UM</Link>
          <div className="flex sm:gap-1">
            {navItems.map((item) => (
              <Link
                key={item.label}
                href={item.href}
                aria-label={item.label}
                aria-current={item.label.toLowerCase() === active ? "page" : undefined}
                className={`flex h-10 w-9 items-center sm:w-10 justify-center rounded-lg ${
                  item.label.toLowerCase() === active ? "bg-[#087b78] text-white" : "text-slate-600"
                }`}
              >
                <NavIcon name={item.icon} />
              </Link>
            ))}
            <button
              type="button"
              aria-label="Sign out"
              onClick={() => void signOut()}
              disabled={signingOut}
              className="flex h-10 w-9 items-center sm:w-10 justify-center rounded-lg text-slate-600 disabled:opacity-60"
            >
              <NavIcon name="signOut" />
            </button>
          </div>
        </nav>
        {children}
      </section>
      {error ? (
        <p role="alert" className="fixed inset-x-4 bottom-4 z-20 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 shadow-lg sm:left-auto sm:max-w-sm">
          {error}
        </p>
      ) : null}
    </main>
  );
}
