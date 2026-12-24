---
id: F-18
title: Staff Schedule Calendar
spec_status: complete
delivery_status: shipped
blocked_by: []
parent: docs/SPEC.md
related: [api/appointments.md, api/auth.md, api/timeblocks.md, data-model/scheduling.md, frontend/pages/staff-schedule.md, features/F-04-appointment-types-and-booking.md, features/F-11-timeblock-management.md]
rules: [BR-04, BR-06, BR-07, BR-08]
depends_on: [F-04, F-11, F-17]
last_verified: 2026-12-21
---

# F-18 — Staff Schedule Calendar

## Purpose

Give admins one afternoon calendar showing every doctor's appointments and time off for a day. From
it they can book an appointment for a patient and block a doctor's time. Doctors never use the system
(`BR-08`), so the admin does this for them.

## In scope

- The `/staff/schedule` page: a doctor × PM-slot grid for one clinic day, with date navigation.
- Staff booking for a registered patient: patient search, service, doctor and slot.
- Blocking time from the calendar with the existing time-off dialog and API (`F-11`).
- Two new admin-only routes: `GET /appointments/schedule` and `GET /patients/search`.

## Out of scope

- Follow-up booking chained to a completed visit (`F-16`, built on top of this feature). The screenshot's
  "Book Follow-up" title is renamed "Book Appointment" (decision 1).
- Rescheduling, cancelling or checking in from the calendar. Appointment cards are read-only here.
- The AM walk-in queue. It stays in `F-09`; the calendar only links to it (`BR-04`).
- Doctor specialty, photos and a manually set status (decision 2).
- Booking for an unregistered person (`OQ-04`).
- Drag-and-drop moving or resizing.
- The screenshot's Dashboard, Appointments and Reports nav items and its Emergency Entry button. They
  belong to other features (`F-13`, `F-10`) or do not exist yet.

## Decisions (2026-12-21)

1. **General booking, not follow-up.** Staff book any open PM slot for any registered, non-suspended
   patient. Follow-up linkage stays in `F-16`.
2. **Doctor rows show only the name and a derived status.** Each row has an initials avatar and the
   doctor's `full_name`. On today's date the status reads **Away** while an active time block covers
   the current clinic time, and **Available** otherwise. Other dates show no status. No schema change.
3. **Patient search uses existing fields.** It matches name, email, phone and last-known ID number
   (MyKad/Passport). There is no MRN.
4. **Block Time reuses the `F-11` time-off dialog.** Clicking an empty cell pre-fills the doctor and
   time, and any range is allowed (all day, multi-day, outside PM).
5. **`booking_channel` stays `online`** for staff bookings, so no migration is needed. The audit row
   records who made the booking (`FR-SBOOK-08`). A separate channel or a `booked_by_staff_id` column
   can come later if analytics needs it (`F-13`).

## Requirements

### Calendar view

| ID | Requirement | API |
|---|---|---|
| `FR-SCHED-01` | `/staff/schedule` is admin-only. A patient session is redirected to the patient portal, and the API refuses with `403` (`BR-07`). The staff navigation gains a **Schedule** item. | `GET /appointments/schedule` |
| `FR-SCHED-02` | The page opens on today in `Asia/Kuala_Lumpur`. Previous, next and **Today** controls change the date, and the date is kept in the URL as `?date=YYYY-MM-DD`. | same |
| `FR-SCHED-03` | Each active doctor is a row, sorted by name. Deleted doctors are left out. Columns are the 30-minute PM slots 12:00–16:30 (`BR-04`). | same |
| `FR-SCHED-04` | Appointments with status `pending`, `confirmed`, `checked_in`, `completed` or `no_show` show as cards spanning their service duration. A card shows the status, patient name, service and time range. `cancelled` appointments are hidden. | same |
| `FR-SCHED-05` | Active time blocks that overlap the PM window show as grey bars clipped to the grid, labelled with `block_reason`. | same |
| `FR-SCHED-06` | Each doctor row shows the derived status from decision 2. | same |
| `FR-SCHED-07` | A **Morning Queue View** link in the header opens `/staff/queue`. | — |
| `FR-SCHED-08` | Slots that have already started, and every slot on a past date, are read-only. Their cards and blocks can still be opened. | — |
| `FR-SCHED-09` | The grid refreshes after every booking or block action. It also polls every 30 seconds while the tab is visible and reloads when the tab regains focus. | same |

