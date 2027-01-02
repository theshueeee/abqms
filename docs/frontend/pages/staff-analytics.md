---
id: FRONTEND-STAFF-ANALYTICS
title: Staff — Admin Analytics (Operations Overview)
status: implemented
parent: docs/frontend/_overview.md
related: [features/F-13-analytics.md, api/analytics.md]
last_verified: 2026-12-22
---

# Staff — Admin Analytics (Operations Overview)

## Figma reference

- Screenshot reference: `docs/frontend/staff-analytics-prototype.png` ("Admin Analytics / Operations
  Overview", supplied 2026-12-22). No Figma node has been inspected.
- Deliberate departures from the screenshot:
  - The sidebar keeps the existing staff navigation, with a new **Reports** item after Schedule. The
    screenshot's search bar, notification bell, profile icon, Dashboard and Appointments items and the
    **Emergency Entry** button are not built.
  - The subtitle is "Metrics for the selected operational day." The screenshot says "Real-time", but the
    page does not poll.
  - **Today** opens a date picker. The screenshot shows only a button.
  - **Patient Category** (Public / Staff / Student) becomes **Visits by doctor**. Patients have no category
    field.
  - **Daily Patient Volume** draws both Total and No-shows. The screenshot shows only the No-shows line.
    Saturday and Sunday are added only when that week has weekend visits.
  - **Peak Hours Heatmap** covers 8am – 5pm (9 columns), not 8am – 12pm, so afternoon bookings are counted.
    Saturday and Sunday rows are added only when they have data.
  - A new **Emergency overrides** card sits below the heatmap (`FR-AN-07`).
  - **Export Report** prints the page (print to PDF). There is no file download.

## Application mapping

- Route: `/staff/reports`
- Role: Admin only. Patient sessions are redirected to `/patient/dashboard` and requests with no session
  go to `/login` (`BR-07`). The API enforces the same rule.
- Owning feature: `F-13`
- Entry: the **Reports** item in the staff navigation
- Data: one call, `GET /analytics/dashboard?date=YYYY-MM-DD`, on open and whenever the date changes.

## Layout and components

### Desktop (≥ 768px)

- **Header:** a small "Admin Analytics" label, the title "Operations Overview" and the subtitle. On the
  right: a date button (calendar icon; "Today" when D is today, otherwise the date, e.g. "Wed 13 Feb
  2030") that opens a native date input (latest choice: today), a **Back to today** link when another
  day is shown, and **Export Report** (filled teal; disabled while loading or after an error).
- **KPI row** (4 tiles):
  - **Today's Walk-ins** (the title says "Walk-ins" plus the date when D isn't today): the count, then
    "+12% from avg" / "−8% from avg" (teal up / slate down arrow), or "No baseline yet" when
    `delta_pct` is null. A thin bar along the bottom, filled to `count ÷ max(count, baseline)`.
  - **No-Show Rate:** `8.3%`, then "Above target 5%" (amber, warning icon, amber bar) or "Within target 5%"
    (teal), with the fraction "1 of 12 due bookings" as small text.
  - **Avg. Wait Time:** `22 min`, then "−3m from yesterday" (the comparison day is named as "from Mon 11
    Feb" when it isn't the day before D). Shows "—" with "No patients called" when `minutes` is null, and no
    comparison line when `delta_minutes` is null.
  - **Suggested Reviews:** the count in red with "Action required" and a **Review** pill linking to
    `/staff/compliance`; with 0, a slate "0" and "No action needed", without the pill.
- **Row 2:** **Daily Patient Volume** (wide; a legend reading Total (teal solid) and No-shows (amber dashed); x =
  weekday short names, D's weekday in bold teal; y from 0) beside a right-hand column of two cards:
  - **Visits by doctor:** a donut with the week's total in the centre and a legend listing each doctor with
    count and share; doctors beyond the 5th are grouped as "Others".
  - **Cancel vs Reschedule:** two lines over W1–W4 (Cancel teal solid, Reschedule grey dashed), with a
    legend and the x labels W1…W4, each with a tooltip giving the week's Monday.
- **Peak Hours Heatmap (8am – 5pm):** a table. The first column is Day (Monday…), then 9 hour columns
  ("8:00 – 9:00 AM" … "4:00 – 5:00 PM"). Each cell shows its number and is shaded on a 5-step teal scale
  relative to `max` (0 is the palest step), with white text on the two darkest steps. A Low → High legend
  sits in the card header. The caption names the window ("21 Jan – 17 Feb 2030").
- **Emergency overrides:** a table of Staff, Overrides and Last override (date), sorted as the API returns
  it, captioned with the window. With none: "No emergency overrides in this period."

### Mobile (< 768px)

- The header actions wrap under the title.
- KPI tiles in a 2 × 2 grid; the charts stack at full width.
- The heatmap scrolls sideways, with the Day column fixed.
- Overrides become cards (name, count, last date).

## States and behavior

- **Loading:** grey skeletons in the shape of each card until the first response arrives. When the date
  changes, the current figures stay visible, dimmed, until the new response arrives.
- **Empty period:** every panel renders zeroed (KPIs at 0 / 0.0% / "—"), and the volume card shows "No visits
  in this period" over a flat chart.
- **Error:** an alert showing the API message, with **Try again**; no stale figures are shown beside it.
- **Implementation:** `apps/web/src/app/staff/reports/` (`page.tsx`, `kpi-tiles.tsx`, `charts.tsx` with
  Recharts, `tables.tsx`) and `apps/web/src/lib/analytics.ts`. Line colours were checked with the dataviz
  palette validator: teal `#0a8f7f` and amber `#f2a600`; the donut uses teal, orange, blue, yellow and violet in
  that fixed order, plus grey for Others. The brand's darker `#0f5b52` is kept for the heatmap's top step.
- **Accessibility:** each chart has an `aria-label` summary and a visually hidden table holding the same
  numbers; the heatmap's numbers are always printed, so colour is never the only signal.
- **Print (`Export Report`):** calls `window.print()`. The print stylesheet hides the navigation, the date
  button and Export, prints "Operations Overview — <date>" as the heading, sets A4 landscape, gives the
  charts fixed widths and avoids breaking a card across pages.

## Tests

`cypress/e2e/f13-analytics-ui.cy.ts` (API mocked), covering:

- KPI tiles: deltas, amber vs teal target, "—" wait, suggested 0 vs > 0 and the Review link
- changing the date sends `?date=` and re-renders
- the charts' accessible tables (volume, donut, cancel vs reschedule)
- heatmap values, Day column and legend
- the overrides card and its empty state
- the empty-period and error states, with retry
- the patient redirect
- the mobile layout
- Export calls `window.print` (stubbed)

`cypress/e2e/f13-analytics-e2e.cy.ts` (unmocked) seeds activity through the API and checks the figures.
