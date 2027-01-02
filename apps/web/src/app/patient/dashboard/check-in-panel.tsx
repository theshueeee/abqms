"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ApiError, apiRequest } from "@/lib/api";
import { formatClinicTime } from "@/lib/datetime";

export type CheckInResult = {
  /** The visit's status as the server last reported it. */
  status?: string;
  message: string;
  missed: boolean;
};

const primaryClass =
  "inline-flex h-10 items-center justify-center rounded-full bg-[#087b78] px-5 text-sm font-black text-white hover:bg-[#066764] disabled:cursor-not-allowed disabled:opacity-50";

type ErrorBody = { appointment?: { status?: string }; reschedule_required?: boolean } | null;

/** Turns a refusal into what the card shows. The server's message is always kept (FR-CHKIN-02). */
function refusal(error: unknown): CheckInResult {
  if (!(error instanceof ApiError)) return { message: "Unable to check in.", missed: false };
  const body = error.body as ErrorBody;
  return { message: error.message, status: body?.appointment?.status, missed: body?.reschedule_required === true };
}

/**
 * A missed check-in stays a no-show (OQ-24, 2026-12-23); the only way forward is a new booking. Shown
 * after a late check-in attempt, and for a visit the server has already marked no_show.
 */
export function MissedVisitPrompt({ withMessage = false }: { withMessage?: boolean }) {
  return (
    <div data-testid="missed-visit">
      {withMessage && (
        <p className="mb-3 text-sm font-semibold text-slate-700">
          You didn't check in within 15 minutes of your slot, so this visit was recorded as missed.
        </p>
      )}
      <Link href="/patient/book" className={primaryClass}>Book a new time</Link>
    </div>
  );
}

/** Check-in opens 15 minutes before the slot (BR-03); matches the API's CHECKIN_OPENS_BEFORE_MINUTES. */
const OPENS_BEFORE_MS = 15 * 60_000;

/** Today's check-in for one confirmed visit. The server, not this clock, decides the outcome. */
export function CheckInPanel({ appointmentId, scheduled, now, result, onResult }: {
  appointmentId: string;
  scheduled: string;
  now: number;
  result: CheckInResult | null;
  onResult: (result: CheckInResult) => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  // A disabled button alone lets a double click send two requests.
  const busy = useRef(false);

  async function checkIn() {
    if (busy.current) return;
    busy.current = true;
    setSubmitting(true);
    try {
      await apiRequest(`/appointments/${appointmentId}/checkin`, { method: "POST" });
      onResult({ status: "checked_in", message: "You're checked in.", missed: false });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        window.location.assign("/login");
        return;
      }
      onResult(refusal(error));
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  }

  const opensAt = new Date(scheduled).getTime() - OPENS_BEFORE_MS;
  const notOpen = now < opensAt;
  const open = !result || (!result.missed && (result.status === undefined || result.status === "confirmed"));

  return (
    <div className="mt-4 border-t border-slate-100 pt-4">
      {result && (
        <p role="status" className="mb-3 text-sm font-semibold text-slate-700">{result.message}</p>
      )}
      {result?.status === "checked_in" && (
        <Link href="/patient/queue" className={primaryClass}>View live queue</Link>
      )}
      {result?.missed && <MissedVisitPrompt />}
      {open && (notOpen ? (
        <p className="text-sm text-slate-700">Check-in opens at {formatClinicTime(new Date(opensAt).toISOString())}</p>
      ) : (
        <button type="button" onClick={() => void checkIn()} disabled={submitting} className={primaryClass}>
          {submitting ? "Checking in..." : "Check in"}
        </button>
      ))}
    </div>
  );
}
