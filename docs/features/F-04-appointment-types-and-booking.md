---
id: F-04
title: Appointment Types & PM Booking
spec_status: complete
delivery_status: shipped
blocked_by: []
parent: docs/SPEC.md
related: [api/appointments.md, data-model/scheduling.md, features/F-11-timeblock-management.md]
rules: [BR-01, BR-04]
depends_on: [F-02, F-03, F-11]
last_verified: 2026-12-21
---

# F-04 — Appointment Types & PM Booking

## Purpose

Let a patient book a pre-scheduled PM slot, with availability that respects duration and time-blocks.

## In scope

Appointment-type (service) reference data and its admin management, slot generation/availability,
booking creation, lifecycle entry state, confirmation notification trigger.

## Out of scope

Check-in and late handling (`F-05`), reschedule/cancel (`F-06`), walk-ins (`F-07`).

## Resolved decisions

- `OQ-06`: PM booking is allowed in `Asia/Kuala_Lumpur` from 12:00 inclusive to 17:00 exclusive.
- `OQ-11`: `Appointment.status` is authoritative; a successful F-04 booking is stored as `confirmed`.
- `OQ-15`: the 15-patient-per-day cap is removed; slots use a 30-minute PM grid and fit appointment duration.
- `OQ-19`: F-04 exposes availability and read-only appointment-type/doctor reference routes.
- Follow-up (2026-11-21): the patient UI no longer exposes service or doctor controls. The API resolves
  the active default appointment type and doctor resource when those ids are omitted, elapsed PM slots
  are excluded in `Asia/Kuala_Lumpur`, and the booking request is not gated by the current clock.
- Follow-up (2027-01-02): patients choose their service again, from the active ones. The doctor is still
  resolved by the API.

## Requirements

| ID | Requirement | API |
|---|---|---|
| `FR-BOOK-01` | A booking is created with `booking_channel = online` and a valid `appointment_type_id` | `POST /appointments` |
| `FR-BOOK-02` | Already-taken slots are rejected | `POST /appointments` |
| `FR-BOOK-03` | The removed 15-patient-per-day cap does not block booking | `POST /appointments` |
| `FR-BOOK-04` | A booking whose scheduled time is outside PM hours is rejected; the request itself is not gated by the current clock (`BR-04`) | `POST /appointments` |
| `FR-BOOK-05` | Slots overlapping a `TimeBlock` are rejected | `POST /appointments` |
| `FR-BOOK-06` | A successful booking automatically queues the confirmation notification (`NFR-AUTO-01`) | `POST /appointments` → `F-14` |
| `FR-BOOK-07` | Patients can list **only their own** appointments; staff can filter by date and doctor | `GET /appointments` |
| `FR-BOOK-08` | A suspended patient cannot book | `POST /appointments` |
| `FR-BOOK-09` | Available slots are exposed to the booking UI | `GET /appointments/availability` (`OQ-19`) |
| `FR-BOOK-10` | The patient chooses an active service and is offered only slots it fits; the patient flow omits the doctor. The API resolves the active default service and doctor when ids are omitted | `GET /appointment-types`, `GET /appointments/availability`, `POST /appointments` |
| `FR-BOOK-13` | Availability for moving an appointment uses that appointment's own service and doctor, including a deactivated service; patients may only ask about their own | `GET /appointments/availability?appointment_id=` |
| `FR-BOOK-11` | Availability excludes PM slots that have already started in `Asia/Kuala_Lumpur` | `GET /appointments/availability` |
| `FR-BOOK-12` | Patients cannot book or reschedule onto a Saturday or Sunday in `Asia/Kuala_Lumpur`, and are offered no slots on those days; staff bookings are not restricted | `GET /appointments/availability`, `POST /appointments`, `PATCH /appointments/:id/reschedule` |

### Service management (Settings)

| ID | Requirement | API |
|---|---|---|
| `FR-SVC-01` | An admin lists every service, active or not | `GET /appointment-types/all` |
| `FR-SVC-02` | An admin adds a service with a name and a duration | `POST /appointment-types` |
| `FR-SVC-03` | An admin changes a service's name or duration | `PATCH /appointment-types/:id` |
| `FR-SVC-04` | An admin deactivates and reactivates a service; an inactive one is not offered for new bookings or walk-ins, and existing ones keep it | `PATCH /appointment-types/:id` |
| `FR-SVC-05` | A name is trimmed, 1–100 characters, and unique ignoring case across all services, also under parallel requests | `POST`, `PATCH` |
| `FR-SVC-06` | A duration is a multiple of 30 minutes, from 30 to 300 | `POST`, `PATCH` |
| `FR-SVC-07` | A duration cannot change while the service has upcoming `pending`/`confirmed` appointments or active tickets today; renaming is allowed | `PATCH` |
| `FR-SVC-08` | The last active service cannot be deactivated | `PATCH` |
| `FR-SVC-09` | Only admins manage services, and services are never deleted | all of the above |
| `FR-SVC-10` | Every change is audited, and an audit failure does not fail it (`BR-06`) | `POST`, `PATCH` |

