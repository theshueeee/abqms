---
id: F-13
title: Analytics Dashboard
spec_status: complete
delivery_status: shipped
blocked_by: []
parent: docs/SPEC.md
related: [api/analytics.md, frontend/pages/staff-analytics.md, requirements/non-functional.md, features/F-12-flagging-and-suspension.md, features/F-19-suspension-mediation-portal.md]
rules: [BR-05, BR-07]
depends_on: [F-04, F-05, F-07, F-09, F-10, F-12]
last_verified: 2026-12-22
---

# F-13 — Analytics Dashboard

> **Changed by `F-25` (2027-01-03):** the dashboard tile counts suggested accounts, not flagged ones. See `features/F-25-simpler-account-review.md`.

## Purpose

Show the clinic's admins how one operational day went and how the last few weeks compare: walk-ins,
no-show rate, waiting time, daily volume, peak arrival hours, cancellations, reschedules, and who uses
emergency overrides.

## In scope

- One admin-only aggregation endpoint (`GET /analytics/dashboard`).
- The **Reports** page at `/staff/reports`, built from the supplied screenshot
  (`frontend/pages/staff-analytics.md`).
- Print to PDF as the export.

## Out of scope

- Live queue surfaces (`F-08`, `F-09`). The dashboard does not poll.
- Compliance decisions (`F-12`, `F-19`). The dashboard only counts flagged accounts and links to them.
- Server-side export files (CSV/PDF endpoints) and caching.
- A patient category (public/staff/student). No such field exists, so the screenshot's donut shows visits
  by doctor instead.
- Marking appointments `no_show`. The dashboard only reads the status, which `F-05` sets (`OQ-24`).

## Definitions (`OQ-17`, decided 2026-12-22)

All dates are clinic-local calendar days in `Asia/Kuala_Lumpur` (UTC+8, `OQ-14`). A **clinic week** runs
Monday to Sunday. Ranges include both their first and last day.

| Term | Definition |
|---|---|
| Day **D** | The `date` query parameter. Defaults to today on the clinic clock. |
| Week | The clinic week that contains D. |
| Window | The 4 clinic weeks ending with D's week (28 days, from the Monday 3 weeks before D's Monday to D's Sunday). |
| Visit | An `Appointment` whose `status` is not `cancelled`. Its day is the clinic day of `scheduled_datetime`. `booking_channel` gives the channel: `online` (booked, PM) or `walk_in`. |
| Due booking | An `online` appointment with status `completed`, `checked_in` or `no_show`. |
| Arrival | A `QueueTicket`. Its arrival instant is `coalesce(arrived_at, created_at)`. |

| Figure | Formula |
|---|---|
| Walk-ins (KPI) | Visits on D with `booking_channel = walk_in`. Baseline = the mean of the same count on the 4 previous same weekdays (D−7, D−14, D−21, D−28), days with none counting as 0, rounded to 1 dp. `delta_pct = round((count − baseline) / baseline × 100)`; `null` when the baseline is 0. |
| No-show rate (KPI) | `no_show ÷ due bookings` for appointments on D, × 100, rounded half-up to 1 dp. `0.0` when there are no due bookings. Walk-ins never count. Target = **5.0%** (a fixed constant). |
| Average wait (KPI) | The mean of `called_at − arrival instant` over tickets with `queue_date = D` and `called_at` set. Negative values count as 0; the result is rounded to whole minutes. `null` when no ticket on D was called. The comparison day is the most recent day before D with at least one called ticket (searched back at most 28 days); `delta_minutes = minutes − compare_minutes`. |
| Flagged accounts (KPI) | Patients with `account_status = flagged`, counted at request time (not tied to D). |
| Daily volume | For each day of the week: `total` visits, split into `online` and `walk_in`, plus `no_shows` (appointments with `status = no_show`). Monday to Friday always appear; Saturday and Sunday appear only when that day has at least one visit. |
| Visits by doctor | Visits in the week, grouped by doctor, most first (ties broken by name). Doctors with no visits are left out. |
| Cancel vs reschedule | For each of the 4 weeks in the window, oldest first: `cancellations` = appointments whose `cancelled_at` falls in that week (cancelled by a patient or by staff); `reschedules` = `RescheduleLog` rows whose `rescheduled_at` falls in that week. |
| Peak hours | Arrivals in the window, counted by weekday × clinic hour of the arrival instant, for the hours 08 to 16 (that is, 08:00–16:59). Arrivals outside those hours are left out. Each cell is a sum over the 4 weeks. Monday to Friday rows always appear; Saturday and Sunday rows appear only when they contain at least one counted arrival. `max` is the largest cell. |
| Emergency overrides | Tickets with `is_emergency_override = true` and `queue_date` in the window, grouped by `override_by_staff_id`, with the staff name, count and the latest `queue_date` among them (`last_override_date`; tickets keep no override timestamp of their own). Sorted by count desc, then name. |

