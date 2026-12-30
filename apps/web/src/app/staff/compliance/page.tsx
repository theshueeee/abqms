"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "@/lib/api";
import {
  fetchReview,
  fetchTimeline,
  requestAiSummary,
  submitAction,
  type MediationAction,
  type ReviewItem,
  type ReviewPage,
  type ReviewTab,
  type Timeline,
} from "@/lib/mediation";
import { StaffNavigation } from "../staff-navigation";
import { ReviewPanel } from "./review-panel";
import { ReviewTable } from "./review-table";

// F-19 Suspension Mediation Portal with F-20 suggestions (docs/frontend/pages/staff-compliance.md).

const TABS: { id: ReviewTab; label: string }[] = [
  { id: "all", label: "All" },
  { id: "suggested", label: "Suggested" },
  { id: "flagged", label: "Flagged" },
  { id: "suspended", label: "Suspended" },
  { id: "warned", label: "Warned" },
];

const SUCCESS: Record<MediationAction | "clear", (name: string) => string> = {
  suspend: (name) => `Account suspended: ${name}`,
  warn: (name) => `Warning issued to ${name}`,
  "keep-suspended": (name) => `Suspension kept for ${name}`,
  reinstate: (name) => `Account reinstated: ${name}`,
  flag: (name) => `Account flagged: ${name}`,
  "dismiss-suggestion": (name) => `Suggestion dismissed for ${name}`,
  clear: (name) => `Flag cleared for ${name}`,
};

type UrlState = { tab: ReviewTab; q: string; page: number; patient: string | null };

function readUrl(): UrlState {
  const params = new URLSearchParams(window.location.search);
  const tab = params.get("tab");
  const page = Number(params.get("page"));
  return {
    tab: TABS.some((entry) => entry.id === tab) ? (tab as ReviewTab) : "all",
    q: params.get("q") ?? "",
    page: Number.isInteger(page) && page > 0 ? page : 1,
    patient: params.get("patient"),
  };
}

function writeUrl(state: UrlState): void {
  const params = new URLSearchParams();
  if (state.tab !== "all") params.set("tab", state.tab);
  if (state.q) params.set("q", state.q);
  if (state.page > 1) params.set("page", String(state.page));
  if (state.patient) params.set("patient", state.patient);
  const query = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
}

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.status === 401) {
    window.location.assign("/login");
    return "Your session has expired.";
  }
  return error instanceof ApiError ? error.message : fallback;
}

