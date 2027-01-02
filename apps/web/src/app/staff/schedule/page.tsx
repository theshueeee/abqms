"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "@/lib/api";
import { formatClinicTime } from "@/lib/datetime";
import { clinicToday, fetchSchedule, isDateKey, shiftDate, SLOT_TIMES, slotInstant } from "@/lib/schedule";
import type { Schedule, ScheduleAppointment, ScheduleBlock, ScheduleDoctor } from "@/lib/schedule";
import { StaffNavigation } from "../staff-navigation";
import { TimeOffDialog } from "../time-off-dialog";
import type { TimeOffDialogMode } from "../time-off-dialog";
import { BookingPanel } from "./booking-panel";
import type { BookingPrefill, FollowUpOf } from "./booking-panel";
import { AppointmentDetails, BlockDetails } from "./details-dialogs";
import { ScheduleList, ScheduleTable } from "./schedule-grid";
import type { CellRef, GridItem } from "./schedule-grid";

const POLL_MS = 30_000;

type Overlay =
  | { kind: "booking"; prefill: BookingPrefill; followUpOf?: FollowUpOf }
  | { kind: "time-off"; mode: TimeOffDialogMode }
  | { kind: "appointment"; appointment: ScheduleAppointment; doctor: ScheduleDoctor }
  | { kind: "block"; block: ScheduleBlock; doctor: ScheduleDoctor };

/**
 * Loads the grid for `date`, polls every 30 s while the tab is visible and reloads when it regains focus
 * (FR-SCHED-09). A refresh never touches what the admin has open.
 */
function useSchedule(date: string, enabled: boolean) {
  const [data, setData] = useState<Schedule | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const loadRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: number | undefined;
    let latest = 0;

    async function load() {
      window.clearTimeout(timer);
      if (stopped) return;
      const request = ++latest;
      try {
        const schedule = await fetchSchedule(date);
        if (stopped || request !== latest) return;
        setData(schedule);
        setError("");
      } catch (failure) {
        if (stopped || request !== latest) return;
        if (failure instanceof ApiError && failure.status === 401) {
          stopped = true;
          window.location.assign("/login");
          return;
        }
        setError("Unable to load the schedule");
      } finally {
        if (request === latest) setNow(Date.now());
      }
      if (!stopped && request === latest && !document.hidden) timer = window.setTimeout(() => void load(), POLL_MS);
    }

    function onVisibility() {
      if (document.hidden) window.clearTimeout(timer);
      else void load();
    }
    function onFocus() {
      void load();
    }

    loadRef.current = load;
    setError("");
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    void load();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
    };
  }, [date, enabled]);

  const reload = useCallback(() => loadRef.current(), []);
  // Only the grid for the date on screen counts; another day's grid would be misleading.
  return { schedule: data?.date === date ? data : null, error, now, reload };
}

/** The desktop grid and the phone list are never both mounted, so a cell or its menu exists once. */
function useIsDesktop(): boolean {
  const [desktop, setDesktop] = useState(() => typeof window === "undefined" || window.matchMedia("(min-width: 768px)").matches);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 768px)");
    const update = () => setDesktop(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return desktop;
}

function dateHeading(date: string, today: string): string {
  const value = new Date(`${date}T00:00:00Z`);
  if (date === today) {
    return `Today, ${new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }).format(value)}`;
  }
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" })
    .format(value);
}

