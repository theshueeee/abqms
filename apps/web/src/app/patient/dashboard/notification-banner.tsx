"use client";

// F-14 (FR-NOTIF-12/13): asks the patient to turn on notifications on this device, or on an iPhone or
// iPad first to add the portal to the home screen. Dismissing it hides it until the browser tab closes;
// the bell in the dashboard header opens it again.
import { useEffect, useState } from "react";
import { ApiError } from "@/lib/api";
import { getPushState, PushState, turnOffPush, turnOnPush } from "@/lib/push";

const DISMISSED_KEY = "dq-notifications-dismissed";

export function NotificationBanner({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [state, setState] = useState<PushState | null>(null);
  const [stateOnLoad, setStateOnLoad] = useState<PushState | null>(null);
  const [dismissed, setDismissed] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setDismissed(window.sessionStorage.getItem(DISMISSED_KEY) === "1");
    let cancelled = false;
    getPushState()
      .then((next) => {
        if (cancelled) return;
        setState(next);
        setStateOnLoad(next);
      })
      // No answer from the API: say nothing rather than offer something that may not work.
      .catch(() => { if (!cancelled) setState("server-off"); });
    return () => { cancelled = true; };
  }, []);

  if (state === null || state === "server-off") return null;
  const asked = open || !dismissed;
  // Unprompted, the banner only appears when there is something the patient can do.
  if (!asked || (!open && (stateOnLoad === "on" || state === "unsupported"))) return null;

  function dismiss() {
    window.sessionStorage.setItem(DISMISSED_KEY, "1");
    setDismissed(true);
    onClose();
  }

  async function change(action: () => Promise<PushState>) {
    setBusy(true);
    setError("");
    try {
      setState(await action());
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : "Notifications could not be changed on this device. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby="notifications-heading"
      className="mt-6 rounded-2xl border border-[#087b78]/30 bg-[#e8f4f3] p-5 text-slate-800"
    >
      <div className="flex items-start justify-between gap-4">
        <h2 id="notifications-heading" className="text-base font-black text-slate-900">
          {state === "on" ? "Notifications are on" : "Get booking confirmations and reminders"}
        </h2>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Close notification settings"
          className="-m-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-600 hover:bg-white/70"
        >
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>

      {state === "off" ? (
        <>
          <p className="mt-2 text-sm leading-6">
            Turn on notifications to get your booking confirmation, and a reminder the day before your visit.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => change(turnOnPush)}
            className="mt-4 h-11 rounded-full bg-[#087b78] px-5 text-sm font-bold text-white hover:bg-[#066764] disabled:opacity-60"
          >
            {busy ? "Turning on..." : "Turn on notifications"}
          </button>
        </>
      ) : null}

      {state === "needs-install" ? (
        <>
          <p className="mt-2 text-sm leading-6">
            On iPhone and iPad, notifications work once the portal is on your home screen:
          </p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm leading-6">
            <li>Tap the <strong>Share</strong> button in Safari.</li>
            <li>Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
            <li>Open <strong>DentaQueue</strong> from your home screen, sign in, and turn on notifications here.</li>
          </ol>
        </>
      ) : null}

      {state === "denied" ? (
        <p className="mt-2 text-sm leading-6">
          Notifications are blocked for this site. To get confirmations and reminders, allow notifications for
          this site in your browser settings, then reload this page.
        </p>
      ) : null}

      {state === "unsupported" ? (
        <p className="mt-2 text-sm leading-6">
          This browser can&apos;t show notifications from the portal. Your bookings still appear here on your dashboard.
        </p>
      ) : null}

      {state === "on" ? (
        <>
          <p className="mt-2 text-sm leading-6">
            This device gets your booking confirmations and day-before reminders.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => change(turnOffPush)}
            className="mt-4 h-11 rounded-full border border-slate-300 bg-white px-5 text-sm font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
          >
            {busy ? "Turning off..." : "Turn off on this device"}
          </button>
        </>
      ) : null}

      {error ? <p role="alert" className="mt-3 text-sm font-semibold text-red-700">{error}</p> : null}
    </section>
  );
}
