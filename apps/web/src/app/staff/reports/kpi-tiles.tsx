import Link from "next/link";
import { clinicToday, formatDay, waitComparison, type Dashboard } from "@/lib/analytics";

function Tile({ title, testId, children, bar }: { title: string; testId: string; children: React.ReactNode; bar?: { fill: number; color: string } }) {
  return (
    <section data-testid={testId} className="kpi-tile relative flex min-h-[8.5rem] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="text-sm font-semibold text-slate-700">{title}</h2>
      <div className="mt-3 flex flex-1 flex-col justify-between gap-2">{children}</div>
      {bar ? (
        <div className="absolute inset-x-0 bottom-0 h-1 bg-slate-100" aria-hidden="true">
          <div className="h-full" style={{ width: `${Math.round(bar.fill * 100)}%`, backgroundColor: bar.color }} />
        </div>
      ) : null}
    </section>
  );
}

const big = "text-3xl font-black tracking-tight text-slate-900 sm:text-4xl";

export function KpiTiles({ data }: { data: Dashboard }) {
  const { walk_ins: walkIns, no_show: noShow, avg_wait: wait, suggested_accounts: suggested } = data.kpis;
  const isToday = data.date === clinicToday();
  const aboveTarget = noShow.rate > noShow.target;
  const walkInFill = walkIns.count === 0 ? 0 : walkIns.count / Math.max(walkIns.count, walkIns.baseline_avg);

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Tile title={isToday ? "Today's Walk-ins" : `Walk-ins, ${formatDay(data.date, false)}`} testId="kpi-walk-ins" bar={{ fill: walkInFill, color: "#0a8f7f" }}>
        <p className={big}>{walkIns.count}</p>
        <p className="text-xs font-semibold text-slate-600">
          {walkIns.delta_pct === null ? (
            "No baseline yet"
          ) : (
            <span className={walkIns.delta_pct >= 0 ? "text-teal-800" : "text-slate-600"}>
              <span aria-hidden="true">{walkIns.delta_pct >= 0 ? "↗ " : "↘ "}</span>
              {walkIns.delta_pct >= 0 ? "+" : "−"}{Math.abs(walkIns.delta_pct)}% from avg
            </span>
          )}
        </p>
      </Tile>

      <Tile title="No-Show Rate" testId="kpi-no-show" bar={{ fill: Math.min(1, noShow.rate / 100), color: aboveTarget ? "#f2a600" : "#0a8f7f" }}>
        <p className={big}>{noShow.rate.toFixed(1)}%</p>
        <div>
          <p className={`text-xs font-bold ${aboveTarget ? "text-amber-700" : "text-teal-800"}`} data-testid="no-show-target">
            <span aria-hidden="true">{aboveTarget ? "⚠ " : "✓ "}</span>
            {aboveTarget ? "Above" : "Within"} target {noShow.target}%
          </p>
          <p className="text-[11px] text-slate-500">{noShow.no_shows} of {noShow.due} due bookings</p>
        </div>
      </Tile>

      <Tile title="Avg. Wait Time" testId="kpi-wait">
        <p className={big}>{wait.minutes === null ? "—" : `${wait.minutes} min`}</p>
        <p className="text-xs font-semibold text-slate-600">
          {wait.minutes === null
            ? "No patients called"
            : wait.compare_date !== null && wait.delta_minutes !== null
              ? waitComparison(data.date, wait.compare_date, wait.delta_minutes)
              : "No earlier day to compare"}
        </p>
      </Tile>

      <Tile title="Suggested Reviews" testId="kpi-suggested">
        <p className={`${big} ${suggested.count > 0 ? "!text-red-700" : ""}`}>{suggested.count}</p>
        {suggested.count > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-red-700"><span aria-hidden="true">! </span>Action required</p>
            <Link href="/staff/compliance" className="rounded-full print:hidden border border-red-200 px-2.5 py-0.5 text-xs font-bold text-red-700 hover:bg-red-50">
              Review
            </Link>
          </div>
        ) : (
          <p className="text-xs font-semibold text-slate-600">No action needed</p>
        )}
      </Tile>
    </div>
  );
}
