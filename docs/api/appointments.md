---
id: API-APPOINTMENTS
title: API — Appointments
status: active
parent: docs/SPEC.md
related: [api/_conventions.md, index/business-rules.md, data-model/scheduling.md, features/F-04-appointment-types-and-booking.md, features/F-18-staff-schedule-calendar.md]
last_verified: 2026-12-21
---

# API — Appointments

Owns PM booking (including staff booking on a patient's behalf), the staff schedule grid, check-in,
reschedule, cancel and follow-up creation.

| Method | Path | Access | Purpose | Feature |
|---|---|---|---|---|
| `GET` | `/appointments` | patient: own only; staff: filterable by date/doctor | List bookings | `F-04` |
| `GET` | `/appointments/schedule` | **admin only** | One day's PM grid: every active doctor with appointments and time blocks | `F-18` |
| `GET` | `/appointments/availability` | authenticated | List unoccupied PM slots for a date; optional doctor/type overrides | `F-04` |
| `POST` | `/appointments` | patient (own) / staff (on behalf, `F-18`) | Create a booking | `F-04`, `F-18` |
| `PATCH` | `/appointments/:id/reschedule` | owner / staff | Move a booking | `F-06` |
| `PATCH` | `/appointments/:id/cancel` | owner / staff | Cancel a booking | `F-06` |
| `GET` | `/appointments/policy-limits` | patient: own; staff: `?patient_id=` | Remaining `BR-02` allowance | `F-06` |
| `POST` | `/appointments/:id/checkin` | owner (`OQ-21`) / staff | Check in for a booked slot | `F-05` |
| `POST` | `/appointments/:id/follow-up` | **staff only** | Create a follow-up booking | `F-16` |

## Requirements

- `FR-BOOK-01` Created bookings carry `booking_channel = online` and a valid `appointment_type_id`.
- `FR-BOOK-02` Booking must reject slots that are already taken.
- `FR-BOOK-03` The 15-patient-per-day cap is removed by `OQ-15`; it does not block F-04 bookings.
- `FR-BOOK-04` Booking must reject out-of-mode times (`BR-04`, PM only) in `Asia/Kuala_Lumpur`,
  `[12:00,17:00)`.
- `FR-BOOK-05` Booking must reject slots overlapping a `TimeBlock`.
- `FR-BOOK-06` A successful booking triggers the confirmation notification automatically (`NFR-AUTO-01`).
- `FR-BOOK-10` The patient flow sends the chosen service and omits the doctor; the API resolves the active
  default appointment type and doctor resource when ids are omitted.
- `FR-BOOK-11` Availability excludes PM slots that have already started in `Asia/Kuala_Lumpur`.
- `FR-BOOK-12` Patients cannot book or reschedule onto a Saturday or Sunday (`Asia/Kuala_Lumpur`): `409`.
  Their availability for those dates has no slots. Staff requests are not restricted.
- `FR-CHKIN-01` Check-in is accepted only from 30 minutes before to 15 minutes after the slot (`BR-03`).
- `FR-CHKIN-02` Missing the window moves the appointment to `no_show` and prompts a reschedule.
- `FR-CHKIN-03` Declining the reschedule cancels the appointment.
- `FR-RESCH-01` Reschedule is rejected once `BR-02` is breached (fewer than 5 per rolling 30 days).
- `FR-RESCH-02` Every reschedule writes a `RescheduleLog` row.
- `FR-RESCH-03` Breaching `BR-02` flags the account (handoff to `F-12`).
- `FR-RESCH-04` Cancel **requires** `cancellation_reason_id` even though the column is nullable
  today (`OQ-09`).
- `FR-RESCH-05` Cancellation records exactly one actor: `cancelled_by_patient_id` or
  `cancelled_by_staff_id`.
- `FR-RESCH-09` `GET /appointments/policy-limits` exposes the remaining `BR-02` allowance.
- `FR-FUP-01` Follow-up creation sets `is_follow_up = true` and `parent_appointment_id` (`F-16`).

## F-04 request contract

- `GET /appointments` returns `{ appointments, now }`. `now` is the API's current time (ISO 8601), which the
  patient dashboard and live queue use to decide what is "today" and when check-in opens.
- `GET /appointments/availability` requires `date` (`YYYY-MM-DD`, `Asia/Kuala_Lumpur`).
  `doctor_id` and `appointment_type_id` are optional overrides. When omitted, the active
  default type and doctor resource are resolved server-side. The response is
  `{ slots, appointment_type, doctor }`, where each slot is `{ scheduled_datetime }`
  (`FR-BOOK-09`, `FR-BOOK-10`).
- `appointment_id` is optional and used when moving a visit: that appointment's own service and doctor replace
  both overrides, even if the service is now inactive. Unknown: `404`. Another patient's: `403` (`FR-BOOK-13`).
- Slots that have already started are excluded (`FR-BOOK-11`). This includes every slot on a past
  date.
- `POST /appointments` requires `scheduled_datetime`. `appointment_type_id` and `doctor_id`
  are optional; the patient page sends the service. `patient_id` may only be supplied by staff
  (`FR-BOOK-01`, `FR-BOOK-10`).
- The request is not gated by the current clock; the scheduled time itself must be a future,
  30-minute-grid PM slot (`FR-BOOK-04`).
- An unknown/inactive appointment type returns `404 Appointment type not found`. A missing default
  doctor resource returns `404 Clinic doctor resource is not configured`.
- The seeded defaults are the `General Checkup` appointment type
  (`10000000-0000-4000-8000-000000000001`) and the `General Clinic Doctor` staff-linked placeholder
  (`20000000-0000-4000-8000-000000000001`, `OQ-02`).

## F-18 schedule contract

`GET /appointments/schedule?date=YYYY-MM-DD` is admin only (patient `403`). `date` is a clinic day in
`Asia/Kuala_Lumpur`. If it is missing or malformed the response is `400 { error: "Invalid date" }`.
Past and future dates are both allowed.

```json
{
  "date": "2026-10-24",
  "window": { "start": "2026-10-24T04:00:00.000Z", "end": "2026-10-24T09:00:00.000Z" },
  "doctors": [
    {
      "doctor_id": "…",
      "full_name": "Dr. Azwan",
      "status": "available",
      "appointments": [
        {
          "appointment_id": "…",
          "scheduled_datetime": "…",
          "end_datetime": "…",
          "status": "confirmed",
          "appointment_type": { "appointment_type_id": "…", "appointment_type": "Scaling & Polishing" },
          "patient": { "patient_id": "…", "full_name": "…", "email": "…", "phone_number": "…" }
        }
      ],
      "blocks": [
        { "block_id": "…", "start_datetime": "…", "end_datetime": "…", "block_reason": "…", "notes": null }
      ]
    }
  ]
}
```

- `doctors` lists active doctors (`deleted_at IS NULL`), sorted by `full_name` ignoring case.
- `appointments` covers that doctor's appointments whose `scheduled_datetime` falls on the date, sorted
  by time. It excludes `cancelled`. `end_datetime` is `scheduled_datetime` plus the service's
  `default_duration_minutes`.
- `blocks` covers active time blocks (`deleted_at IS NULL`) that overlap the PM `window`, with their
  real start and end. The client clips them to the grid.
- `status` is `away` when the date is today and an active block covers the current clinic time
  (`start <= now < end`). It is `available` on today's date otherwise, and `null` on any other date.
- `patient` never includes `password_hash` or ID-document fields.
- Read only, so no audit row.

## Staff booking on behalf (`F-18`)

`POST /appointments` from an admin session requires `patient_id`. Without it the response is
`400 { error: "patient_id is required for staff bookings" }`. Everything else follows the `F-04`
request contract above. The patient must exist and not be suspended (`404`/`403` as for `F-04`). A
flagged patient can be booked. The row is stored with `booking_channel = online` and
`status = confirmed` (`F-18` decision 5).

The audit row records the admin as actor, with `details` set to
`{ appointment_id, patient_id, on_behalf: true }` (`FR-SBOOK-08`). Patient bookings keep
`{ appointment_id }`.

## Follow-up booking (`F-16`)

`POST /appointments/:id/follow-up { scheduled_datetime, doctor_id?, appointment_type_id? }` is admin only
(patient `403`). The visit must exist (`404 Appointment not found`) and be `completed`
(`409 { error: "Only a completed visit can have a follow-up" }`); a malformed id is `400`. The patient
is the visit's. `doctor_id` defaults to the visit's doctor (`404 Doctor not found` if that doctor was
removed and no other was given), and `appointment_type_id` defaults as in `F-04`. Every `F-04` slot rule
applies with the same errors. The result is `201 { appointment }` with `status = confirmed`,
`booking_channel = online`, `is_follow_up = true` and `parent_appointment_id`. Chains may be any depth
and a visit may have several follow-ups. The audit row (resource `/appointments/:id/follow-up`) has
`{ appointment_id, parent_appointment_id, patient_id, on_behalf: true }`.

`GET /appointments/schedule` appointments also carry `is_follow_up` and
`parent: { appointment_id, scheduled_datetime } | null`.

## Services (`F-04`)

A service is an `AppointmentType`. There is no delete.

| Request | Access | Result |
|---|---|---|
| `GET /appointment-types` | authenticated | `200 { appointment_types }`, active only |
| `GET /appointment-types/all` | admin | `200 { appointment_types }`, active or not, by name |
| `POST /appointment-types { appointment_type, default_duration_minutes }` | admin | `201 { appointment_type }` |
| `PATCH /appointment-types/:id` with any of `appointment_type`, `default_duration_minutes`, `is_active` | admin | `200 { appointment_type }` |

Rules are `FR-SVC-05`…`FR-SVC-08`. Errors: `400` invalid body or id; `401`/`403`; `404 Service not found`;
`409` for a duplicate name, for deactivating the last active service, and for a duration change on a
service in use, which adds `blocking: { active_tickets, upcoming_appointments }`. A refused `PATCH`
changes nothing. Service writes share one advisory lock.

## Patient data in responses

Every `appointment` object with an embedded `patient` (list, booking, check-in and reschedule
responses, including the `409` refusals that echo the appointment) omits `password_hash`.

## Status transitions

`pending` → `confirmed` → `checked_in` → `completed`, plus terminal `cancelled` / `no_show`.
The Successful F-04 bookings are created as `confirmed` (`OQ-11`). `QueueTicket.queue_status` is
projected after check-in and queue transitions.

## F-05 check-in contract

`POST /appointments/:id/checkin` takes no request body. The actor may be the owning patient or any
active staff member (`OQ-21`); a patient checking in another patient's appointment is refused.

The accepted window is `[scheduled_datetime - 30 minutes, scheduled_datetime + 15 minutes]`
and both boundaries are inclusive — a check-in at exactly -30:00 or +15:00 succeeds. An earlier
check-in is refused. The window semantics are fixed in
`features/F-05-checkin-and-late-handling.md`.

| Outcome | Status | Body |
|---|---|---|
| Checked in | `200` | `{ appointment }` with `status = checked_in` |
| Window missed | `409` | `{ error, appointment, reschedule_required: true }`, `status = no_show` |
| Check-in not yet open | `409` | `{ error, appointment }` — more than 30 minutes before the slot |
| Already checked in | `409` | `{ error, appointment }` |
| Terminal status | `409` | `{ error, appointment }` — `cancelled` / `no_show` / `completed` |
| Not the owner | `403` | `{ error }` |
| Unknown id | `404` | `{ error }` |
| Malformed id | `400` | `{ error }` |

The status change and the queue ticket are saved in one transaction, under the same doctor-and-day lock
as walk-in registration. If the ticket cannot be created, the response is `500` and the visit keeps its
previous status.

`no_show` is set lazily — only when a check-in is attempted after the window. An appointment nobody
attempts stays `confirmed`; the missing sweep is tracked as `OQ-24`. Every committed transition
writes an audit row on `/appointments/:id/checkin` with `details.outcome` of `checked_in` or
`no_show` (`BR-06` — audit failures never fail the request).

## F-06 reschedule contract

`PATCH /appointments/:id/reschedule` takes `{ scheduled_datetime, reason? }`. `reason` defaults to
`"Patient requested reschedule"`. The actor may be the owning patient or any staff member; a patient
acting on another patient's appointment is refused.

The `BR-02` budget is evaluated inside the transaction under a **patient-scoped advisory lock**, so two
concurrent reschedules cannot both pass the fifth-reschedule check. The budget counts `RescheduleLog`
rows with `rescheduled_at > now − 30 days` (`OQ-03`).

The new slot is validated with the same rules as booking: PM window `[12:00,17:00)` in
`Asia/Kuala_Lumpur`, the 30-minute grid, a future time, no overlapping appointment, and no active
`TimeBlock`. The appointment being moved is excluded from the overlap check.

| Outcome | Status | Body |
|---|---|---|
| Rescheduled | `200` | `{ appointment, reschedules_used, reschedules_remaining }` |
| Budget exhausted | `409` | `{ error: "Reschedule limit reached", flagged: true, reschedules_used, limit: 5 }` |
| Outside PM hours | `409` | `{ error: "Scheduled time must be within PM hours" }` |
| Off the slot grid | `400` | `{ error: "Scheduled time must use the 30-minute slot grid" }` |
| In the past | `400` | `{ error: "Scheduled time must be in the future" }` |
| Slot taken | `409` | `{ error: "Time slot is already taken" }` |
| Slot blocked | `409` | `{ error: "Time slot overlaps an active time block" }` |
| Terminal status | `409` | `{ error: "Appointment cannot be rescheduled from status <status>", appointment }` |
| Not the owner | `403` | `{ error: "Cannot reschedule another appointment" }` |
| Unknown id | `404` | `{ error: "Appointment not found" }` |
| Malformed id | `400` | `{ error: "Invalid appointment id" }` |

A breach writes a `SuspensionRecord` with `triggered_by = system`, `outcome = pending`, sets
`Patient.account_status = flagged`, and leaves the booking unchanged (`OQ-10` narrow slice).

## F-06 cancellation contract

`PATCH /appointments/:id/cancel` takes `{ cancellation_reason_id }`. The reason must be an active,
non-system reason (`GET /cancellation-reasons`). Exactly one actor FK is set: `cancelled_by_patient_id`
for a patient, `cancelled_by_staff_id` for staff.

| Outcome | Status | Body |
|---|---|---|
| Cancelled | `200` | `{ appointment }` including `cancellation_reason` |
| Missing/invalid reason | `400` / `404` | `{ error: "Invalid request" }` / `{ error: "Cancellation reason not found" }` |
| Already terminal or checked in | `409` | `{ error: "Appointment is already <status>", appointment }` (`checked_in` reads `checked in`) |
| Status changed during the request | `409` | `{ error: "Appointment status changed. Reload and try again.", appointment }` |
| Not the owner | `403` | `{ error: "Cannot cancel another appointment" }` |
| Unknown id | `404` | `{ error: "Appointment not found" }` |
| Malformed id | `400` | `{ error: "Invalid appointment id" }` |

Every successful cancel sets `cancelled_at` to the clinic clock at commit (`F-19`, `FR-MED-18`).
Each reschedule's `RescheduleLog.rescheduled_at` uses the same clock as the `BR-02` window.

Cancelling a `no_show` appointment is refused with `409` like any other terminal status: a missed visit
stays a no-show (`OQ-25` reversed 2026-12-23). Every cancel audits with `details.path = "direct"`; rows
with `"decline_reschedule"` exist only from before that date.

## F-06 policy-limits contract

`GET /appointments/policy-limits` returns the caller's own allowance. A patient reads their own; a
staff member must pass `?patient_id=<uuid>` and receives `400 { error: "patient_id is required" }`
otherwise.

```json
{ "limit": 5, "window_days": 30, "used": 1, "remaining": 4, "window_start": "...", "evaluated_at": "..." }
```

## Doctor resource (`F-17`)

`doctor_id` refers to the `Doctor` table, and every response `doctor` object is `{ doctor_id, full_name }`.
Booking with a deleted doctor returns `404`. Rescheduling an appointment whose doctor has been deleted
returns `409`. See `api/clinic-resources.md`.