### Staff booking

| ID | Requirement | API |
|---|---|---|
| `FR-SBOOK-01` | **Book Appointment** in the header opens the booking panel empty. Clicking an empty, bookable cell and choosing **Book appointment** opens it with that doctor and slot filled in. | — |
| `FR-SBOOK-02` | Patient search starts at 2 trimmed characters. It is case-insensitive and matches name, email, phone or last-known ID number, and returns at most 10 results. Each result shows name, email, phone and the last 4 characters of the ID number. | `GET /patients/search` |
| `FR-SBOOK-03` | A suspended patient appears in results labelled "Suspended" but cannot be selected. A flagged patient can be booked. | same |
| `FR-SBOOK-04` | Service lists active services, with the default service preselected. Doctor and slot can be changed in the panel. Slot choices come from availability for the chosen doctor, service and date. | `GET /appointment-types`, `GET /doctors`, `GET /appointments/availability` |
| `FR-SBOOK-05` | If the chosen service no longer fits the chosen slot (it overlaps a booking, a block or 17:00), the panel says so and **Confirm Booking** stays disabled. | `GET /appointments/availability` |
| `FR-SBOOK-06` | Confirming sends `patient_id`, `doctor_id`, `appointment_type_id` and `scheduled_datetime`. Every `F-04` rule applies unchanged: PM window, grid, future time, no overlap, no active block, active doctor and service, patient not suspended. | `POST /appointments` |
| `FR-SBOOK-07` | A successful booking is `confirmed` and triggers the same confirmation notification as a patient booking (`FR-BOOK-06`, `F-14`). | same |
| `FR-SBOOK-08` | The audit row of a staff booking has the admin as actor, plus `patient_id` and `on_behalf: true` in `details`. An audit failure does not fail the booking (`BR-06`). | same |
| `FR-SBOOK-09` | A `409` (slot taken or blocked since the panel opened) shows the API message, keeps the patient and service, and refreshes the grid and slot choices. | same |

### Blocking time

| ID | Requirement | API |
|---|---|---|
| `FR-SBLK-01` | **Block Time** in the header opens the `F-11` time-off dialog (`frontend/pages/admin-time-off.md`). Clicking an empty future cell and choosing **Block time** opens it with that doctor, date and slot filled in and "All day" off. | `POST /timeblocks` |
| `FR-SBLK-02` | All `F-11` rules apply unchanged, including refusal when the range overlaps other time off or a `confirmed` appointment (`FR-TB-02`). The `409` message is shown and the form is kept. | same |
| `FR-SBLK-03` | Clicking a block opens its details: doctor, start, end, reason, notes. It has a **Remove** action with the `F-11` confirmation (`FR-TB-06`). | `DELETE /timeblocks/:id` |
| `FR-SBLK-04` | Clicking an appointment card opens read-only details: patient, contact, service, status, time and doctor. | — |

## Acceptance criteria

1. **Given** an admin, **when** `/staff/schedule` opens, **then** today's date is shown, with one row
   per active doctor and columns 12:00–16:30.
2. **Given** a patient session, **when** `GET /appointments/schedule` is called, **then** the response is
   `403`. **When** the patient opens `/staff/schedule`, **then** they are redirected before any schedule
   data loads.
3. **Given** a confirmed 60-minute appointment at 15:00, **when** the grid renders, **then** its card
   spans the 15:00 and 15:30 columns.
4. **Given** a cancelled appointment, **when** the grid renders, **then** it does not appear.
5. **Given** a time block from 14:00 to 15:00 with reason "Dept Meeting", **then** a grey bar labelled
   "Dept Meeting" covers those two columns and those cells cannot be booked.
