---
id: F-19
title: Suspension Mediation Portal
spec_status: complete
delivery_status: shipped
blocked_by: []
parent: docs/SPEC.md
related: [api/accounts.md, api/appointments.md, data-model/moderation.md, data-model/scheduling.md, frontend/pages/staff-compliance.md, features/F-12-flagging-and-suspension.md, features/F-14-notifications.md]
rules: [BR-02, BR-06, BR-07]
depends_on: [F-06, F-12]
last_verified: 2026-12-21
---

# F-19 — Suspension Mediation Portal

> **Changed by `F-25` (2027-01-03):** flags, warnings, Keep Suspended, Clear flag and notes are removed. See `features/F-25-simpler-account-review.md`.

## Purpose

Replace the two-list Account review page with one portal. In it an admin sees every flagged,
suspended or warned patient with their name and IC number, reads each patient's incident history, and
decides: reinstate, issue a warning, keep suspended, or suspend.

## In scope

- Redesigning `/staff/compliance` into the portal: a searchable, filterable, paginated table plus a
  review panel.
- Per-patient behaviour signals: late cancellations, no-shows and reschedules.
- An incident timeline for each patient.
- Three new review actions: **Issue Warning**, **Keep Suspended** and **Clear flag**.
- Notes on every review action.
- Recording when an appointment was cancelled (`Appointment.cancelled_at`), so a late cancellation can
  be recognised.

## Out of scope

- **Escalate to Management** (decision 2). There is no management role (`OQ-26`).
- New automatic triggers. `BR-02` stays the only automatic flag, and late cancellations and no-shows
  are shown to the reviewer but never flag on their own (`OQ-10`).
- Automatic suspension by the system. The screenshot's "System Auto-Action: Account Suspended" event
  becomes "Flagged automatically", because the system only ever flags.
- Analytics on moderation outcomes (`F-13`).
- Sending the warning notification itself, which is owned by `F-14`.

## Decisions (2026-12-21)

1. **Issue Warning restores access.** The account returns to `active`, the warning is recorded in the
   patient's history, and a warning notification is sent through `F-14`. A warned patient is listed under
   **Warned** for 90 days, and any later flag shows earlier warnings in the timeline.
2. **No Escalate to Management.** The button is not built.
3. **Late cancellation means fewer than 24 hours before the slot.** A new nullable
   `Appointment.cancelled_at` is set on every cancellation. Older cancellations have no timestamp, so
   they count as plain cancellations and are never late.
4. **The portal replaces `/staff/compliance`.** The route and the "Account review" nav item stay.
   The old two-list layout is removed. `GET /accounts/flagged` and `GET /accounts/suspended` stay for
   compatibility, but the page no longer uses them.

## Requirements

### Portal table

