"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent } from "react";
import { ApiError } from "@/lib/api";
import { formatClinicTime } from "@/lib/datetime";
import {
  bookFollowUp,
  bookForPatient,
  fetchAvailability,
  listActiveServices,
  searchPatients,
  SLOT_TIMES,
  slotInstant,
  slotLabel,
} from "@/lib/schedule";
import type { ActiveService, PatientMatch } from "@/lib/schedule";

const DEFAULT_SERVICE_ID = "10000000-0000-4000-8000-000000000001";
const SEARCH_DELAY_MS = 300;

const inputClass =
  "h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-base outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15 disabled:bg-slate-50";
const labelClass = "mb-1.5 block text-sm font-semibold text-slate-700";

export type BookingPrefill = { doctorId: string; date: string; time: string };

/** F-16: booking the next visit of a completed one. The patient is fixed to that visit's. */
export type FollowUpOf = {
  appointmentId: string;
  patient: { full_name: string; email?: string; phone_number?: string };
  /** For example "Follow-up to the 9 Jun, 3:00 PM visit with Dr Lim". */
  description: string;
};

function isStatus(error: unknown, status: number): boolean {
  return error instanceof ApiError && error.status === status;
}

function dateLabel(date: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" })
    .format(new Date(`${date}T00:00:00Z`));
}

