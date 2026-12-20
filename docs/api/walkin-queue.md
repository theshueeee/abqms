---
id: API-WALKIN-QUEUE
title: API — Walk-in & Queue
status: active
parent: docs/SPEC.md
related: [api/_conventions.md, index/business-rules.md, data-model/queue.md, features/F-07-walkin-registration-ocr.md, api/clinic-resources.md]
last_verified: 2026-12-20
---

# API — Walk-in & Queue

Owns AM walk-in registration (OCR + manual) and the live queue surface.

| Method | Path | Access | Purpose | Feature |
|---|---|---|---|---|
| `POST` | `/walkin/ocr` | **admin only** | Submit an ID image, get parsed fields back | `F-07` |
| `POST` | `/walkin/register` | **admin only** | Manual or OCR-confirmed registration → creates `QueueTicket` | `F-07` |
| `GET` | `/queue/live/:doctor_id` | authenticated patient | Own live queue position, distance-to-turn, and estimated wait | `F-08` |
| `GET` | `/queue/master-view` | **staff only** | Waiting / in-progress / completed dashboard | `F-09` |
| `POST` | `/queue/call-next` | **staff only** | Single-button next-patient trigger | `F-09` |
| `POST` | `/queue/emergency-override` | **staff only** | Body: `patient_id`, `reason` | `F-10` |

## Requirements

- `FR-WALKIN-01` `/walkin/ocr` returns parsed identity fields and **never** the raw image.
  A MyKad number is read with or without dashes and returned as 12 digits, or `null` when none is found.
  Errors are JSON with `fallback_required: true`: `400` wrong file type, `413` over 5 MiB, `502` when OCR
  fails or takes longer than 30 seconds. A missing image returns `400`.
- `FR-WALKIN-02` Manual registration is always available as fallback when OCR fails or is refused.
- `FR-WALKIN-03` Registration may reuse `Patient.last_known_id_type` / `last_known_id_number` for a
  returning patient. An IC number matches whether or not it was stored with dashes.
- `FR-WALKIN-17` When no patient holds the ID, an expanded request whose `email` **and** `date_of_birth`
  match an existing account is linked to that account. The link is refused with `409` when the date of
  birth differs or the account already holds another number of the same ID type.
- `FR-WALKIN-04` Registration creates the `Appointment` (`booking_channel = walk_in`) and its 1:1
  `QueueTicket` in one atomic operation.
- `FR-WALKIN-05` A `queue_number` is issued and visible to the patient immediately.
- `FR-WALKIN-11` The registration request persists patient demographics, contact/address details,
  next-of-kin details, and optional UM student details with the Patient record.
- `FR-WALKIN-12` `auto_rn = true` generates a unique `RN-YYYYMMDD-XXXXXXXX` registration number;
  otherwise a unique `registration_no` is required.
- `FR-WALKIN-13` When `use_parent_id_number` is true, the submitted identity is matched as a
  parent's ID and the flag is retained on the Patient record.
- `FR-QUEUE-01` `/queue/live/:doctor_id` exposes position and distance-to-turn for the
  requesting patient's own ticket plus aggregate queue info only.
- `GET /queue/live/:doctor_id` uses the patient identity from the authenticated session and
  scopes tickets to that doctor and the current `Asia/Kuala_Lumpur` queue day. It returns `queue_date`,
  `active_ticket_count`, and the caller's `ticket` (`queue_number`, status, position,
  `distance_to_turn`, `estimated_wait_minutes`, `is_emergency_override`, and `room`, the room's name or
  `null`). It also returns `now_serving` (the first in-progress queue number, else the first called one,
  else `null`) and `up_next` (the tickets ahead in queue order, then the caller's, each as
  `queue_number`, `status` and `is_you`). Other patient or appointment identity fields are never included.
- Active queue order is `current_position`, then `created_at`, then `ticket_id`. `position` is the
  one-based rank among active tickets; `distance_to_turn` is the number of active tickets ahead.
- `estimated_wait_minutes` sums `AppointmentType.default_duration_minutes` for active tickets ahead,
  including the full expected duration of a called or in-progress ticket; it is 0 when none are ahead.
- The patient client polls every 5 seconds. Queue state changes must appear within 10 seconds.
- Invalid doctor UUIDs return 400, non-patient sessions return 403, and a patient without an active
  ticket for that doctor today receives 404.