**Where `no_show` comes from (`OQ-24`, decided 2026-12-23).** `F-05` sweeps every `pending` or `confirmed`
booking more than 15 minutes past its slot to `no_show` (`FR-CHKIN-07`), within about a minute of the
check-in window closing. A booking whose slot is less than 15 minutes old is still `confirmed` and is not
yet a due booking, so today's rate can lag the clock by up to that window.

## Requirements

| ID | Requirement | API |
|---|---|---|
| `FR-AN-01` | Traffic: daily visit volume for the week, split by channel, as defined above | `GET /analytics/dashboard` |
| `FR-AN-02` | No-show rate for D against the 5% target, as defined above | same |
| `FR-AN-03` | Peak hours: weekday × hour (08–16) arrival counts over the window | same |
| `FR-AN-04` | An optional `date` parameter (default: clinic today) anchors D, the week and the window; invalid dates return `400` | same |
| `FR-AN-05` | Aggregates only: no patient name, IC, contact detail or patient id in the response | same |
| `FR-AN-06` | Visits per doctor for the week (replaces cap utilisation: `BR-01` was removed by `OQ-15`) | same |
| `FR-AN-07` | Emergency-override counts per staff member over the window, as an abuse signal (`BR-05`, `FR-OVR-05`, `FR-MOD-09`) | same |
| `FR-AN-08` | Only admins may read analytics (`BR-07`): `401` without a session, `403` for a patient | same |
| `FR-AN-09` | Walk-ins against their baseline, average wait against the comparison day, and the flagged-account count | same |
| `FR-AN-10` | Weekly cancellations and reschedules over the window | same |
| `FR-AN-11` | The Reports page shows every figure, lets the admin pick D, and prints to a one-page PDF | `/staff/reports` |

## Acceptance criteria

1. **Given** a seeded day with 4 due bookings of which 1 is a no-show, plus walk-ins, **when** the dashboard
   is requested for that day, **then** the no-show rate is `25.0` and walk-ins don't affect it.
2. **Given** a date with no activity anywhere in the window, **when** the dashboard is requested, **then** the
   response is `200`, all counts are 0, the rate is `0.0`, the wait is `null`, there are exactly 4 weeks and
   5 weekday rows of 9 hours each.
3. **Given** walk-ins and bookings on the same day, **when** volume is reported, **then** `total` = `online` +
   `walk_in` and cancelled appointments are left out.
4. **Given** arrivals at 07:59, 08:00, 16:59 and 17:00 clinic time, **when** peak hours are reported, **then**
   only 08:00 (hour 8) and 16:59 (hour 16) are counted.
5. **Given** appointments on the first and last day of the window, and on the days just outside it, **when**
   the dashboard is requested, **then** only the ones inside are counted.
6. **Given** two staff members with 2 and 1 overrides in the window, **when** the dashboard is requested,
   **then** overrides lists them in that order with those counts.
7. **Given** a patient session, **when** analytics is requested, **then** the response is `403`; without a
   session it is `401`.
8. **Given** any response, **when** inspected, **then** no patient name, IC, email, phone or patient id
   appears.
9. **Given** an admin on `/staff/reports`, **when** they choose another date, **then** every panel reloads for
   that date; **when** they press **Export Report**, **then** the browser print dialog opens.

## Test plan

| Level | What | Fixtures |
|---|---|---|
| Unit | date bounds (day, week, window, baseline days), rounding, delta %, hour bucketing, zero-filling, weekend-row inclusion (`analytics-metrics.test.ts`) | none |
| Integration | each figure against hand-computed values; window and week boundaries; the UTC/local hour boundary; empty payload; default date on a mocked clock; `400` for bad dates (`analytics.integration.test.ts`) | `analytics-seed` |
| Security | `401`/`403`; payload PII scan; route in the access-control sweep | `patient-booker` |
| UI (mocked) | tiles and their states, date change, charts' accessible tables, heatmap, overrides, empty/error, patient redirect, mobile, print (`f13-analytics-ui.cy.ts`) | intercepts |
| E2E | seed real activity through the API and check the dashboard numbers (`f13-analytics-e2e.cy.ts`) | API |

## Open questions

`OQ-17` closed for F-13 · `OQ-22` F-13 note recorded · `OQ-24` decided 2026-12-23 (no-show sweep, `F-05`).

## Commit scope

`feat(F-13): analytics dashboard with KPIs, volume, peak hours and overrides`