export default function CompliancePage() {
  const [role, setRole] = useState<"admin" | "guest" | "pending">("pending");
  const [sessionError, setSessionError] = useState("");
  const [tab, setTab] = useState<ReviewTab>("all");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ReviewPage | null>(null);
  const [tableLoading, setTableLoading] = useState(true);
  const [tableError, setTableError] = useState("");

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<Timeline | null>(null);
  const [panelLoading, setPanelLoading] = useState(false);
  const [panelError, setPanelError] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const [summarising, setSummarising] = useState(false);
  const [summaryError, setSummaryError] = useState("");
  const originRef = useRef<HTMLElement | null>(null);
  const tableRequest = useRef(0);
  const panelRequest = useRef(0);
  const summaryRequest = useRef(0);

  // Session gate: nothing loads until the role is confirmed as admin (BR-07).
  useEffect(() => {
    let cancelled = false;
    apiRequest<{ user: { role?: string } }>("/auth/me", { method: "GET" })
      .then((body) => {
        if (cancelled) return;
        if (body.user?.role === "admin") {
          const initial = readUrl();
          setTab(initial.tab);
          setSearch(initial.q);
          setQuery(initial.q.trim().length >= 2 ? initial.q.trim() : "");
          setPage(initial.page);
          setSelectedId(initial.patient);
          setRole("admin");
        } else {
          window.location.assign("/patient/dashboard");
        }
      })
      .catch((error) => {
        if (cancelled) return;
        if (error instanceof ApiError && error.status === 401) {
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

  // FR-MED-04: search starts at 2 trimmed characters, debounced.
  useEffect(() => {
    const handle = window.setTimeout(() => {
      const trimmed = search.trim();
      const next = trimmed.length >= 2 ? trimmed.slice(0, 100) : "";
      if (next !== query) {
        setQuery(next);
        setPage(1);
      }
    }, 300);
    return () => window.clearTimeout(handle);
  }, [search, query]);

  const loadTable = useCallback(async () => {
    const id = ++tableRequest.current;
    setTableLoading(true);
    setTableError("");
    try {
      const body = await fetchReview(tab, query, page);
      if (id === tableRequest.current) setData(body);
    } catch (error) {
      if (id === tableRequest.current) setTableError(messageOf(error, "Unable to load accounts for review."));
    } finally {
      if (id === tableRequest.current) setTableLoading(false);
    }
  }, [tab, query, page]);

  const loadTimeline = useCallback(async (patientId: string) => {
    const id = ++panelRequest.current;
    setPanelLoading(true);
    setPanelError("");
    try {
      const body = await fetchTimeline(patientId);
      if (id === panelRequest.current) setTimeline(body);
    } catch (error) {
      if (id === panelRequest.current) setPanelError(messageOf(error, "Unable to load this patient's timeline."));
    } finally {
      if (id === panelRequest.current) setPanelLoading(false);
    }
  }, []);

  useEffect(() => {
    if (role === "admin") void loadTable();
  }, [role, loadTable]);

  useEffect(() => {
    if (role !== "admin") return;
    writeUrl({ tab, q: query, page, patient: selectedId });
  }, [role, tab, query, page, selectedId]);

  useEffect(() => {
    if (role !== "admin" || !selectedId) return;
    setTimeline(null);
    setMessage("");
    setActionError("");
    summaryRequest.current += 1;
    setSummarising(false);
    setSummaryError("");
    void loadTimeline(selectedId);
  }, [role, selectedId, loadTimeline]);

  const select = useCallback((item: ReviewItem, origin: HTMLElement) => {
    originRef.current = origin;
    setSelectedId(item.patient.patient_id);
  }, []);

  const close = useCallback(() => {
    setSelectedId(null);
    setTimeline(null);
    const origin = originRef.current;
    window.setTimeout(() => origin?.isConnected && origin.focus(), 0);
  }, []);

  // FR-AIR-05: runs only when the admin asks. An answer for a patient who is no longer open is dropped.
  const summarise = useCallback(async () => {
    if (!selectedId) return;
    const id = ++summaryRequest.current;
    setSummarising(true);
    setSummaryError("");
    try {
      const summary = await requestAiSummary(selectedId);
      if (id === summaryRequest.current) setTimeline((current) => (current ? { ...current, ai_summary: summary } : current));
    } catch (error) {
      if (id === summaryRequest.current) setSummaryError(messageOf(error, "The AI summary could not be created."));
    } finally {
      if (id === summaryRequest.current) setSummarising(false);
    }
  }, [selectedId]);

  const act = useCallback(
    async (action: MediationAction, notes: string): Promise<boolean> => {
      if (!timeline) return false;
      const { patient, review_status } = timeline;
      setSaving(true);
      // The action changes what a summary would be based on, so a pending one is dropped.
      summaryRequest.current += 1;
      setSummarising(false);
      setSummaryError("");
      setMessage("");
      setActionError("");
      try {
        await submitAction(patient.patient_id, action, notes, patient.account_status, timeline.ai_summary?.summary_id);
        const kind = action === "reinstate" && review_status === "flagged" ? "clear" : action;
        setMessage(SUCCESS[kind](patient.full_name));
        return true;
      } catch (error) {
        setActionError(messageOf(error, "The action could not be completed."));
        return false;
      } finally {
        setSaving(false);
        // Success and 409 both refetch, so the panel and table show the current state.
        void loadTable();
        void loadTimeline(patient.patient_id);
      }
    },
    [timeline, loadTable, loadTimeline],
  );

  if (role === "pending") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f7f8f6]">
        <p role="status" className="text-sm font-semibold text-slate-600">Checking session...</p>
      </main>
    );
  }

  const counts = data?.counts;
  const ai = data?.ai;
  const total = data?.total ?? 0;
  const pageSize = data?.page_size ?? 10;
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#f7f8f6] lg:pl-60">
      <StaffNavigation active="compliance" />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-5">
        <h1 className="text-2xl font-black tracking-tight text-slate-900 sm:text-3xl">Suspension Mediation Portal</h1>
        <p className="mt-1 text-sm text-slate-600">
          Manage flagged patient accounts, review cancellation patterns, and decide on reinstatement.
        </p>
        {ai && (ai.enabled || ai.decided > 0) ? (
          <p className="mt-1 text-sm text-slate-600">
            {ai.decided === 0
              ? "No AI suggestions reviewed yet"
              : `Admins followed ${ai.followed} of ${ai.decided} AI ${ai.decided === 1 ? "suggestion" : "suggestions"} (${Math.round((ai.followed / ai.decided) * 100)}%)`}
          </p>
        ) : null}

        {sessionError ? (
          <div role="alert" className="mt-5 rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
            <p>{sessionError}</p>
            <button type="button" onClick={() => window.location.reload()} className="mt-3 inline-flex h-10 items-center rounded-full border border-red-300 px-4 font-bold">
              Try again
            </button>
          </div>
        ) : (
          <>
            <div className="mt-6 flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 md:flex-row md:items-center md:justify-between">
              <label className="relative block md:w-80">
                <span className="sr-only">Search patient name or IC</span>
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search patient name or IC..."
                  className="h-10 w-full rounded-xl border border-[#cbd8d4] bg-white px-3 text-base outline-none focus:border-[#087b78] focus:ring-2 focus:ring-[#087b78]/20"
                />
              </label>
              <div role="tablist" aria-label="Review status" className="flex max-w-full gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1">
                {TABS.map((entry) => {
                  const count = counts?.[entry.id];
                  const selected = entry.id === tab;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      aria-label={count === undefined ? entry.label : `${entry.label}, ${count}`}
                      onClick={() => {
                        setTab(entry.id);
                        setPage(1);
                      }}
                      className={`shrink-0 rounded-lg px-3 py-1.5 text-sm font-semibold ${selected ? "bg-white text-slate-900 shadow" : "text-slate-600"}`}
                    >
                      {entry.label}
                      {count === undefined ? null : <span className="ml-1.5 text-xs text-slate-500">{count}</span>}
                    </button>
                  );
                })}
              </div>
            </div>

            <section aria-label="Accounts for review" className="mt-4 overflow-hidden rounded-2xl border border-slate-200 bg-white">
              {tableError ? (
                <div role="alert" className="m-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                  <p>{tableError}</p>
                  <button type="button" onClick={() => void loadTable()} className="mt-3 inline-flex h-9 items-center rounded-full border border-red-300 px-4 font-bold">
                    Try again
                  </button>
                </div>
              ) : (
                <ReviewTable
                  items={data?.items ?? []}
                  loading={tableLoading && !data}
                  tab={tab}
                  query={query}
                  selectedId={selectedId}
                  onSelect={select}
                />
              )}
              <div className="flex flex-col gap-2 border-t border-slate-100 px-5 py-3 text-sm text-slate-600 sm:flex-row sm:items-center sm:justify-between">
                <p>
                  Showing {from} to {to} of {total} entries
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={page <= 1 || tableLoading}
                    onClick={() => setPage((current) => Math.max(1, current - 1))}
                    className="h-9 rounded-full border border-slate-300 px-4 font-semibold disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={to >= total || tableLoading}
                    onClick={() => setPage((current) => current + 1)}
                    className="h-9 rounded-full border border-slate-300 px-4 font-semibold disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            </section>
          </>
        )}
      </main>

      {selectedId ? (
        <ReviewPanel
          timeline={timeline}
          loading={panelLoading && !timeline}
          error={panelError}
          saving={saving}
          message={message}
          actionError={actionError}
          onRetry={() => void loadTimeline(selectedId)}
          onClose={close}
          onAction={act}
          aiEnabled={data?.ai?.enabled ?? false}
          summarising={summarising}
          summaryError={summaryError}
          onSummarise={() => void summarise()}
        />
      ) : null}
    </div>
  );
}