## Acceptance criteria

1. **Given** a doctor with 15 or more existing bookings on a date, **when** an overlapping slot is not
   taken, **then** the booking can succeed; the daily count is not enforced.
2. **Given** an existing booking, **when** the same slot is booked again, **then** the second request is
   refused.
3. **Given** a doctor with a time-block covering 14:00–15:00, **when** a slot at 14:30 is requested,
   **then** it is unavailable.
4. **Given** a booking is created, **when** the transaction commits, **then** a confirmation-notification job
   is enqueued exactly once.
5. **Given** patient A is authenticated, **when** patient A lists appointments, **then** patient B's
   appointments are absent.
6. **Given** the patient opens `/patient/book`, **then** they choose an active service before a date, the
   date step names it, and no doctor control is visible.
7. **Given** an active default type and doctor resource, **when** availability is requested with only
   `date`, **then** slots plus the resolved `appointment_type` and `doctor` are returned.
8. **Given** the clinic clock is 13:30 in `Asia/Kuala_Lumpur`, **when** availability for that date is
   requested, **then** 12:00–13:30 slots are absent and 14:00–16:30 remain.
9. **Given** the clinic clock is outside 12:00–17:00, **when** a future PM slot is booked, **then** the
   booking succeeds (`FR-BOOK-04`, `FR-BOOK-10`).
10. **Given** a patient has a future `pending`/`confirmed`/`checked_in` appointment, **when** the
    dashboard loads, **then** the appointment appears under `Upcoming Appointments` with service,
    status, date, start time, and doctor; past and cancelled rows are absent (`FR-BOOK-07`).
11. **Given** a staff member opens a patient portal route, **when** the role is checked, **then**
    they are redirected to the staff portal before patient content or requests are rendered.
12. **Given** two active services, **when** two requests deactivate one each at the same moment,
  **then** one succeeds and one is refused (`FR-SVC-08`).
13. **Given** a service with a confirmed appointment next week, **when** its duration is changed,
  **then** the change is refused with the count, and renaming it still works (`FR-SVC-07`).

## Test plan

| Level | What | Fixtures |
|---|---|---|
| Unit | slot generation: duration, overlap, and time-block exclusion | `doctor-slots` |
| Unit | mode gate at AM/PM boundary (mock clock) | `clinic-hours` |
| Unit | default resource resolution and elapsed-slot exclusion (mock clock) | `default-resources` |
| Integration | book → row + notification job ≤ 1 | `patient-booker` |
| Integration | `scheduled_datetime`-only booking outside current PM hours | `patient-booker` |
| Integration | double-book rejected; ownership enforced on list | `patient-booker`, `patient-other` |
| Negative | suspended patient booking refused | `patient-suspended` |
| Integration | every `FR-SVC-*` rule, including parallel requests (`services.integration.test.ts`) | `service-admin` |
| Cypress | Services settings: mocked states and an unmocked add, offer, deactivate flow | `F-04` services |
| Cypress | patient dashboard navigation, upcoming appointments, patient-only role guard, service choice, default doctor, availability, booking success, and conflict | `F-04` UI |

## Open questions

Resolved by `OQ-06`, `OQ-11`, `OQ-15`, and `OQ-19`. The doctor resource is the `Doctor` table (`OQ-02`).

## Implementation status

The F-04 API is tested. The patient dashboard and booking frontend are implemented at
`/patient/dashboard` and `/patient/book`. The booking UI uses the verified Figma date/time frame
and a confirm step, so a mis-tap on a slot books nothing (2027-01-02).

The booking UI asks for the service, then the date and time (2027-01-02). The API resolves the doctor, elapsed PM slots are excluded in
`Asia/Kuala_Lumpur`, and booking is no longer gated by the current clock.

The patient dashboard now lists the patient's future `pending`/`confirmed`/`checked_in`
appointments under `Upcoming Appointments`, reading `GET /appointments` and excluding past and
cancelled rows.

Validation: Next.js typecheck/build pass; 13 API tests pass; all 12 Cypress specs pass (6 F-04).

### Service management (2026-12-21)

Admins manage services at `/staff/settings/services` (`frontend/pages/admin-services.md`). No
migration.

Known limits:

- Every active service can be booked online by patients; there is no walk-in-only setting.
- The duration check does not lock against bookings, so a booking made at the very moment of a duration
  change can be saved with the slot worked out from the old duration.
- The walk-in API's default service, used only when a request names none, is refused while General
  Checkup is inactive. The walk-in form always names one.

### Doctor resource change (`F-17`)

`OQ-02` is decided (2026-12-15): the doctor resource moved from the staff-linked placeholder to a
`Doctor` table, and `doctor_staff_id` became `doctor_id`. Patient booking behaviour is unchanged.
See `features/F-17-doctor-room-management.md`.

## Commit scope

`feat(F-04): appointment types, slot availability and PM booking`