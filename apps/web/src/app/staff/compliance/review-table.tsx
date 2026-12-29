"use client";

import type { KeyboardEvent } from "react";
import type { ConcernLevel, ReviewItem, ReviewStatus, ReviewTab, SignalKey, Signals } from "@/lib/mediation";

const CLINIC_TIME_ZONE = "Asia/Kuala_Lumpur";

export function formatShortDate(value: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: CLINIC_TIME_ZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(value));
}

export function Avatar({ name, large = false }: { name: string; large?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-full bg-slate-200 font-bold text-slate-700 ${
        large ? "h-14 w-14 text-xl" : "h-8 w-8 text-sm"
      }`}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

const STATUS_STYLES: Record<ReviewStatus, string> = {
  suspended: "border-red-200 bg-red-50 text-red-700",
  flagged: "border-amber-200 bg-amber-50 text-amber-800",
  warned: "border-amber-400 bg-white text-amber-800",
  active: "border-teal-200 bg-teal-50 text-teal-800",
};

const STATUS_LABELS: Record<ReviewStatus, string> = {
  suspended: "Suspended",
  flagged: "Flagged",
  warned: "Warned",
  active: "Active",
};

export function StatusChip({ status }: { status: ReviewStatus }) {
  return (
    <span className={`inline-flex rounded-md border px-2 py-0.5 text-xs font-semibold ${STATUS_STYLES[status]}`}>
      Status: {STATUS_LABELS[status]}
    </span>
  );
}

const SIGNAL_TEXT: Record<SignalKey, [string, string]> = {
  late_cancellations: ["late cancellation", "late cancellations"],
  no_shows: ["no-show", "no-shows"],
  reschedules: ["reschedule", "reschedules"],
};

function signalText(signals: Signals, key: SignalKey): string {
  const count = signals[key];
  return `${count} ${SIGNAL_TEXT[key][count === 1 ? 0 : 1]}`;
}

/** "3 no-shows, 1 late cancellation in 90 days": every non-zero count among `keys`. */
export function signalSummary(signals: Signals, keys: SignalKey[] = ["no_shows", "late_cancellations", "reschedules"]): string {
  const parts = keys.filter((key) => signals[key] > 0).map((key) => signalText(signals, key));
  return parts.length ? `${parts.join(", ")} in ${signals.window_days} days` : `No issues in ${signals.window_days} days`;
}

const CONCERN: Record<ConcernLevel, [string, string]> = {
  high: ["High concern", "border-red-200 bg-red-50 text-red-700"],
  medium: ["Medium concern", "border-amber-200 bg-amber-50 text-amber-800"],
  low: ["Low concern", "border-slate-200 bg-slate-50 text-slate-600"],
};

export function ConcernChip({ level }: { level: ConcernLevel }) {
  const [label, style] = CONCERN[level];
  return <span className={`inline-flex whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-semibold ${style}`}>{label}</span>;
}

function SignalIcon({ signal }: { signal: SignalKey }) {
  const common = { viewBox: "0 0 24 24", className: "h-4 w-4 shrink-0", fill: "none", stroke: "currentColor", strokeWidth: 2, "aria-hidden": true } as const;
  if (signal === "late_cancellations") {
    return (
      <svg {...common}>
        <path d="M12 3 2 20h20L12 3Z" />
        <path d="M12 10v4M12 17h.01" />
      </svg>
    );
  }
  if (signal === "no_shows") {
    return (
      <svg {...common}>
        <path d="M5 21V4m0 0c2-1.5 4-1.5 6 0s4 1.5 6 0v9c-2 1.5-4 1.5-6 0s-4-1.5-6 0" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </svg>
  );
}

const SIGNAL_COLOURS: Record<SignalKey, string> = {
  late_cancellations: "text-red-600",
  no_shows: "text-amber-600",
  reschedules: "text-teal-700",
};

export function SignalCell({ signals }: { signals: ReviewItem["signals"] }) {
  const key = signals.strongest;
  if (!key) return <span className="text-sm text-slate-400">No issues in 90 days</span>;
  return (
    <span className={`inline-flex items-start gap-1.5 text-sm ${SIGNAL_COLOURS[key]}`}>
      <SignalIcon signal={key} />
      <span>{signalText(signals, key)}</span>
    </span>
  );
}

function LastAction({ action }: { action: ReviewItem["last_action"] }) {
  if (!action) return <span className="text-sm text-slate-400">—</span>;
  return (
    <span className="block text-sm text-slate-700">
      {action.label}
      <time dateTime={action.at} className="block text-xs text-slate-500">
        {formatShortDate(action.at)}
      </time>
    </span>
  );
}

const EMPTY_TEXT: Record<ReviewTab, string> = {
  all: "No accounts need review.",
  suggested: "No suggested accounts right now.",
  flagged: "No flagged accounts.",
  suspended: "No suspended accounts.",
  warned: "No warnings in the last 90 days.",
};

type TableProps = {
  items: ReviewItem[];
  loading: boolean;
  tab: ReviewTab;
  query: string;
  selectedId: string | null;
  onSelect: (item: ReviewItem, origin: HTMLElement) => void;
};

export function ReviewTable({ items, loading, tab, query, selectedId, onSelect }: TableProps) {
  if (loading) {
    return (
      <div role="status" aria-label="Loading accounts" className="divide-y divide-slate-100">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="flex items-center gap-3 px-5 py-4">
            <span className="h-8 w-8 animate-pulse rounded-full bg-slate-200" />
            <span className="h-3 w-40 animate-pulse rounded bg-slate-200" />
            <span className="ml-auto h-3 w-24 animate-pulse rounded bg-slate-100" />
          </div>
        ))}
      </div>
    );
  }
  if (items.length === 0) {
    return (
      <p className="px-5 py-10 text-center text-sm text-slate-500">
        {query ? `No patients match "${query}".` : EMPTY_TEXT[tab]}
      </p>
    );
  }

  const keyOpen = (item: ReviewItem) => (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelect(item, event.currentTarget);
    }
  };

  return (
    <>
      <table className="hidden w-full text-left md:table">
        <thead>
          <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
            <th scope="col" className="px-5 py-3">Patient</th>
            <th scope="col" className="px-3 py-3">IC Number</th>
            <th scope="col" className="px-3 py-3">Flags / Issues</th>
            <th scope="col" className="px-3 py-3">Last Action</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const selected = item.patient.patient_id === selectedId;
            return (
              <tr
                key={item.patient.patient_id}
                tabIndex={0}
                aria-selected={selected}
                data-patient-id={item.patient.patient_id}
                onClick={(event) => onSelect(item, event.currentTarget)}
                onKeyDown={keyOpen(item)}
                className={`cursor-pointer border-b border-l-4 border-b-slate-100 align-top outline-none transition hover:bg-slate-50 focus-visible:bg-teal-50 ${
                  selected ? "border-l-[#087b78] bg-teal-50/70" : "border-l-transparent"
                }`}
              >
                <td className="px-5 py-4">
                  <span className="flex items-center gap-3">
                    <Avatar name={item.patient.full_name} />
                    <span className="text-sm font-semibold text-slate-900">{item.patient.full_name}</span>
                  </span>
                </td>
                <td className="px-3 py-4 text-sm text-slate-700">{item.patient.ic_number ?? "—"}</td>
                <td className="space-y-1 px-3 py-4">
                  <SignalCell signals={item.signals} />
                  <span className="block"><ConcernChip level={item.concern} /></span>
                </td>
                <td className="px-3 py-4">
                  <LastAction action={item.last_action} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <ul className="divide-y divide-slate-100 md:hidden">
        {items.map((item) => {
          const selected = item.patient.patient_id === selectedId;
          return (
            <li key={item.patient.patient_id}>
              <button
                type="button"
                data-patient-id={item.patient.patient_id}
                onClick={(event) => onSelect(item, event.currentTarget)}
                className={`flex w-full min-w-0 items-start gap-3 border-l-4 px-4 py-4 text-left ${
                  selected ? "border-l-[#087b78] bg-teal-50/70" : "border-l-transparent"
                }`}
              >
                <Avatar name={item.patient.full_name} />
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="block break-words text-sm font-semibold text-slate-900">{item.patient.full_name}</span>
                  <span className="block text-xs text-slate-500">IC {item.patient.ic_number ?? "—"}</span>
                  <SignalCell signals={item.signals} />
                  <span className="block"><ConcernChip level={item.concern} /></span>
                  <LastAction action={item.last_action} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