function addThirty(time: string): string {
  const [hour, minute] = time.split(":").map(Number);
  const total = hour * 60 + minute + 30;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function SchedulePage() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const requested = searchParams.get("date");
  const [today, setToday] = useState(() => clinicToday());
  const date = isDateKey(requested) ? requested : today;

  const [role, setRole] = useState<"pending" | "admin">("pending");
  const [sessionError, setSessionError] = useState("");
  const { schedule, error, now, reload } = useSchedule(date, role === "admin");

  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [menu, setMenu] = useState<CellRef | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [mobileDoctorId, setMobileDoctorId] = useState("");
  const isDesktop = useIsDesktop();
  const heading = useRef<HTMLHeadingElement>(null);
  const focusTarget = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiRequest<{ user: { role?: string } }>("/auth/me", { method: "GET" })
      .then((body) => {
        if (cancelled) return;
        if (body.user?.role === "admin") setRole("admin");
        else window.location.assign("/patient/dashboard");
      })
      .catch((failure) => {
        if (cancelled) return;
        if (failure instanceof ApiError && failure.status === 401) window.location.assign("/login");
        else setSessionError("Unable to verify your session.");
      });
    return () => { cancelled = true; };
  }, []);

  // Keeps "today" right if the page stays open past midnight.
  useEffect(() => setToday(clinicToday(now)), [now]);

  function goTo(next: string) {
    setMenu(null);
    router.replace(`${pathname}?date=${next}`);
  }

  function open(next: Overlay, opener: HTMLElement | null) {
    focusTarget.current = opener;
    setMenu(null);
    setAnnouncement("");
    setOverlay(next);
  }

  const close = useCallback(() => setOverlay(null), []);

  async function finish(message: string, itemRemoved: boolean) {
    await reload();
    // A cell that has just been blocked is no longer a button, so focus goes to the heading.
    if (itemRemoved || !focusTarget.current?.isConnected) focusTarget.current = heading.current;
    setOverlay(null);
    setAnnouncement(message);
  }

  const isOpenSlot = (time: string) => Date.parse(slotInstant(date, time)) > now;

  function bookFrom(cell: CellRef) {
    open({ kind: "booking", prefill: { doctorId: cell.doctorId, date, time: cell.time } }, focusTarget.current);
  }

  function blockFrom(cell: CellRef) {
    open({
      kind: "time-off",
      mode: {
        kind: "add",
        initial: {
          doctorId: cell.doctorId,
          startDate: date,
          endDate: date,
          allDay: false,
          startTime: cell.time,
          endTime: addThirty(cell.time),
        },
      },
    }, focusTarget.current);
  }

  function openItem(item: GridItem, doctor: ScheduleDoctor, opener: HTMLElement) {
    if (item.kind === "appointment") open({ kind: "appointment", appointment: item.appointment, doctor }, opener);
    else open({ kind: "block", block: item.block, doctor }, opener);
  }

  if (role === "pending") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f7f8f6]">
        <p role={sessionError ? "alert" : "status"} className="text-sm font-semibold text-slate-600">
          {sessionError || "Checking session..."}
        </p>
      </main>
    );
  }

  const doctors = schedule?.doctors ?? [];
  const doctorItems = doctors.map((doctor) => ({ id: doctor.doctor_id, name: doctor.full_name }));
  const mobileDoctor = doctors.find((doctor) => doctor.doctor_id === mobileDoctorId) ?? doctors[0];
  const gridProps = {
    date,
    doctors,
    isOpenSlot,
    menu,
    onMenu: (cell: CellRef | null, opener?: HTMLElement) => {
      if (opener) focusTarget.current = opener;
      setMenu(cell);
    },
    onBook: bookFrom,
    onBlock: blockFrom,
    onOpenItem: openItem,
  };
  const isPast = date < today;

  return (
    <div className="min-h-screen bg-[#f7f8f6] text-slate-900 lg:pl-60">
      <StaffNavigation active="schedule" />
      <main className="mx-auto min-w-0 max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8">
        <Link href="/staff/queue" className="inline-flex items-center gap-1 text-sm font-semibold text-teal-800 hover:underline">
          <span aria-hidden="true">←</span> Morning Queue View
        </Link>
        <div className="mt-2 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-5">
            <h1 ref={heading} tabIndex={-1} className="text-3xl font-black tracking-tight text-slate-900">Afternoon Schedule</h1>
            <div className="flex items-center gap-1" role="group" aria-label="Date">
              <button type="button" onClick={() => goTo(shiftDate(date, -1))} aria-label="Previous day" className="flex h-10 w-10 items-center justify-center rounded-full text-xl hover:bg-slate-200">
                ‹
              </button>
              <p data-cy="schedule-date" aria-live="polite" className="min-w-[9rem] text-center text-sm font-bold">
                {dateHeading(date, today)}
              </p>
              <button type="button" onClick={() => goTo(shiftDate(date, 1))} aria-label="Next day" className="flex h-10 w-10 items-center justify-center rounded-full text-xl hover:bg-slate-200">
                ›
              </button>
              {date !== today ? (
                <button type="button" onClick={() => goTo(today)} className="ml-1 h-9 rounded-full border border-slate-300 px-4 text-sm font-bold hover:bg-white">
                  Today
                </button>
              ) : null}
            </div>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              onClick={(event) => open({ kind: "time-off", mode: { kind: "add" } }, event.currentTarget)}
              disabled={!schedule}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-slate-300 bg-white px-5 text-sm font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
            >
              <span aria-hidden="true">⊘</span> Block Time
            </button>
            <button
              type="button"
              onClick={(event) => open({ kind: "booking", prefill: { doctorId: "", date, time: "" } }, event.currentTarget)}
              disabled={!schedule}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-[#087b78] px-5 text-sm font-bold text-white hover:bg-[#066764] disabled:opacity-60"
            >
              <span aria-hidden="true">+</span> Book Appointment
            </button>
          </div>
        </div>

        <p role="status" className={announcement ? "mt-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 [overflow-wrap:anywhere]" : "sr-only"}>
          {announcement}
        </p>
        {isPast && schedule ? (
          <p className="mt-4 text-sm text-slate-600">This day has passed, so nothing can be booked or blocked.</p>
        ) : null}

        {error ? (
          <div role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            <p>{error}</p>
            <button type="button" onClick={() => void reload()} className="mt-3 inline-flex h-10 items-center rounded-full border border-rose-300 bg-white px-5 font-bold">
              Try again
            </button>
          </div>
        ) : null}

        <div className="mt-5">
          {schedule === null ? (
            error ? null : (
              <div data-cy="schedule-loading" className="space-y-2" aria-busy="true">
                <p role="status" className="sr-only">Loading schedule…</p>
                {[0, 1, 2].map((row) => <div key={row} className="h-24 animate-pulse rounded-2xl bg-slate-200/70" />)}
              </div>
            )
          ) : doctors.length === 0 ? (
            <p className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
              No doctors yet. <Link href="/staff/settings" className="font-bold text-teal-800 underline">Add one in Settings</Link>.
            </p>
          ) : isDesktop ? (
            <ScheduleTable {...gridProps} />
          ) : (
            <>
              <div>
                <label htmlFor="schedule-doctor" className="mb-1.5 block text-sm font-semibold text-slate-700">Doctor</label>
                <select
                  id="schedule-doctor"
                  value={mobileDoctor?.doctor_id ?? ""}
                  onChange={(event) => {
                    setMenu(null);
                    setMobileDoctorId(event.target.value);
                  }}
                  className="mb-3 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base"
                >
                  {doctors.map((doctor) => <option key={doctor.doctor_id} value={doctor.doctor_id}>{doctor.full_name}</option>)}
                </select>
                {mobileDoctor ? <ScheduleList {...gridProps} doctor={mobileDoctor} /> : null}
              </div>
            </>
          )}
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Times are clinic time. Columns run from {SLOT_TIMES[0]} to {SLOT_TIMES[SLOT_TIMES.length - 1]}; the morning walk-in queue is on the Queue page.
        </p>
      </main>

      {overlay?.kind === "booking" ? (
        <BookingPanel
          prefill={overlay.prefill}
          followUpOf={overlay.followUpOf}
          doctors={doctors}
          onClose={() => {
            setOverlay(null);
            focusTarget.current?.focus();
          }}
          onBooked={async (message) => {
            await reload();
            setOverlay(null);
            setAnnouncement(message);
            heading.current?.focus();
          }}
          onConflict={() => void reload()}
        />
      ) : null}
      {overlay?.kind === "time-off" ? (
        <TimeOffDialog
          mode={overlay.mode}
          doctors={doctorItems}
          onClose={close}
          onDone={finish}
          onDoctorsStale={reload}
          returnFocus={() => focusTarget.current}
        />
      ) : null}
      {overlay?.kind === "appointment" ? (
        <AppointmentDetails
          appointment={overlay.appointment}
          doctorName={overlay.doctor.full_name}
          onClose={close}
          onFollowUp={() => {
            const { appointment, doctor } = overlay;
            const when = `${new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "short" })
              .format(new Date(appointment.scheduled_datetime))}, ${formatClinicTime(appointment.scheduled_datetime)}`;
            setOverlay({
              kind: "booking",
              prefill: { doctorId: doctor.doctor_id, date: shiftDate(today, 1), time: "" },
              followUpOf: {
                appointmentId: appointment.appointment_id,
                patient: appointment.patient,
                description: `Follow-up to the ${when} visit with ${doctor.full_name}`,
              },
            });
          }}
          returnFocus={() => focusTarget.current}
        />
      ) : null}
      {overlay?.kind === "block" ? (
        <BlockDetails
          block={overlay.block}
          doctorName={overlay.doctor.full_name}
          onClose={close}
          onRemove={() => setOverlay({
            kind: "time-off",
            mode: { kind: "remove", block: { ...overlay.block, doctor_id: overlay.doctor.doctor_id } },
          })}
          returnFocus={() => focusTarget.current}
        />
      ) : null}
    </div>
  );
}

export default function StaffSchedulePage() {
  return (
    <Suspense fallback={null}>
      <SchedulePage />
    </Suspense>
  );
}
