---
id: F-16
title: Follow-up Booking
spec_status: complete
delivery_status: shipped
blocked_by: []
parent: docs/SPEC.md
related: [api/appointments.md, api/walkin-queue.md, api/auth.md, data-model/scheduling.md, features/F-04-appointment-types-and-booking.md, features/F-09-master-view-call-next.md, features/F-18-staff-schedule-calendar.md, frontend/pages/staff-schedule.md, frontend/pages/staff-queue.md, frontend/pages/patient-records.md]
rules: [BR-04, BR-06, BR-07, BR-08]
depends_on: [F-04, F-09, F-18]
last_verified: 2026-12-21
---

# F-16 — Follow-up Booking

## Purpose

Let an admin book a patient's follow-up at the end of a visit, linked to that visit, so a course of
treatment can be traced. Doctors never use the system (`BR-08`), so the admin books it for them.

## In scope

- `POST /appointments/:id/follow-up`, admin only.
- A **Book follow-up** action on completed visits in the Schedule (`F-18`) and on completed tickets in
  the Master View (`F-09`). Both open the `F-18` booking panel.
- Showing the link to staff and to the patient.

## Out of scope

- Patients booking their own follow-up. They book an ordinary appointment (`F-04`).
- Clinical content: why a follow-up is needed.
- The confirmation notification itself, which `F-14` sends as for every booking.
- A daily cap. `OQ-15` removed it on 2026-11-20, so follow-ups consume nothing extra.

## Decisions (2026-12-21)

1. **Entry points: Schedule and Queue.** Morning walk-ins finish on `/staff/queue` and never appear on
   the afternoon grid, so both pages offer the action.
2. **Unlimited chain depth.** A completed follow-up may have its own follow-up. Each row points to its
   immediate parent. A visit may have more than one follow-up. This settles the `OQ-15` chain-depth
   question for `FR-FUP-07`.
3. **Patients see the link.** Patient Records labels a follow-up "Follow-up to your <date> visit", and
   the original visit names its follow-ups.
4. **Any future PM slot.** The follow-up obeys every `F-04` booking rule and nothing more: PM window,
   30-minute grid, future time, no overlap, no active time block, active doctor and service. There is
   no window tied to the original visit.
5. **Patient fixed, doctor and service free.** The patient comes from the parent visit and cannot be
   changed. The doctor defaults to the parent visit's doctor if still active, and the service to the
   default, and both can be changed.

## Requirements

| ID | Requirement | API |
|---|---|---|
| `FR-FUP-01` | Only an admin may create a follow-up. A patient gets `403` (`BR-07`, `BR-08`). | `POST /appointments/:id/follow-up` |
| `FR-FUP-02` | The new appointment has `is_follow_up = true`, `parent_appointment_id` = the visit, the visit's `patient_id`, `booking_channel = online` and `status = confirmed`. | same |
| `FR-FUP-03` | The parent must exist (`404`) and be `completed` (`409 "Only a completed visit can have a follow-up"`). Walk-in and booked visits both qualify. | same |
| `FR-FUP-04` | Every `F-04` slot rule applies with the same errors and status codes, under the same doctor-day lock. A suspended patient is refused with `403`; a flagged one can be booked. | same |
| `FR-FUP-05` | Chains are visible both ways. `GET /appointments/schedule` appointments carry `is_follow_up` and `parent: { appointment_id, scheduled_datetime } \| null`; Master View tickets carry `appointment_id` and `is_follow_up`. `GET /patients/me/records` adds `parent: { appointment_id, scheduled_datetime } \| null` and `follow_ups: [{ appointment_id, scheduled_datetime, status }]`. | `GET /appointments/schedule`, `GET /queue/master-view`, `GET /patients/me/records` |
| `FR-FUP-06` | The follow-up triggers the booking confirmation notification, by the same path as any booking. | → `F-14` |
| `FR-FUP-07` | Depth is unlimited and a visit may have several follow-ups (decision 2). A follow-up of a follow-up stores its immediate parent. | same |
| `FR-FUP-08` | The audit row has the admin as actor and `details = { appointment_id, parent_appointment_id, patient_id, on_behalf: true }`. An audit failure does not fail the booking (`BR-06`). | same |

