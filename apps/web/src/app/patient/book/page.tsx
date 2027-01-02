"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ApiError, apiRequest } from "@/lib/api";
import { formatClinicTime } from "@/lib/datetime";
import { PatientShell } from "../../patient-shell";
import { AppointmentSlotPicker } from "../appointment-slot-picker";

type AppointmentType = {
  appointment_type_id: string;
  appointment_type: string;
};

type Doctor = {
  doctor_id: string;
  full_name: string;
};

type Appointment = {
  appointment_id: string;
  scheduled_datetime: string;
  appointment_type: AppointmentType;
  doctor: Doctor;
};

function formatDate(value: Date): string {
  return new Intl.DateTimeFormat("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(value);
}

function formatFullDate(value: string): string {
  return new Intl.DateTimeFormat("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(value));
}

const TITLES = ["Choose a service", "Pick Date & Time", "Check your booking"];
const STEPS = ["Service", "Time", "Confirm"];

function ServiceList({ onChoose }: { onChoose: (service: AppointmentType) => void }) {
  const [services, setServices] = useState<AppointmentType[] | null>(null);
  const [error, setError] = useState("");
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError("");
    apiRequest<{ appointment_types: AppointmentType[] }>("/appointment-types", { method: "GET" })
      .then((body) => {
        if (!cancelled) setServices(body.appointment_types);
      })
      .catch((requestError) => {
        if (!cancelled) setError(requestError instanceof ApiError ? requestError.message : "Unable to load services.");
      });
    return () => { cancelled = true; };
  }, [reloadToken]);

  if (error) {
    return (
      <div role="alert" className="mt-8 rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
        <p>{error}</p>
        <button
          type="button"
          onClick={() => setReloadToken((token) => token + 1)}
          className="mt-3 inline-flex h-11 items-center justify-center rounded-full border border-red-300 px-5 font-bold"
        >
          Try again
        </button>
      </div>
    );
  }
  if (!services) return <p role="status" className="mt-8 text-base text-slate-700">Loading services...</p>;
  if (services.length === 0) {
    return <p className="mt-8 text-base text-slate-700">No services can be booked online right now.</p>;
  }

  return (
    <ul className="mt-8 grid gap-4 sm:grid-cols-2">
      {services.map((service) => (
        <li key={service.appointment_type_id}>
          <button
            type="button"
            onClick={() => onChoose(service)}
            className="flex h-full w-full items-center justify-between gap-4 rounded-2xl border border-slate-300 bg-white px-5 py-5 text-left hover:border-[#087b78] hover:bg-[#087b78]/5"
          >
            <span className="min-w-0 break-words text-lg font-bold text-slate-900">{service.appointment_type}</span>
            <span aria-hidden="true" className="text-2xl font-bold text-[#087b78]">›</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function BookingReview({ service, slot, submitting, onConfirm, onChangeTime }: {
  service: AppointmentType;
  slot: string;
  submitting: boolean;
  onConfirm: () => void;
  onChangeTime: () => void;
}) {
  const details = [
    ["Service", service.appointment_type],
    ["Date", formatFullDate(slot)],
    ["Time", formatClinicTime(slot)],
  ];
  return (
    <section aria-label="Booking details" className="mt-8 max-w-xl rounded-3xl border border-slate-200 bg-white p-5 shadow-[0_18px_50px_rgba(24,33,31,0.08)] sm:p-7">
      <dl className="grid gap-5">
        {details.map(([label, value]) => (
          <div key={label}>
            <dt className="text-base text-slate-700">{label}</dt>
            <dd className="mt-1 break-words text-xl font-bold text-slate-900">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-7 grid gap-3 border-t border-slate-200 pt-6">
        <button
          type="button"
          onClick={onConfirm}
          disabled={submitting}
          className="min-h-14 w-full rounded-full bg-[#045a57] px-5 py-3 text-lg font-bold text-white hover:bg-[#034543] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? "Booking..." : "Confirm booking"}
        </button>
        <button
          type="button"
          onClick={onChangeTime}
          disabled={submitting}
          className="min-h-14 w-full rounded-full border border-slate-300 px-5 py-3 text-lg font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
        >
          Change time
        </button>
      </div>
    </section>
  );
}

export default function PatientBookingPage() {
  const [service, setService] = useState<AppointmentType | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState<Appointment | null>(null);

  // A disabled button alone lets a double click send two requests.
  const busy = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  /** Moves focus to the new step's heading, because the button that was pressed is gone. */
  function goTo(next: number) {
    setError("");
    setStep(next);
    window.setTimeout(() => heading.current?.focus());
  }

  async function confirmBooking() {
    if (!service || !slot || busy.current) return;
    busy.current = true;
    setSubmitting(true);
    setError("");
    try {
      const body = await apiRequest<{ appointment: Appointment }>("/appointments", {
        method: "POST",
        body: JSON.stringify({
          appointment_type_id: service.appointment_type_id,
          scheduled_datetime: slot,
        }),
      });
      setSuccess(body.appointment);
    } catch (requestError) {
      setError(requestError instanceof ApiError ? requestError.message : "Unable to create the appointment.");
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  }

  return (
    <PatientShell active="book">
      <div className="mx-auto min-h-[calc(100vh-64px)] max-w-5xl px-5 py-6 sm:px-8 lg:min-h-screen lg:px-12 lg:py-10">
        <header className="hidden items-center justify-between border-b border-slate-200 pb-5 lg:flex">
          <Link href="/patient/dashboard" className="text-sm font-bold text-slate-600">× Cancel</Link>
          <p className="text-xl font-black text-[#087b78]">Dental Clinic UM</p>
          <span className="w-16" />
        </header>
        <header className="flex items-center justify-between lg:hidden">
          <Link href="/patient/dashboard" className="text-sm font-bold text-slate-700">× Cancel</Link>
          <p className="font-black text-[#087b78]">Dental Clinic UM</p>
        </header>

        {success ? (
          <section className="mx-auto mt-10 max-w-xl rounded-3xl border border-emerald-200 bg-white p-7 text-center shadow-[0_18px_50px_rgba(24,33,31,0.08)]" role="status" aria-live="polite">
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-2xl text-emerald-700">✓</span>
            <h1 className="mt-5 text-2xl font-black text-slate-900">Appointment booked</h1>
            <p className="mt-3 text-sm text-slate-600">
              {success.appointment_type.appointment_type} · {success.doctor.full_name}
            </p>
            <p className="mt-2 text-base font-bold text-[#087b78]">
              {formatDate(new Date(success.scheduled_datetime))} · {formatClinicTime(success.scheduled_datetime)}
            </p>
            <Link href="/patient/dashboard" className="mt-6 flex h-12 items-center justify-center rounded-full bg-[#087b78] px-5 text-sm font-black text-white">
              Return to dashboard
            </Link>
          </section>
        ) : (
          <>
            <ol className="mx-auto mt-8 flex max-w-xl items-center" aria-label="Booking progress">
              {STEPS.map((label, index) => (
                <li key={label} aria-current={index === step ? "step" : undefined} className="flex flex-1 items-center">
                  <div className="flex flex-col items-center">
                    <span className={`flex h-9 w-9 items-center justify-center rounded-full text-sm font-black ${index < step ? "bg-[#087b78] text-white" : index === step ? "border-2 border-[#087b78] bg-white text-[#087b78]" : "border border-slate-300 bg-white text-slate-600"}`}>
                      {index < step ? "✓" : index + 1}
                    </span>
                    <span className={`mt-2 text-sm font-bold ${index === step ? "text-slate-900" : "text-slate-600"}`}>{label}</span>
                  </div>
                  {index < 2 ? <span className={`mb-6 h-px flex-1 ${index < step ? "bg-[#087b78]" : "bg-slate-300"}`} /> : null}
                </li>
              ))}
            </ol>

            <div className="mt-8">
              <h1 ref={heading} tabIndex={-1} className="text-3xl font-black tracking-tight text-slate-900 outline-none">
                {TITLES[step]}
              </h1>
              {service && step === 1 ? (
                <div className="mt-2 flex flex-wrap items-center gap-x-4">
                  <p className="min-w-0 break-words text-base text-slate-700">
                    Service: <strong className="font-bold text-slate-900">{service.appointment_type}</strong>
                  </p>
                  <button
                    type="button"
                    onClick={() => goTo(0)}
                    className="min-h-11 text-base font-bold text-[#087b78] underline underline-offset-4"
                  >
                    Change service
                  </button>
                </div>
              ) : null}
            </div>

            {error ? <p role="alert" className="mt-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p> : null}

            {service && slot && step === 2 ? (
              <BookingReview
                service={service}
                slot={slot}
                submitting={submitting}
                onConfirm={() => void confirmBooking()}
                onChangeTime={() => goTo(1)}
              />
            ) : service && step === 1 ? (
              <AppointmentSlotPicker
                target={{ appointment_type_id: service.appointment_type_id }}
                initialSlot={slot ?? undefined}
                onSelect={(scheduledDatetime) => {
                  setSlot(scheduledDatetime);
                  goTo(2);
                }}
              />
            ) : (
              <ServiceList
                onChoose={(next) => {
                  setService(next);
                  goTo(1);
                }}
              />
            )}
          </>
        )}
      </div>
    </PatientShell>
  );
}
