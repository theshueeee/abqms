"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "@/lib/api";
import { clinicToday, formatDay, getDashboard, type Dashboard } from "@/lib/analytics";
import { StaffNavigation } from "../staff-navigation";
import { CancelRescheduleChart, DoctorDonut, VolumeChart } from "./charts";
import { KpiTiles } from "./kpi-tiles";
import { OverridesCard, PeakHeatmap } from "./tables";

// F-13 Admin Analytics / Operations Overview (docs/frontend/pages/staff-analytics.md). Admin only (BR-07).

const PRINT_VOLUME_WIDTH = 620;

function Skeleton() {
  return (
    <div data-testid="reports-loading" role="status" aria-label="Loading analytics" className="mt-6 space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((key) => <div key={key} className="h-[8.5rem] animate-pulse rounded-2xl bg-slate-200/70" />)}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="h-72 animate-pulse rounded-2xl bg-slate-200/70 lg:col-span-2" />
        <div className="h-72 animate-pulse rounded-2xl bg-slate-200/70" />
      </div>
      <div className="h-64 animate-pulse rounded-2xl bg-slate-200/70" />
    </div>
  );
}

export default function ReportsPage() {
  const [role, setRole] = useState<"admin" | "guest" | "pending">("pending");
  const [sessionError, setSessionError] = useState("");
  const [date, setDate] = useState(() => clinicToday());
  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [printing, setPrinting] = useState(false);
  const latestRequest = useRef(0);
  const dateInput = useRef<HTMLInputElement>(null);

  // Session gate: nothing loads until the role is confirmed as admin (BR-07).
  useEffect(() => {
    let cancelled = false;
    apiRequest<{ user: { role?: string } }>("/auth/me", { method: "GET" })
      .then((body) => {
        if (cancelled) return;
        if (body.user?.role === "admin") setRole("admin");
        else window.location.assign("/patient/dashboard");
      })
      .catch((requestError) => {
        if (cancelled) return;
        if (requestError instanceof ApiError && requestError.status === 401) {
          window.location.assign("/login");
        } else {
          setRole("guest");
          setSessionError("Unable to verify your session.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(async (day: string) => {
    const requestId = ++latestRequest.current;
    setLoading(true);
    setError("");
    try {
      const body = await getDashboard(day);
      if (requestId === latestRequest.current) setData(body);
    } catch (requestError) {
      if (requestId !== latestRequest.current) return;
      if (requestError instanceof ApiError && requestError.status === 401) {
        window.location.assign("/login");
        return;
      }
      // Figures for another date would be misleading beside the error, so they are cleared.
      setData(null);
      setError(requestError instanceof ApiError ? requestError.message : "Unable to load analytics.");
    } finally {
      if (requestId === latestRequest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (role === "admin") void load(date);
  }, [role, date, load]);

  // Export Report: render the charts at a fixed width, print, then restore the responsive layout.
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener("afterprint", done);
    const frame = window.requestAnimationFrame(() => window.requestAnimationFrame(() => window.print()));
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("afterprint", done);
    };
  }, [printing]);

  function openDatePicker() {
    const input = dateInput.current;
    if (!input) return;
    try {
      input.showPicker();
    } catch {
      input.focus();
    }
  }

  if (role === "pending") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f7f8f6]">
        <p role="status" className="text-sm font-semibold text-slate-600">Checking session...</p>
      </main>
    );
  }

  const isToday = date === clinicToday();
  const printWidth = printing ? PRINT_VOLUME_WIDTH : undefined;

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#f7f8f6] lg:pl-60 print:bg-white print:pl-0">
      <StaffNavigation active="reports" />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-5 print:max-w-none print:p-0">
        {sessionError ? (
          <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
            <p>{sessionError}</p>
            <button type="button" onClick={() => window.location.reload()} className="mt-3 inline-flex h-10 items-center rounded-full border border-red-300 bg-white px-5 font-bold">
              Try again
            </button>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-sm font-bold text-teal-800 print:hidden">Admin Analytics</p>
                <h1 className="mt-1 text-2xl font-black tracking-tight text-slate-900 sm:text-3xl">
                  Operations Overview<span className="hidden print:inline"> — {formatDay(date)}</span>
                </h1>
                <p className="mt-1 text-sm text-slate-600 print:hidden">Metrics for the selected operational day.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 print:hidden">
                <label htmlFor="report-date" className="sr-only">Operational day</label>
                <input
                  ref={dateInput}
                  id="report-date"
                  type="date"
                  value={date}
                  max={clinicToday()}
                  onChange={(event) => {
                    if (event.target.value) setDate(event.target.value);
                  }}
                  className="sr-only"
                />
                <button
                  type="button"
                  data-testid="report-date-button"
                  onClick={openDatePicker}
                  className="inline-flex h-10 items-center gap-2 rounded-full border border-slate-300 bg-white px-4 text-sm font-bold text-slate-800 hover:bg-slate-50"
                >
                  <span aria-hidden="true">📅</span>
                  {isToday ? "Today" : formatDay(date)}
                </button>
                {!isToday ? (
                  <button type="button" onClick={() => setDate(clinicToday())} className="h-10 rounded-full px-3 text-sm font-semibold text-teal-800 hover:bg-teal-50">
                    Back to today
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setPrinting(true)}
                  disabled={!data || loading}
                  className="inline-flex h-10 items-center gap-2 rounded-full bg-teal-800 px-4 text-sm font-bold text-white hover:bg-teal-900 disabled:opacity-60"
                >
                  <span aria-hidden="true">⤓</span> Export Report
                </button>
              </div>
            </div>

            {error ? (
              <div role="alert" className="mt-6 rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
                <p>{error}</p>
                <button type="button" onClick={() => void load(date)} className="mt-3 inline-flex h-10 items-center rounded-full border border-red-300 bg-white px-5 font-bold">
                  Try again
                </button>
              </div>
            ) : !data ? (
              <Skeleton />
            ) : (
              <div
                data-testid="reports-body"
                aria-busy={loading}
                className={`mt-6 space-y-4 transition-opacity ${loading ? "opacity-60" : ""}`}
              >
                <KpiTiles data={data} />
                <div className="grid gap-4 lg:grid-cols-3">
                  <div className="lg:col-span-2 print:break-inside-avoid">
                    <VolumeChart data={data} printWidth={printWidth} />
                  </div>
                  <div className="space-y-4 print:break-inside-avoid">
                    <DoctorDonut data={data} printWidth={printWidth} />
                    <CancelRescheduleChart data={data} printWidth={printWidth} />
                  </div>
                </div>
                <div className="print:break-inside-avoid">
                  <PeakHeatmap data={data} />
                </div>
                <div className="print:break-inside-avoid">
                  <OverridesCard data={data} />
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
