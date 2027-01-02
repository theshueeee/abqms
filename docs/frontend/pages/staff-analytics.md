---
id: FRONTEND-STAFF-ANALYTICS
title: Staff — Admin Analytics (Operations Overview)
status: implemented
parent: docs/frontend/_overview.md
related: [features/F-13-analytics.md, api/analytics.md]
last_verified: 2027-01-03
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
  - The **Avg. Wait Time** and **Flagged Accounts** tiles and the **Peak Hours Heatmap** are not shown
    (removed 2027-01-03, with the later Emergency overrides card, to keep the page focused).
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
- **KPI row** (2 tiles):
  - **Today's Walk-ins** (the title says "Walk-ins" plus the date when D isn't today): the count, then
    "+12% from avg" / "−8% from avg" (teal up / slate down arrow), or "No baseline yet" when
    `delta_pct` is null. A thin bar along the bottom, filled to `count ÷ max(count, baseline)`.
  - **No-Show Rate:** `8.3%`, then "Above target 5%" (amber, warning icon, amber bar) or "Within target 5%"
    (teal), with the fraction "1 of 12 due bookings" as small text.
- **Row 2:** **Daily Patient Volume** (wide; a legend reading Total (teal solid) and No-shows (amber dashed); x =
  weekday short names, D's weekday in bold teal; y from 0) beside a right-hand column of two cards:
  - **Visits by doctor:** a donut with the week's total in the centre and a legend listing each doctor with
    count and share; doctors beyond the 5th are grouped as "Others".
  - **Cancel vs Reschedule:** two lines over W1–W4 (Cancel teal solid, Reschedule grey dashed), with a
    legend and the x labels W1…W4, each with a tooltip giving the week's Monday.

### Mobile (< 768px)

- The header actions wrap under the title.
- The two KPI tiles sit side by side; the charts stack at full width.

## States and behavior

- **Loading:** grey skeletons in the shape of each card until the first response arrives. When the date
  changes, the current figures stay visible, dimmed, until the new response arrives.
- **Empty period:** every panel renders zeroed (KPIs at 0 / 0.0%), and the volume card shows "No visits
  in this period" over a flat chart.
- **Error:** an alert showing the API message, with **Try again**; no stale figures are shown beside it.
- **Implementation:** `apps/web/src/app/staff/reports/` (`page.tsx`, `kpi-tiles.tsx`, `charts.tsx` with
  Recharts) and `apps/web/src/lib/analytics.ts`. Line colours were checked with the dataviz
  palette validator: teal `#0a8f7f` and amber `#f2a600`; the donut uses teal, orange, blue, yellow and violet in
  that fixed order, plus grey for Others.
- **Accessibility:** each chart has an `aria-label` summary and a visually hidden table holding the same
  numbers.
- **Print (`Export Report`):** calls `window.print()`. The print stylesheet hides the navigation, the date
  button and Export, prints "Operations Overview — <date>" as the heading, sets A4 landscape, gives the
  charts fixed widths and avoids breaking a card across pages.

## Tests

`cypress/e2e/f13-analytics-ui.cy.ts` (API mocked), covering:

- KPI tiles: deltas, amber vs teal target
- changing the date sends `?date=` and re-renders
- the charts' accessible tables (volume, donut, cancel vs reschedule)
- the empty-period and error states, with retry
- the patient redirect
- the mobile layout
- Export calls `window.print` (stubbed)

`cypress/e2e/f13-analytics-e2e.cy.ts` (unmocked) seeds activity through the API and checks the figures.