6. **Given** it is 14:10 today and a block covers 14:00–15:00 for Dr. A, **then** Dr. A's row reads
   "Away" and every other doctor reads "Available".
7. **Given** a search for "ali", **then** at most 10 patients whose name, email, phone or ID number
   contains "ali" are returned. A suspended one is shown but cannot be selected.
8. **Given** an admin selects a patient, a service and an open 14:30 slot, **when** they confirm, **then**
   a `confirmed` appointment owned by that patient is created and appears on the grid. The confirmation
   email is enqueued once, and the audit row has `on_behalf: true`.
9. **Given** another booking takes the slot while the panel is open, **when** the admin confirms,
   **then** the `409` message is shown, the patient and service are kept, and the grid refreshes.
10. **Given** a 90-minute service and a slot with only 60 free minutes, **then** the panel explains the
    clash and **Confirm Booking** is disabled.
11. **Given** an empty future cell, **when** **Block time** is chosen, **then** the time-off dialog opens
    with that doctor, date and slot. Saving it makes the cell grey.
12. **Given** a block, **when** it is removed after confirmation, **then** the cells become bookable
    again.
13. **Given** a past date, **then** no empty cell offers booking or blocking.
14. **Given** a 390px viewport, **then** the page shows one doctor at a time with a doctor selector,
    and nothing scrolls horizontally.

## Test plan

| Level | What | Fixtures |
|---|---|---|
| Integration | `GET /appointments/schedule`: doctors sorted, deleted doctors out, cancelled out, PM-overlapping blocks only, derived status at block boundaries (mock clock), date validation, patient `403` | `doctor-slots`, `staff-admin` |
| Integration | `GET /patients/search`: each matched field, minimum length, limit 10, masked ID, `account_status` returned, patient `403`, no `password_hash` | `patient-booker`, `patient-suspended` |
| Integration | staff `POST /appointments` with `patient_id`: success, suspended refusal, missing `patient_id` `400`, audit `on_behalf` details, notification job enqueued once | `staff-admin`, `push-stub` |
| Cypress | `/staff/schedule` mocked states: loading, empty (no doctors), error with **Try again**, past date read-only, cards and blocks placement, Away/Available | `F-18` UI |
| Cypress | booking panel: search, suspended not selectable, service clash disables confirm, `409` keeps the form | `F-18` UI |
| Cypress | block from a cell and remove a block, reusing the `F-11` dialog | `F-18` UI |
| Cypress | mobile 390px single-doctor layout | `F-18` UI |
| End to end | unmocked: book a patient from a cell → card appears; block a cell → patient availability loses that slot | `f18-schedule-e2e.cy.ts` |

## Delivery notes (2026-12-21)

- Built: `GET /appointments/schedule`, `GET /patients/search`, the `on_behalf` audit details on staff
  bookings, and `/staff/schedule` (`apps/web/src/app/staff/schedule/`). The `F-11` time-off dialog was
  moved to `apps/web/src/app/staff/time-off-dialog.tsx` so Settings and the schedule share it unchanged.
- **Notification deferred to `F-14`.** No notification system exists yet (`F-14` will use Web Push), and
  patient bookings send nothing either.
  Staff bookings go through the same `POST /appointments` path, so `FR-SBOOK-07` is met as soon as
  `F-14` hooks that path. The "notification enqueued once" test moves to `F-14`.
- The Away status considers any active time block covering the current moment, including one outside
  the PM window (a morning-only block makes a doctor Away during the morning).
- Tests: `apps/api/test/schedule.integration.test.ts`, `cypress/e2e/f18-schedule-ui.cy.ts` (mocked),
  `cypress/e2e/f18-schedule-e2e.cy.ts` (unmocked, run like the other end-to-end specs).

## Open questions

None block this feature. `OQ-04` (unregistered patients) and `F-16` (follow-ups) stay out of scope.

## Commit scope

`feat(F-18): staff schedule calendar with on-behalf booking and time blocking`
