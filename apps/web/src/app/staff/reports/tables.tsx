import { HEAT_STEPS, formatDay, formatRange, heatStep, hourLabel, weekdayLong, type Dashboard } from "@/lib/analytics";

export function PeakHeatmap({ data }: { data: Dashboard }) {
  const { hours, max, rows } = data.peak_hours;
  return (
    <section data-testid="peak-heatmap" className="report-card rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">Peak Hours Heatmap (8am – 5pm)</h2>
          <p className="text-xs text-slate-500">Arrivals, {formatRange(data.window.start, data.window.end)}</p>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-500" aria-hidden="true" data-testid="heat-legend">
          <span>Low</span>
          <span className="h-2 w-24 rounded-full" style={{ background: `linear-gradient(to right, ${HEAT_STEPS[0]}, ${HEAT_STEPS[4]})` }} />
          <span>High</span>
        </div>
      </div>
      <div className="mt-3 overflow-x-auto pb-2">
        <table className="w-full min-w-[50rem] border-separate border-spacing-1 px-3 text-sm">
          <caption className="sr-only">
            Patient arrivals by weekday and hour, {formatRange(data.window.start, data.window.end)}. Highest cell: {max}.
          </caption>
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 bg-white px-2 py-2 text-left text-xs font-semibold text-slate-500">Day</th>
              {hours.map((hour) => (
                <th key={hour} scope="col" className="whitespace-nowrap px-1 py-2 text-center text-xs font-semibold text-slate-500">
                  {hourLabel(hour)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.weekday}>
                <th scope="row" className="sticky left-0 bg-white px-2 py-1 text-left text-sm font-semibold text-slate-800">
                  {weekdayLong(row.weekday)}
                </th>
                {row.counts.map((count, index) => {
                  const step = heatStep(count, max);
                  return (
                    <td
                      key={hours[index]}
                      data-step={step}
                      className={`h-9 rounded-md text-center font-semibold tabular-nums ${step >= 3 ? "text-white" : "text-slate-800"}`}
                      style={{ backgroundColor: HEAT_STEPS[step] }}
                      title={`${weekdayLong(row.weekday)}, ${hourLabel(hours[index])}: ${count}`}
                    >
                      {count}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function OverridesCard({ data }: { data: Dashboard }) {
  const caption = `Emergency overrides, ${formatRange(data.window.start, data.window.end)}`;
  return (
    <section data-testid="overrides-card" className="report-card rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="text-base font-bold text-slate-900">Emergency overrides</h2>
      <p className="text-xs text-slate-500">{formatRange(data.window.start, data.window.end)} · per staff member</p>
      {data.overrides.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">No emergency overrides in this period.</p>
      ) : (
        <>
          <table className="mt-3 hidden w-full text-sm md:table">
            <caption className="sr-only">{caption}</caption>
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs font-semibold text-slate-500">
                <th scope="col" className="py-2">Staff</th>
                <th scope="col" className="py-2 text-right">Overrides</th>
                <th scope="col" className="py-2 text-right">Last override</th>
              </tr>
            </thead>
            <tbody>
              {data.overrides.map((row) => (
                <tr key={row.staff_id} className="border-b border-slate-100 last:border-0">
                  <td className="py-2 font-semibold text-slate-800">{row.name}</td>
                  <td className="py-2 text-right tabular-nums text-slate-800">{row.count}</td>
                  <td className="py-2 text-right text-slate-600">{formatDay(row.last_override_date)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="mt-3 space-y-2 md:hidden" aria-label={caption}>
            {data.overrides.map((row) => (
              <li key={row.staff_id} className="rounded-xl border border-slate-200 p-3 text-sm">
                <p className="font-semibold text-slate-800">{row.name}</p>
                <p className="text-slate-600">{row.count} override{row.count === 1 ? "" : "s"} · last {formatDay(row.last_override_date)}</p>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
