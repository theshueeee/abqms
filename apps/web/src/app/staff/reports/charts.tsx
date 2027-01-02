"use client";

import { CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { SERIES, doctorSlices, formatDay, weekdayShort, type Dashboard } from "@/lib/analytics";

// Charts render client-side only (the page is a client component). `printWidth` swaps the responsive
// container for a fixed width while printing, because a responsive chart keeps its screen size.

function Frame({ printWidth, height, children }: { printWidth?: number; height: number; children: React.ReactElement }) {
  if (printWidth) return <div style={{ width: printWidth, height }}>{children}</div>;
  return (
    <ResponsiveContainer width="100%" height={height}>
      {children}
    </ResponsiveContainer>
  );
}

/** Chart text matches text-xs: 14px on screen, and the compact size on the printed report. */
const chartFont = (printWidth?: number) => (printWidth ? 12 : 14);
const axisTick = (printWidth?: number) => ({ fill: "#64748b", fontSize: chartFont(printWidth) });
const tooltipStyle = { borderRadius: 12, borderColor: "#e2e8f0", fontSize: 14 };

/** A visually hidden table with the chart's numbers, for screen readers (the chart is aria-hidden). */
function DataTable({ caption, head, rows }: { caption: string; head: string[]; rows: (string | number)[][] }) {
  // Tables ignore sr-only's 1px width, so the wrapper is what is hidden.
  return (
    <div className="sr-only">
    <table>
      <caption>{caption}</caption>
      <thead>
        <tr>{head.map((cell) => <th key={cell} scope="col">{cell}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={String(row[0])}>
            {row.map((cell, index) => (index === 0 ? <th key={index} scope="row">{cell}</th> : <td key={index}>{cell}</td>))}
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}

export function VolumeChart({ data, printWidth }: { data: Dashboard; printWidth?: number }) {
  const points = data.daily_volume.map((day) => ({ ...day, label: weekdayShort(day.weekday) }));
  const empty = points.every((day) => day.total === 0);
  const selected = weekdayShort(data.daily_volume.find((day) => day.date === data.date)?.weekday ?? 0);
  return (
    <section data-testid="volume-chart" className="report-card rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="text-lg font-black text-slate-900">Daily Patient Volume</h2>
      <p className="text-xs text-slate-500">Week of {formatDay(data.week.start)}</p>
      <div className="relative mt-3" aria-hidden="true">
        <Frame printWidth={printWidth} height={240}>
          <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: -16 }}>
            <CartesianGrid stroke="#eef2f1" vertical={false} />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={{ stroke: "#e2e8f0" }}
              tick={(props: { x: number; y: number; payload: { value: string } }) => (
                <text x={props.x} y={props.y + 14} textAnchor="middle" fontSize={chartFont(printWidth)} fontWeight={props.payload.value === selected ? 800 : 500} fill={props.payload.value === selected ? "#0f5b52" : "#64748b"}>
                  {props.payload.value}
                </text>
              )}
            />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={axisTick(printWidth)} />
            <Tooltip contentStyle={tooltipStyle} />
            <Legend verticalAlign="top" align="right" iconType="plainline" wrapperStyle={printWidth ? { fontSize: 12, top: -36 } : { fontSize: 14, paddingBottom: 8 }} />
            <Line name="Total" type="monotone" dataKey="total" stroke={SERIES.total} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, fill: "#fff" }} activeDot={{ r: 5 }} isAnimationActive={!printWidth} />
            <Line name="No-shows" type="monotone" dataKey="no_shows" stroke={SERIES.noShows} strokeWidth={2} strokeDasharray="6 4" dot={{ r: 4, strokeWidth: 2, fill: "#fff" }} activeDot={{ r: 5 }} isAnimationActive={!printWidth} />
          </LineChart>
        </Frame>
        {empty ? <p className="absolute inset-0 flex items-center justify-center text-sm font-semibold text-slate-500">No visits in this period</p> : null}
      </div>
      <DataTable
        caption="Daily patient volume"
        head={["Day", "Total", "Booked", "Walk-in", "No-shows"]}
        rows={data.daily_volume.map((day) => [formatDay(day.date), day.total, day.online, day.walk_in, day.no_shows])}
      />
    </section>
  );
}