/** The "Book Appointment" side panel (a full-screen sheet on phones). */
export function BookingPanel({
  prefill,
  followUpOf,
  doctors,
  onClose,
  onBooked,
  onConflict,
}: {
  prefill: BookingPrefill;
  followUpOf?: FollowUpOf;
  doctors: Array<{ doctor_id: string; full_name: string }>;
  onClose: () => void;
  onBooked: (message: string) => Promise<void>;
  /** Asks the page to reload the grid (a 409 or 404 means it is out of date). */
  onConflict: () => void;
}) {
  const listboxId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PatientMatch[] | null>(null);
  const [searchError, setSearchError] = useState("");
  const [active, setActive] = useState(-1);
  const [patient, setPatient] = useState<PatientMatch | null>(null);

  const [services, setServices] = useState<ActiveService[] | null>(null);
  const [serviceId, setServiceId] = useState("");
  const [doctorId, setDoctorId] = useState(prefill.doctorId);
  const [date, setDate] = useState(prefill.date);
  const [time, setTime] = useState(prefill.time);
  const [slots, setSlots] = useState<string[] | null>(null);
  const [slotsError, setSlotsError] = useState("");
  const [availabilityKey, setAvailabilityKey] = useState(0);

  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    // With no search to type in (a follow-up), focus goes to the first field.
    (searchInput.current ?? panel.current?.querySelector<HTMLElement>("select"))?.focus();
  }, []);

  const loadServices = useCallback(async () => {
    try {
      const list = await listActiveServices();
      setServices(list);
      setServiceId((current) => (list.some((service) => service.appointment_type_id === current)
        ? current
        : (list.find((service) => service.appointment_type_id === DEFAULT_SERVICE_ID) ?? list[0])?.appointment_type_id ?? ""));
    } catch (failure) {
      if (isStatus(failure, 401)) window.location.assign("/login");
      else setError(failure instanceof ApiError ? failure.message : "Unable to load services.");
    }
  }, []);

  useEffect(() => {
    void loadServices();
  }, [loadServices]);

  // Patient search, 300 ms after typing stops (FR-SBOOK-02).
  useEffect(() => {
    const q = query.trim();
    if (patient || q.length < 2) {
      setResults(null);
      setSearchError("");
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      searchPatients(q, controller.signal)
        .then((found) => {
          setResults(found);
          setSearchError("");
          setActive(found.findIndex((entry) => entry.account_status !== "suspended"));
        })
        .catch((failure) => {
          if (controller.signal.aborted) return;
          if (isStatus(failure, 401)) window.location.assign("/login");
          else setSearchError(failure instanceof ApiError ? failure.message : "Unable to search patients.");
        });
    }, SEARCH_DELAY_MS);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, patient]);

  // Slot choices for the chosen doctor, service and date.
  useEffect(() => {
    if (!doctorId || !serviceId || !date) {
      setSlots(null);
      return;
    }
    let cancelled = false;
    setSlots(null);
    setSlotsError("");
    fetchAvailability(date, doctorId, serviceId)
      .then((availability) => {
        if (!cancelled) setSlots(availability.slots.map((slot) => slot.scheduled_datetime));
      })
      .catch((failure) => {
        if (cancelled) return;
        if (isStatus(failure, 401)) window.location.assign("/login");
        else setSlotsError(failure instanceof ApiError ? failure.message : "Unable to load open times.");
      });
    return () => { cancelled = true; };
  }, [doctorId, serviceId, date, availabilityKey]);

  const service = services?.find((entry) => entry.appointment_type_id === serviceId);
  const doctor = doctors.find((entry) => entry.doctor_id === doctorId);
  const chosenInstant = time ? slotInstant(date, time) : "";
  const fits = Boolean(slots && chosenInstant && slots.includes(chosenInstant));
  const clash = Boolean(slots && time && !fits && service);
  const canConfirm = Boolean((patient || followUpOf) && service && doctor && fits) && !busy;
  const enabledResults = results?.filter((entry) => entry.account_status !== "suspended") ?? [];

  function choose(match: PatientMatch) {
    if (match.account_status === "suspended") return;
    setPatient(match);
    setResults(null);
    setError("");
  }

  function onSearchKey(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (!results || results.length === 0) return;
    const enabled = results.map((entry, index) => ({ entry, index })).filter(({ entry }) => entry.account_status !== "suspended");
    if (enabled.length === 0) return;
    const position = enabled.findIndex(({ index }) => index === active);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive(enabled[(position + step + enabled.length) % enabled.length].index);
    } else if (event.key === "Enter" && active >= 0) {
      event.preventDefault();
      choose(results[active]);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const who = followUpOf?.patient ?? patient;
    if (!canConfirm || saving.current || !who || !doctor || !service) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      const slot = {
        doctor_id: doctor.doctor_id,
        appointment_type_id: service.appointment_type_id,
        scheduled_datetime: chosenInstant,
      };
      if (followUpOf) await bookFollowUp(followUpOf.appointmentId, slot);
      else await bookForPatient({ ...slot, patient_id: patient!.patient_id });
      const when = `${dateLabel(date)}, ${formatClinicTime(chosenInstant)}`;
      await onBooked(followUpOf
        ? `Booked a follow-up for ${who.full_name} with ${doctor.full_name} on ${when}`
        : `Booked ${who.full_name} with ${doctor.full_name} at ${formatClinicTime(chosenInstant)}`);
    } catch (failure) {
      if (isStatus(failure, 401)) {
        window.location.assign("/login");
        return;
      }
      setError(failure instanceof ApiError ? failure.message : "Unable to book the appointment.");
      if (isStatus(failure, 409)) {
        // The slot was taken or blocked meanwhile: keep the patient and service, refresh the rest.
        onConflict();
        setAvailabilityKey((key) => key + 1);
      } else if (isStatus(failure, 404)) {
        onConflict();
        void loadServices();
        setAvailabilityKey((key) => key + 1);
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  // Slot choices: the open ones, plus the chosen one so a clash can be explained rather than silently dropped.
  const slotTimes = SLOT_TIMES.filter((entry) => (slots?.includes(slotInstant(date, entry)) ?? false) || entry === time);

  return (
    <aside
      ref={panel}
      role="dialog"
      aria-label={followUpOf ? "Book follow-up" : "Book appointment"}
      data-cy="booking-panel"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy && !(event.target instanceof HTMLInputElement && results)) onClose();
      }}
      className="fixed inset-0 z-30 flex flex-col bg-white shadow-[0_18px_50px_rgba(24,33,31,0.18)] md:inset-y-0 md:left-auto md:right-0 md:w-[400px] md:border-l md:border-slate-200"
    >
      <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
        <h2 className="text-lg font-black text-slate-900">{followUpOf ? "Book Follow-up" : "Book Appointment"}</h2>
        <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="flex h-10 w-10 items-center justify-center rounded-full text-xl text-slate-500 hover:bg-slate-100">
          ×
        </button>
      </div>
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
        <fieldset disabled={busy} className="min-h-0 flex-1 space-y-4 overflow-y-auto border-0 px-5 py-4">
          <legend className="sr-only">Booking details</legend>
          {followUpOf ? (
            <div data-cy="follow-up-patient" className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-sm [overflow-wrap:anywhere]">
              <p className="text-xs font-bold uppercase tracking-wide text-teal-800">Patient</p>
              <p className="font-bold">{followUpOf.patient.full_name}</p>
              {followUpOf.patient.email ? (
                <p className="text-slate-600">{followUpOf.patient.email} · {followUpOf.patient.phone_number}</p>
              ) : null}
              <p className="mt-1 text-slate-700">{followUpOf.description}</p>
            </div>
          ) : (
          <div>
            <label htmlFor="booking-patient" className={labelClass}>Patient Search</label>
            {patient ? (
              <div data-cy="selected-patient" className="flex items-start justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-sm">
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="block font-bold">{patient.full_name}</span>
                  <span className="block text-slate-600">{patient.email} · {patient.phone_number}</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setPatient(null);
                    setQuery("");
                    window.setTimeout(() => searchInput.current?.focus(), 0);
                  }}
                  className="shrink-0 text-sm font-bold text-teal-800 underline"
                >
                  Change
                </button>
              </div>
            ) : (
              <>
                <input
                  ref={searchInput}
                  id="booking-patient"
                  role="combobox"
                  aria-expanded={Boolean(results)}
                  aria-controls={listboxId}
                  aria-autocomplete="list"
                  aria-activedescendant={results && active >= 0 ? `${listboxId}-${active}` : undefined}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={onSearchKey}
                  placeholder="Name, email, phone or IC"
                  autoComplete="off"
                  className={inputClass}
                />
                {searchError ? <p role="alert" className="mt-2 text-sm text-rose-700">{searchError}</p> : null}
                {results ? (
                  results.length === 0 ? (
                    <p className="mt-2 text-sm text-slate-600">No patients found</p>
                  ) : (
                    <ul id={listboxId} role="listbox" aria-label="Patients" className="mt-2 max-h-64 overflow-y-auto rounded-lg border border-slate-200">
                      {results.map((match, index) => {
                        const suspended = match.account_status === "suspended";
                        return (
                          <li
                            key={match.patient_id}
                            id={`${listboxId}-${index}`}
                            role="option"
                            aria-selected={index === active}
                            aria-disabled={suspended}
                            data-cy="patient-option"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => choose(match)}
                            className={`border-b border-slate-100 px-3 py-2 text-sm last:border-0 [overflow-wrap:anywhere] ${
                              suspended ? "cursor-not-allowed bg-slate-50 text-slate-400" : index === active ? "cursor-pointer bg-teal-50" : "cursor-pointer hover:bg-slate-50"
                            }`}
                          >
                            <span className="flex items-center gap-2 font-bold text-slate-900">
                              <span className={suspended ? "text-slate-500" : ""}>{match.full_name}</span>
                              {suspended ? <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-700">Suspended</span> : null}
                            </span>
                            <span className="block text-xs">
                              {match.email} · {match.phone_number}
                              {match.id_last4 ? ` · ${match.id_type ?? "ID"} …${match.id_last4}` : ""}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )
                ) : null}
                <p className="sr-only" role="status">
                  {results ? `${results.length} patients found, ${enabledResults.length} can be booked` : ""}
                </p>
              </>
            )}
          </div>
          )}

          <div>
            <label htmlFor="booking-service" className={labelClass}>Service Required</label>
            <select id="booking-service" value={serviceId} onChange={(event) => setServiceId(event.target.value)} className={inputClass}>
              {services === null ? <option value="">Loading…</option> : null}
              {services?.map((entry) => (
                <option key={entry.appointment_type_id} value={entry.appointment_type_id}>
                  {entry.appointment_type} ({entry.default_duration_minutes} min)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="booking-doctor" className={labelClass}>Doctor</label>
            <select id="booking-doctor" value={doctorId} onChange={(event) => setDoctorId(event.target.value)} className={inputClass}>
              <option value="">Select doctor</option>
              {doctors.map((entry) => <option key={entry.doctor_id} value={entry.doctor_id}>{entry.full_name}</option>)}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="booking-date" className={labelClass}>Date</label>
              <input id="booking-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} className={inputClass} />
            </div>
            <div>
              <label htmlFor="booking-time" className={labelClass}>Time</label>
              <select id="booking-time" value={time} onChange={(event) => setTime(event.target.value)} className={inputClass}>
                <option value="">{slots === null && doctorId && serviceId ? "Loading…" : "Select time"}</option>
                {slotTimes.map((entry) => <option key={entry} value={entry}>{slotLabel(entry)}</option>)}
              </select>
            </div>
          </div>
          {slotsError ? <p role="alert" className="text-sm text-rose-700">{slotsError}</p> : null}
          {slots && slots.length === 0 && !slotsError ? (
            <p className="text-sm text-slate-600">No open times for this doctor and service on this date.</p>
          ) : null}
          {clash && service ? (
            <p role="alert" data-cy="service-clash" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              This service needs {service.default_duration_minutes} minutes, which runs into another booking, time off or
              the end of the afternoon.
            </p>
          ) : null}

          {doctor && time ? (
            <div data-cy="selected-slot" className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Selected Slot</p>
              <p className="mt-1 flex items-center gap-2"><span aria-hidden="true">📅</span>{dateLabel(date)}, {slotLabel(time)}</p>
              <p className="mt-1 flex items-center gap-2"><span aria-hidden="true">👤</span>{doctor.full_name}</p>
            </div>
          ) : null}

        </fieldset>
        <div className="border-t border-slate-200 px-5 py-4">
          {/* Beside the button rather than in the scrolling form, so a refusal is always seen. */}
          {error ? (
            <p role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800 [overflow-wrap:anywhere]">
              {error}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={!canConfirm}
            className="inline-flex h-12 w-full items-center justify-center rounded-full bg-[#087b78] px-5 text-sm font-bold text-white transition hover:bg-[#066764] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Booking…" : "Confirm Booking"}
          </button>
        </div>
      </form>
    </aside>
  );
}
