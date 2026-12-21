"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "@/lib/api";
import {
  actionOf,
  AUDIT_MODULES,
  AUDIT_ROLES,
  formatAuditTimestamp,
  listAuditLogs,
  moduleLabel,
  pageItems,
  type AuditEntry,
  type AuditFilters,
  type AuditPage,
} from "@/lib/audit";
import { StaffNavigation } from "../staff-navigation";

// F-15 System Audit Logs (docs/features/F-15-audit-logging.md). Read-only, admin only (BR-07).

const INITIAL_FILTERS: AuditFilters = { date: "", actorType: "", module: "", page: 1 };

function ActionBadge({ event }: { event: string }) {
  const { label, tone } = actionOf(event);
  if (tone === "created") {
    return <span className="inline-flex rounded-md bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">{label}</span>;
  }
  if (tone === "override") {
    return <span className="inline-flex rounded-md bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-700">{label}</span>;
  }
  return <span className="text-sm text-slate-800">{label}</span>;
}

function actorLabel(entry: AuditEntry): string {
  if (entry.actor_type === "system") return "System";
  return entry.actor_name ?? "Removed account";
}

function Details({ entry }: { entry: AuditEntry }) {
  const details = Object.entries(entry.details ?? {});
  return (
    <dl className="grid gap-x-6 gap-y-1 text-xs text-slate-600 sm:grid-cols-[max-content_1fr]">
      <dt className="font-semibold text-slate-500">Request</dt>
      <dd className="break-all font-mono">{entry.action} {entry.resource}</dd>
      <dt className="font-semibold text-slate-500">Actor type</dt>
      <dd>{entry.actor_type}</dd>
      {details.map(([key, value]) => (
        <Fragment key={key}>
          <dt className="font-semibold text-slate-500">{key}</dt>
          <dd className="break-all font-mono">{value === null ? "—" : String(value)}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

const selectClass =
  "h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/20";

export default function AuditLogsPage() {
  const [role, setRole] = useState<"admin" | "guest" | "pending">("pending");
  const [sessionError, setSessionError] = useState("");
  const [filters, setFilters] = useState<AuditFilters>(INITIAL_FILTERS);
  const [data, setData] = useState<AuditPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const latestRequest = useRef(0);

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

  const load = useCallback(async (current: AuditFilters) => {
    const requestId = ++latestRequest.current;
    setLoading(true);
    setError("");
    try {
      const page = await listAuditLogs(current);
      if (requestId === latestRequest.current) setData(page);
    } catch (requestError) {
      if (requestId !== latestRequest.current) return;
      if (requestError instanceof ApiError && requestError.status === 401) {
        window.location.assign("/login");
        return;
      }
      // Old rows would no longer match the filters, so they are not left beside the error.
      setData(null);
      setError(requestError instanceof ApiError ? requestError.message : "Unable to load audit logs.");
    } finally {
      if (requestId === latestRequest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (role === "admin") void load(filters);
  }, [role, filters, load]);

  function changeFilter(change: Partial<Omit<AuditFilters, "page">>) {
    setExpanded(null);
    setFilters((current) => ({ ...current, ...change, page: 1 }));
  }

  function goTo(page: number) {
    setExpanded(null);
    setFilters((current) => ({ ...current, page }));
  }

  if (role === "pending") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f7f8f6]">
        <p role="status" className="text-sm font-semibold text-slate-600">Checking session...</p>
      </main>
    );
  }

  const entries = data?.entries ?? [];
  const total = data?.total ?? 0;
  const pageSize = data?.page_size ?? 20;
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  const from = entries.length === 0 ? 0 : (filters.page - 1) * pageSize + 1;
  // Counts the rows actually shown, so a short last page reads correctly.
  const to = entries.length === 0 ? 0 : from + entries.length - 1;

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#f7f8f6] lg:pl-60">
      <StaffNavigation active="audit" />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-5">
        {sessionError ? (
          <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
            <p>{sessionError}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-3 inline-flex h-10 items-center rounded-full border border-red-300 bg-white px-5 font-bold"
            >
              Try again
            </button>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h1 className="text-2xl font-black tracking-tight text-slate-900 sm:text-3xl">System Audit Logs</h1>
                <p className="mt-1 max-w-md text-sm text-slate-600">
                  Review system activities, user actions, and administrative overrides.
                </p>
              </div>
              <div
                role="group"
                aria-label="Audit log filters"
                className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:flex-row sm:flex-wrap sm:items-center"
              >
                <label className="sr-only" htmlFor="audit-date">Date</label>
                <input
                  id="audit-date"
                  type="date"
                  value={filters.date}
                  onChange={(event) => changeFilter({ date: event.target.value })}
                  className={selectClass}
                />
                <label className="sr-only" htmlFor="audit-role">Role</label>
                <select
                  id="audit-role"
                  value={filters.actorType}
                  onChange={(event) => changeFilter({ actorType: event.target.value as AuditFilters["actorType"] })}
                  className={selectClass}
                >
                  <option value="">All Roles</option>
                  {AUDIT_ROLES.map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.label}</option>
                  ))}
                </select>
                <label className="sr-only" htmlFor="audit-module">Module</label>
                <select
                  id="audit-module"
                  value={filters.module}
                  onChange={(event) => changeFilter({ module: event.target.value as AuditFilters["module"] })}
                  className={selectClass}
                >
                  <option value="">All Modules</option>
                  {AUDIT_MODULES.map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.label}</option>
                  ))}
                </select>
              </div>
            </div>

            <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" aria-busy={loading}>
              {error ? (
                <div role="alert" className="m-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                  <p>{error}</p>
                  <button
                    type="button"
                    onClick={() => void load(filters)}
                    className="mt-3 inline-flex h-9 items-center rounded-full border border-red-300 bg-white px-4 font-bold"
                  >
                    Try again
                  </button>
                </div>
              ) : null}

              {/* Desktop table */}
              <div className="hidden md:block">
                <table className="w-full table-fixed text-left">
                  <thead className="bg-[#f2f6f3] text-xs font-semibold text-slate-600">
                    <tr>
                      <th scope="col" className="w-[22%] px-5 py-3">Timestamp</th>
                      <th scope="col" className="w-[20%] px-5 py-3">User</th>
                      <th scope="col" className="w-[18%] px-5 py-3">Action</th>
                      <th scope="col" className="w-[20%] px-5 py-3">Module</th>
                      <th scope="col" className="w-[20%] px-5 py-3">IP Address</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {entries.map((entry) => {
                      const isOpen = expanded === entry.log_id;
                      return (
                        <Fragment key={entry.log_id}>
                          <tr
                            className="cursor-pointer text-sm hover:bg-slate-50"
                            onClick={() => setExpanded(isOpen ? null : entry.log_id)}
                          >
                            <td className="px-5 py-3.5 tabular-nums text-slate-600">{formatAuditTimestamp(entry.created_at)}</td>
                            <td className="truncate px-5 py-3.5 font-medium text-slate-900">
                              <button
                                type="button"
                                aria-expanded={isOpen}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setExpanded(isOpen ? null : entry.log_id);
                                }}
                                className="truncate text-left hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-700"
                              >
                                {actorLabel(entry)}
                              </button>
                            </td>
                            <td className="px-5 py-3.5"><ActionBadge event={entry.event} /></td>
                            <td className="px-5 py-3.5 text-slate-700">{moduleLabel(entry.module)}</td>
                            <td className="px-5 py-3.5 font-mono text-xs text-slate-600">{entry.ip_address ?? "—"}</td>
                          </tr>
                          {isOpen ? (
                            <tr className="bg-slate-50">
                              <td colSpan={5} className="px-5 py-3"><Details entry={entry} /></td>
                            </tr>
                          ) : null}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile cards */}
              <ul className="divide-y divide-slate-100 md:hidden">
                {entries.map((entry) => {
                  const isOpen = expanded === entry.log_id;
                  return (
                    <li key={entry.log_id} className="p-4">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setExpanded(isOpen ? null : entry.log_id)}
                        className="w-full text-left"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <p className="font-semibold text-slate-900">{actorLabel(entry)}</p>
                          <ActionBadge event={entry.event} />
                        </div>
                        <p className="mt-1 text-sm text-slate-700">{moduleLabel(entry.module)}</p>
                        <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-500">
                          <span className="tabular-nums">{formatAuditTimestamp(entry.created_at)}</span>
                          <span className="font-mono">{entry.ip_address ?? "—"}</span>
                        </p>
                      </button>
                      {isOpen ? <div className="mt-3 rounded-lg bg-slate-50 p-3"><Details entry={entry} /></div> : null}
                    </li>
                  );
                })}
              </ul>

              {loading && entries.length === 0 ? (
                <p role="status" className="px-5 py-10 text-center text-sm text-slate-500">Loading audit logs…</p>
              ) : null}
              {!loading && !error && entries.length === 0 ? (
                <p className="px-5 py-10 text-center text-sm text-slate-500">No audit entries match these filters.</p>
              ) : null}

              <div className="flex flex-col gap-3 border-t border-slate-100 bg-[#f7f9f8] px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-slate-600" aria-live="polite">
                  Showing {from} to {to} of {total} entries
                </p>
                <nav aria-label="Audit log pages" className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Previous page"
                    disabled={filters.page <= 1 || loading}
                    onClick={() => goTo(filters.page - 1)}
                    className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 disabled:opacity-40"
                  >
                    ‹
                  </button>
                  {pageItems(filters.page, lastPage).map((item, index) =>
                    item === null ? (
                      <span key={`gap-${index}`} className="px-1 text-sm text-slate-500">…</span>
                    ) : (
                      <button
                        key={item}
                        type="button"
                        aria-current={item === filters.page ? "page" : undefined}
                        disabled={loading}
                        onClick={() => goTo(item)}
                        className={`flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-xs font-bold ${
                          item === filters.page
                            ? "bg-teal-800 text-white"
                            : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {item}
                      </button>
                    ),
                  )}
                  <button
                    type="button"
                    aria-label="Next page"
                    disabled={filters.page >= lastPage || loading}
                    onClick={() => goTo(filters.page + 1)}
                    className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 disabled:opacity-40"
                  >
                    ›
                  </button>
                </nav>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