export function DoctorDonut({ data, printWidth }: { data: Dashboard; printWidth?: number }) {
  const slices = doctorSlices(data.visits_by_doctor.doctors);
  const total = data.visits_by_doctor.total;
  const share = (visits: number) => (total === 0 ? 0 : Math.round((visits / total) * 100));
  return (
    <section data-testid="doctor-donut" className="report-card rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="text-lg font-black text-slate-900">Visits by doctor</h2>
      <div className="mt-2 flex flex-col items-center gap-3 sm:flex-row lg:flex-col">
        <div className="relative h-32 w-32 shrink-0" aria-hidden="true">
          <PieChart width={128} height={128}>
            <Pie
              data={slices.length ? slices : [{ key: "none", name: "None", visits: 1, color: "#eef2f1" }]}
              dataKey="visits"
              nameKey="name"
              innerRadius={42}
              outerRadius={60}
              paddingAngle={slices.length > 1 ? 2 : 0}
              stroke="#fff"
              strokeWidth={2}
              isAnimationActive={!printWidth}
            >
              {(slices.length ? slices : [{ key: "none", color: "#eef2f1" }]).map((slice) => <Cell key={slice.key} fill={slice.color} />)}
            </Pie>
            {slices.length ? <Tooltip contentStyle={tooltipStyle} /> : null}
          </PieChart>
          <p className="absolute inset-0 flex items-center justify-center text-xl font-black text-slate-900">{total}</p>
        </div>
        {slices.length ? (
          <ul className="w-full min-w-0 space-y-1 text-xs text-slate-700">
            {slices.map((slice) => (
              <li key={slice.key} className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: slice.color }} aria-hidden="true" />
                <span className="truncate">{slice.name}</span>
                <span className="ml-auto whitespace-nowrap pl-2 font-semibold tabular-nums">{slice.visits} ({share(slice.visits)}%)</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-slate-500">No visits this week</p>
        )}
      </div>
      <DataTable caption="Visits by doctor this week" head={["Doctor", "Visits"]} rows={slices.map((slice) => [slice.name, slice.visits])} />
    </section>
  );
}

export function CancelRescheduleChart({ data, printWidth }: { data: Dashboard; printWidth?: number }) {
  const points = data.cancel_vs_reschedule.map((week, index) => ({ ...week, label: `W${index + 1}` }));
  return (
    <section data-testid="cancel-chart" className="report-card rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="text-lg font-black text-slate-900">Cancel vs Reschedule</h2>
      <div className="mt-2" aria-hidden="true">
        <Frame printWidth={printWidth ? 300 : undefined} height={printWidth ? 150 : 170}>
          <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: printWidth ? -24 : -18 }}>
            <CartesianGrid stroke="#eef2f1" vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "#e2e8f0" }} tick={axisTick(printWidth)} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={axisTick(printWidth)} />
            <Tooltip contentStyle={tooltipStyle} labelFormatter={(label, payload) => `${label} · week of ${payload?.[0] ? formatDay(payload[0].payload.week_start, false) : ""}`} />
            <Legend iconType="plainline" wrapperStyle={{ fontSize: printWidth ? 11 : 14 }} />
            <Line name="Cancel" type="monotone" dataKey="cancellations" stroke={SERIES.cancel} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, fill: "#fff" }} isAnimationActive={!printWidth} />
            <Line name="Reschedule" type="monotone" dataKey="reschedules" stroke={SERIES.reschedule} strokeWidth={2} strokeDasharray="6 4" dot={{ r: 4, strokeWidth: 2, fill: "#fff" }} isAnimationActive={!printWidth} />
          </LineChart>
        </Frame>
      </div>
      <DataTable
        caption="Cancellations and reschedules per week"
        head={["Week", "Cancellations", "Reschedules"]}
        rows={points.map((week) => [`${week.label} (from ${formatDay(week.week_start)})`, week.cancellations, week.reschedules])}
      />
    </section>
  );
}