| ID | Requirement | API |
|---|---|---|
| `FR-MED-01` | `/staff/compliance` and every route below are admin only. A patient session gets `403` from the API and is redirected by the page (`BR-07`). | all |
| `FR-MED-02` | Tabs are **All**, **Flagged**, **Suspended** and **Warned**, each with a count. **All** is the union of the other three. | `GET /accounts/review` |
| `FR-MED-03` | Each row shows: an initial avatar and name; IC number (`last_known_id_number`, or "—"); the strongest signal (Flags / Issues); and the last action with date and actor ("System" or the admin's name). | same |
| `FR-MED-04` | Search is case-insensitive and matches name or IC number. It starts at 2 trimmed characters and combines with the active tab. | same |
| `FR-MED-05` | Results show 10 per page, newest activity first, with "Showing X to Y of Z entries" and previous/next controls. | same |
| `FR-MED-06` | Signals are counted over the last 90 days: late cancellations (decision 3), no-shows (`status = no_show`) and reschedules (`RescheduleLog`). The Flags / Issues cell shows the highest non-zero count, with late cancellations ranked first and no-shows before reschedules when counts tie. | same |

### Review panel

| ID | Requirement | API |
|---|---|---|
| `FR-MED-07` | Selecting a row opens the review panel. Its header shows name, IC number, phone and a status chip (Flagged, Suspended, Warned or Active). | `GET /accounts/:id/timeline` |
| `FR-MED-08` | The incident timeline lists moderation events (flagged, suspended, warned, reinstated, kept suspended, with notes and actor) and the last 90 days of late cancellations, no-shows and reschedules, newest first. A cancellation shows the service, the doctor, the reason, and how long before the slot it was made. | same |
| `FR-MED-09` | A **Mediation Notes** box goes with whichever action is pressed. Notes are required for **Issue Warning**, **Keep Suspended** and **Suspend**, and optional for **Reinstate** and **Clear flag**. | all actions |
| `FR-MED-10` | The actions depend on status. Flagged: **Suspend**, **Issue Warning**, **Clear flag**. Suspended: **Reinstate Account**, **Issue Warning**, **Keep Suspended**. Warned and active: none (timeline only). | — |

### Review actions

| ID | Requirement | API |
|---|---|---|
| `FR-MED-11` | **Issue Warning** on a flagged or suspended account sets the latest open record's `outcome = warned`, records the reviewer, time and notes, sets `account_status = active`, and clears `suspension_reason`. Any other status returns `409`. | `PATCH /accounts/:id/warn` |
| `FR-MED-12` | **Issue Warning** sends one warning notification to the patient through `F-14` once the warning has committed (no delivery table to queue into, `OQ-12`). The notification uses a fixed template and never includes the admin's notes. | → `F-14` (`FR-NOTIF-15`) |
| `FR-MED-13` | **Keep Suspended** on a suspended account writes a `ModerationAction` (`kept_suspended`) with the notes and changes nothing else. A non-suspended account returns `409`. | `PATCH /accounts/:id/keep-suspended` |
| `FR-MED-14` | **Clear flag** on a flagged account sets the pending record's `outcome = reinstated` and `account_status = active`, recording reviewer, time and optional notes. | `PATCH /accounts/:id/reinstate` |
| `FR-MED-15` | **Reinstate** also accepts optional `admin_notes` (`FR-MOD-05`), and **Suspend** keeps its `F-12` contract. | `PATCH /accounts/:id/reinstate`, `/suspend` |
| `FR-MED-16` | Every review action writes one `ModerationAction` row (the timeline's source) and an audit row (`BR-06`). An action and its `ModerationAction` commit together. | all actions |
| `FR-MED-17` | Two admins acting on the same patient at once cannot both succeed. The second gets `409 { error: "Account changed. Reload and try again." }`. | all actions |

### Cancellation time

| ID | Requirement | API |
|---|---|---|
| `FR-MED-18` | Every cancellation (patient, staff, or the `FR-CHKIN-03` decline path) sets `Appointment.cancelled_at` to the commit time. Decline-path cancellations are never counted as late, because the visit was already a no-show. The decline path was removed on 2026-12-23 (`OQ-25` reversed); its earlier cancellations are still classified this way. | `PATCH /appointments/:id/cancel` |

## Acceptance criteria

1. **Given** a patient session, **when** `GET /accounts/review` is called, **then** the response is
   `403`.
2. **Given** 3 flagged, 2 suspended and 1 warned patient, **then** the tabs read All 6, Flagged 3,
   Suspended 2, Warned 1.
3. **Given** a search for "8802", **then** only patients whose name or IC contains "8802" are listed,
   within the active tab.
4. **Given** a patient without an IC, **then** the IC column shows "—".
5. **Given** 4 late cancellations and 2 reschedules in 90 days, **then** Flags / Issues reads
   "4 late cancellations".
6. **Given** an appointment at 15:00 cancelled at 14:45 the same day, **then** the timeline shows it as
   a late cancellation "cancelled 15 mins prior" with its reason.
7. **Given** an appointment cancelled 2 days before, **then** it is not counted as late.
8. **Given** a suspended patient, **when** an admin issues a warning with notes, **then** the account is
   `active`, the record outcome is `warned`, a `ModerationAction` and an audit row exist, one warning
   email is queued, and the patient appears under Warned.
9. **Given** a suspended patient, **when** an admin presses Keep Suspended with notes, **then** the
   account stays suspended and the timeline gains a "Kept suspended" event with the notes.
10. **Given** a flagged patient, **when** an admin clears the flag, **then** the account is `active` and
    leaves the Flagged tab.
11. **Given** Issue Warning with empty notes, **then** the panel shows "Enter notes before issuing a
    warning" and nothing is sent.
12. **Given** two admins warn the same patient at once, **then** exactly one succeeds and the other gets
    `409`.
13. **Given** a patient warned 91 days ago with no newer record, **then** they are not in the Warned
    tab.

## Test plan

| Level | What | Fixtures |
|---|---|---|
| Unit | status ↔ outcome mapping including `warned ⇒ active` | none |
| Unit | late-cancellation rule at the 24-hour boundary, null `cancelled_at`, decline path excluded | none |
| Integration | `GET /accounts/review`: tabs and counts, search on name and IC, pagination, signal counts over 90 days, Warned 90-day window, patient `403` | `moderation-mix` |
| Integration | `GET /accounts/:id/timeline`: event order and contents, no `password_hash` | `moderation-mix` |
| Integration | warn, keep-suspended, clear flag and reinstate with notes: state, `ModerationAction`, audit, `409` on wrong status, concurrent `409` | `staff-admin`, `patient-suspended`, `patient-flagged` |
| Integration | warning notification sent once, without the notes (`notifications.integration.test.ts`) | `push-stub` |
| Integration | `cancelled_at` set on patient and staff cancels; cancelling a `no_show` refused | `patient-booker` |
| Cypress | portal: tabs, search, pagination, empty, loading, error with **Try again**, review panel, status-dependent actions, notes validation, mobile 390px | `f19-mediation-ui.cy.ts` |
| End to end | unmocked: breach `BR-02` → flagged → suspend → keep suspended → warn → patient can book | `f19-mediation-e2e.cy.ts` |

## Implementation notes (2026-12-21)

- Code: `apps/api/src/accounts/review.ts` (table and timeline), `apps/api/src/accounts/actions.ts`
  (the four review actions), `apps/api/src/moderation/signals.ts` (late-cancellation rule) and
  `apps/web/src/app/staff/compliance/`. Migration `20261221000000_f19_mediation`.
- **Late cancellation in code:** `cancelled_at` is less than 24 hours before the slot and no later than the
  end of the check-in window (slot + 15 minutes, `BR-03`). A cancellation made after the window closed
  counts as a no-show. This is how the decline path is excluded (decision 3): it only applies once the
  visit is already a no-show, so no audit lookup is needed.
- **FR-MED-17:** the panel sends `expected_status` (the status it loaded). A different status inside the
  lock returns `409 "Account changed. Reload and try again."`.
- An action resolves every open record of the current state (all pending records when flagged, all
  suspended records when suspended), so a patient flagged several times is not left with stray pending
  records.
- Each action's timestamp is kept strictly after the patient's previous action, so the latest action is
  well defined even when two land in the same millisecond (or under a frozen test clock).
- `cancelled_at`, `reviewed_at` and the action time use the clinic clock (`CLINIC_MOCK_NOW` in tests).
  `RescheduleLog.rescheduled_at` now does too: it used the database clock, so under a mocked clock the
  `BR-02` window and the 90-day signals never counted real reschedules.
- The Issue Warning confirmation says the warning is recorded and access is restored. Since `F-14`
  (2026-12-25) it also says the patient gets a notification if they have notifications turned on.
- Search also matches the IC number with dashes removed ("88021410" finds "880214-10-5345").
- Tests: `test/moderation-signals.test.ts`, `test/mediation.integration.test.ts` (runs on its own because
  the tab counts cover the whole database), `cypress/e2e/f19-mediation-ui.cy.ts` and
  `cypress/e2e/f19-mediation-e2e.cy.ts`. `f12-compliance-ui.cy.ts` is retired.

## Open questions

None. `FR-MED-12` (the warning notification) is delivered by `F-14` (2026-12-25).

## Commit scope

`feat(F-19): suspension mediation portal with warnings and incident timeline`
