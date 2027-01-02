"use client";

import Link from "next/link";
import { useSignOut } from "@/lib/use-sign-out";

const staffLinks = [
  { section: "walk-ins", label: "Walk-ins", href: "/staff/walk-ins" },
  { section: "queue", label: "Queue", href: "/staff/queue" },
  { section: "schedule", label: "Schedule", href: "/staff/schedule" },
  { section: "reports", label: "Reports", href: "/staff/reports" },
  { section: "compliance", label: "Account review", href: "/staff/compliance" },
  { section: "audit", label: "Audit logs", href: "/staff/audit" },
  { section: "settings", label: "Settings", href: "/staff/settings" },
] as const;

type StaffSection = (typeof staffLinks)[number]["section"];

export function StaffNavigation({ active }: { active: StaffSection }) {
  const { signOut, signingOut, error } = useSignOut();

  function navLink(link: (typeof staffLinks)[number]) {
    const isActive = link.section === active;
    return (
      <Link
        key={link.section}
        href={link.href}
        aria-current={isActive ? "page" : undefined}
        className={`flex h-10 items-center rounded-lg px-3 text-sm font-bold lg:text-base ${
          isActive
            ? "bg-teal-800 text-white"
            : "text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
        }`}
      >
        {link.label}
      </Link>
    );
  }

  const signOutButton = (
    <button
      type="button"
      onClick={() => void signOut()}
      disabled={signingOut}
      className="flex h-10 items-center rounded-lg px-3 text-sm font-bold text-slate-600 lg:text-base transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-60"
    >
      {signingOut ? "Signing out…" : "Sign out"}
    </button>
  );

  return (
    <>
      <aside className="fixed inset-y-0 left-0 hidden w-60 flex-col border-r border-slate-200 bg-[#f7f9f8] px-4 py-6 lg:flex print:!hidden">
        <Link href="/staff/walk-ins" className="px-2 text-xl font-black leading-tight tracking-tight text-slate-900">
          Faculty Management
          <span className="mt-1 block text-xs font-medium text-slate-500">Clinical Operations</span>
        </Link>
        <nav aria-label="Staff navigation" className="mt-8 space-y-1">
          {staffLinks.map(navLink)}
        </nav>
        <div className="mt-auto">
          {signOutButton}
          <p className="mt-3 px-2 text-xs text-slate-500">Staff workspace</p>
        </div>
      </aside>
      <header className="border-b border-slate-200 bg-white px-4 py-2 lg:hidden print:hidden">
        <div className="flex items-center justify-between gap-3">
          <Link href="/staff/walk-ins" className="text-sm font-black text-teal-800">
            Faculty Management
          </Link>
          {signOutButton}
        </div>
        <nav aria-label="Staff navigation" className="flex flex-wrap gap-1">
          {staffLinks.map(navLink)}
        </nav>
      </header>
      {error ? (
        <p role="alert" className="fixed inset-x-4 bottom-4 z-20 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 shadow-lg sm:left-auto sm:max-w-sm">
          {error}
        </p>
      ) : null}
    </>
  );
}