Request: `POST /appointments/:id/follow-up { doctor_id?, appointment_type_id?, scheduled_datetime }`.
`doctor_id` defaults to the parent's doctor (refused with `404` if that doctor was deleted and no other
was given). `appointment_type_id` defaults as in `F-04`. Response `201 { appointment }`, including
`parent_appointment_id`. A malformed id is `400`.

### UI

| ID | Requirement |
|---|---|
| `FR-FUP-UI-01` | The Schedule's appointment details show **Book follow-up** for a `completed` visit. |
| `FR-FUP-UI-02` | Each completed ticket in the Master View shows **Book follow-up**. Master View tickets gain `appointment_id`. |
| `FR-FUP-UI-03` | Both open the booking panel titled **Book Follow-up**, with the patient fixed (no search), "Follow-up to <date, time> visit with <doctor>" shown, the doctor defaulted, and the date set to the next clinic day. Confirm calls the follow-up route. `409`/`404` behave as in `F-18`. |
| `FR-FUP-UI-04` | Schedule cards for follow-ups show a "Follow-up" tag, and their details name the original visit. |
| `FR-FUP-UI-05` | Patient Records shows "Follow-up to your <date> visit" on a follow-up and "Follow-up booked for <date>" on its parent. |

## Acceptance criteria

1. **Given** a completed visit, **when** an admin books a follow-up for 14:30 tomorrow, **then** a
   `confirmed` appointment for that patient exists with `is_follow_up = true` and the parent id, and
   the audit row has `parent_appointment_id` and `on_behalf: true`.
2. **Given** a visit that is `confirmed`, `checked_in`, `cancelled` or `no_show`, **when** a follow-up is
   requested, **then** the response is `409` and nothing is created.
3. **Given** a patient session, **then** the route returns `403`.
4. **Given** a completed follow-up, **when** another follow-up is booked from it, **then** it succeeds and
   points at the follow-up, not the original.
5. **Given** a taken or blocked slot, **then** the `F-04` `409` is returned.
6. **Given** a follow-up, **when** the patient opens Records, **then** both visits show the link.
7. **Given** a completed walk-in ticket on `/staff/queue`, **when** **Book follow-up** is used, **then**
   the panel opens with that patient fixed, and booking adds the card to the Schedule with a
   "Follow-up" tag.

## Test plan

| Level | What | Fixtures |
|---|---|---|
| Integration | create from a completed visit: linkage, defaults, audit details; depth 2; two follow-ups from one visit | `staff-admin`, `completed-visit` |
| Integration | refusals: each non-completed status, unknown and malformed id, patient `403`, suspended patient, taken and blocked slot, deleted parent doctor | same |
| Integration | schedule, master view and patient records expose the link fields | same |
| Cypress | Schedule details → Book follow-up → panel fixed patient → request body; follow-up tag | `F-16` UI |
| Cypress | Master View completed ticket → Book follow-up | `F-16` UI |
| Cypress | Patient Records link labels | `F-16` UI |
| End to end | complete a walk-in, book its follow-up from the Queue page, see it on the Schedule | `f16-followup-e2e.cy.ts` |

## Delivery notes (2026-12-21)

- Built on top of `F-18` (stacked branch). Booking rules now live in one `createBooking` helper in
  `apps/api/src/appointments/routes.ts`, shared by patient bookings, staff bookings and follow-ups, so
  the three cannot drift apart.
- The `F-18` booking panel takes an optional `followUpOf`: the patient is shown, not searched, and
  Confirm calls the follow-up route. The Queue page opens the same panel.
- Patient Records lists only follow-ups that are not cancelled on the original visit.
- The confirmation notification is sent by `F-14` (2026-12-25), through the same helper as `POST /appointments` (`FR-FUP-06`).
- Tests: `apps/api/test/followup.integration.test.ts`, `cypress/e2e/f16-followup-ui.cy.ts` (mocked),
  `cypress/e2e/f16-followup-e2e.cy.ts` (unmocked).

## Open questions

None. `OQ-15`'s chain-depth question is settled by decision 2.

## Commit scope

`feat(F-16): staff follow-up booking linked to the completed visit`