- `FR-MASTER-01` `/queue/master-view` groups tickets as waiting / in-progress / completed.
- `FR-MASTER-02` `/queue/call-next` is a single action: previous ticket → `Completed`, new → `Ongoing`,
  with UI + DB synced.
- `FR-OVR-01` `/queue/emergency-override` requires a non-empty `reason` (`BR-05`) and moves the
  patient to the front.

## Walk-in registration request

`POST /walkin/register` retains the existing identity/OCR fields and supports an expanded patient
profile. The expanded request requires `full_name`, `date_of_birth`, `gender`, `home_address`,
`home_state`, `home_office_phone`, `mobile_phone`, `next_of_kin_name`, and
`next_of_kin_contact`. Both phone numbers are required. `registration_no` is required unless
`auto_rn` is true, in which case the server generates it. `registration_date` defaults to the
current clinic-local date.

Optional profile fields include `email`, `title`, `race`, `nationality`, `marital_status`,
`religion`, `educational_level`, `occupation_status`, `occupation`, `referred_by`, `oku_no`,
`pensioner_no`, the remaining home/office address fields, next-of-kin relationship/email/address,
and `matric_no`, `matric_year`, and `faculty`. Age is derived from date of birth and is returned in
the response; it is not stored separately. Patient Category and photo upload are not part of this
contract.

Legacy requests using the original registration fields remain supported, but must also send `doctor_id`
and `room_id` (`FR-WALKIN-15`). On success, the response
includes the existing `appointment` and `queue_ticket` plus a `patient` object with
`patient_id`, `registration_no`, and derived `age`.

## Admin emails

- `FR-WALKIN-20` `POST /walkin/register` returns `409` `"E-mail belongs to an admin account"` when
  `email` is held by an admin, since login looks for patients first. Nothing is created or changed.

## Doctor time off (`F-11`)

- `FR-WALKIN-19` `POST /walkin/register` returns `409` `"<doctor name> is away at this time"` when the
  doctor has active time off with `start <= now < end`. Nothing is created.

## Doctor and room selection (`F-17`)

- `FR-WALKIN-15` `POST /walkin/register` requires `doctor_id` and `room_id`. Both must belong to a
  non-deleted `Doctor` / `Room` (`data-model/clinic-resources.md`); otherwise the request is refused
  (`400` malformed id, `404` unknown or deleted) and nothing is created. The room is stored on the
  `QueueTicket`.
- The doctor and room are locked and validated inside the registration transaction,
  so a concurrent delete cannot slip through (`FR-CLIN-10`).
- The doctor and room lists come from `GET /doctors` and `GET /rooms` (`api/clinic-resources.md`).
- **Planned with `F-09`:** `FR-MASTER-10` `GET /queue/master-view` returns, for every ticket, `doctor` (`{ doctor_id, full_name }`)
  and `room` (`{ room_id, name }`) so staff see where each patient is going. Deleted doctors and rooms
  still resolve for existing tickets; a ticket issued before `F-17` has `room: null`.
- The patient's live ticket shows the room (`FR-QUEUE-08`).

## Gaps affecting this domain

| Gap | Open question |
|---|---|
| OCR provider, upload constraints (multipart, size, formats), PII retention | Resolved: Tesseract.js, JPEG/PNG, 5 MiB, in-memory only (`OQ-20` / `D-05`) |
| Unregistered walk-ins have no `Patient`/`Appointment`, but `QueueTicket` requires both | Resolved: guest `Patient` row (`OQ-04`) |
| `queue_number` prefix/reset cadence (`B-014`) | Resolved: `B-###` per doctor and local day (`OQ-16`) |
| Estimated-wait formula for the live view | Resolved for F-08: sum active-ticket durations ahead (`OQ-17`) |
| Realtime delivery for the live view | Resolved for F-08: 5-second polling, 10-second maximum delay (`OQ-18`) |
| Queue reordering tie-break and concurrency safety of call-next | `OQ-13` |
| Emergency-override impact **preview** is promised by the spec but has no route | `OQ-19` |
| Room capacity pause check has no capacity rule or route (rooms themselves exist since `F-17`) | `OQ-05` |