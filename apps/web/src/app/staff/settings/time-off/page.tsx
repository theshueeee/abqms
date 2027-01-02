"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import { doctorsApi } from "@/lib/clinic-resources";
import type { ClinicResourceItem } from "@/lib/clinic-resources";
import { describeTimeOff, listTimeOff } from "@/lib/time-off";
import type { TimeOff } from "@/lib/time-off";
import { primaryButtonClass, secondaryButtonClass } from "../settings-dialog";
import { TimeOffDialog } from "../../time-off-dialog";
import type { TimeOffDialogMode } from "../../time-off-dialog";

const inputClass =
  "h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-base outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15";
const labelClass = "mb-1.5 block text-sm font-semibold text-slate-700";

function isStatus(error: unknown, status: number): boolean {
  return error instanceof ApiError && error.status === status;
}

export default function TimeOffPage() {
  const [data, setData] = useState<{ blocks: TimeOff[]; doctors: ClinicResourceItem[] } | null>(null);
  const [loadError, setLoadError] = useState("");
  const [filter, setFilter] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [dialog, setDialog] = useState<TimeOffDialogMode | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusTarget = useRef<HTMLElement | null>(null);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const [blocks, doctors] = await Promise.all([listTimeOff(), doctorsApi.list()]);
      setData({ blocks, doctors });
    } catch (error) {
      if (isStatus(error, 401)) {
        window.location.assign("/login");
        return;
      }
      setData(null);
      setLoadError(error instanceof ApiError ? error.message : "Unable to load time off.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const doctorName = (id: string) => data?.doctors.find((doctor) => doctor.id === id)?.name ?? "Deleted doctor";

  function open(next: TimeOffDialogMode, opener: HTMLElement) {
    focusTarget.current = opener;
    setAnnouncement("");
    setDialog(next.kind === "add" ? { kind: "add", initial: { doctorId: filter } } : next);
  }

  /** Reloads the list before closing, so focus is never returned to a button that is about to move. */
  async function finish(message: string, itemRemoved: boolean) {
    await load();
    if (itemRemoved) focusTarget.current = heading.current;
    setDialog(null);
    setAnnouncement(message);
  }

  // The API lists soonest first; time off that has ended is history.
  const visible = data?.blocks.filter(
    (block) => Date.parse(block.end_datetime) > Date.now() && (!filter || block.doctor_id === filter),
  ) ?? [];

  return (
    <>
      <h1 className="text-3xl font-black tracking-tight text-slate-900">Doctor time off</h1>
      <p className="mt-1 text-sm text-slate-600">
        Patients can&apos;t book, and walk-ins can&apos;t be registered, while a doctor is away. Times are clinic time.
      </p>

      <section
        aria-labelledby="time-off-heading"
        className="mt-6 min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_8px_24px_rgba(24,33,31,0.04)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <h2 id="time-off-heading" ref={heading} tabIndex={-1} className="text-lg font-black text-slate-900">
            Current and upcoming
          </h2>
          {data ? (
            <button type="button" onClick={(event) => open({ kind: "add" }, event.currentTarget)} className={primaryButtonClass}>
              + Add time off
            </button>
          ) : null}
        </div>

        <p role="status" className={announcement ? "mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 [overflow-wrap:anywhere]" : ""}>
          {announcement}
        </p>

        {loadError ? (
          <div role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            <p>{loadError}</p>
            <button type="button" onClick={() => void load()} className={`${secondaryButtonClass} mt-3 bg-white`}>
              Try again
            </button>
          </div>
        ) : data === null ? (
          <p role="status" className="mt-4 text-sm text-slate-500">Loading time off…</p>
        ) : (
          <>
            <div className="mt-4 sm:max-w-xs">
              <label htmlFor="time-off-filter" className={labelClass}>Filter by doctor</label>
              <select id="time-off-filter" value={filter} onChange={(event) => setFilter(event.target.value)} className={inputClass}>
                <option value="">All doctors</option>
                {data.doctors.map((doctor) => <option key={doctor.id} value={doctor.id}>{doctor.name}</option>)}
              </select>
            </div>
            {visible.length === 0 ? (
              <p className="mt-4 rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-600">
                {filter ? "This doctor has no current or upcoming time off." : "No current or upcoming time off."}
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100">
                {visible.map((block) => (
                  <li key={block.block_id} className="flex flex-wrap items-start justify-between gap-2 py-3">
                    <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
                      <p className="font-semibold">{doctorName(block.doctor_id)}</p>
                      <p className="text-slate-700">{describeTimeOff(block)}</p>
                      <p className="text-slate-600">{block.block_reason}</p>
                      {block.notes ? <p className="text-slate-500">{block.notes}</p> : null}
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove time off for ${doctorName(block.doctor_id)}, ${describeTimeOff(block)}`}
                      onClick={(event) => open({ kind: "remove", block }, event.currentTarget)}
                      className={secondaryButtonClass}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      {dialog && data ? (
        <TimeOffDialog
          mode={dialog}
          doctors={data.doctors}
          onClose={() => setDialog(null)}
          onDone={finish}
          onDoctorsStale={load}
          returnFocus={() => focusTarget.current}
        />
      ) : null}
    </>
  );
}
