---
id: API-WALKIN-QUEUE
title: API — Walk-in & Queue
status: active
parent: docs/SPEC.md
related: [api/_conventions.md, index/business-rules.md, data-model/queue.md, features/F-07-walkin-registration-ocr.md, api/clinic-resources.md]
last_verified: 2026-12-21
---

# API — Walk-in & Queue

Owns AM walk-in registration (OCR + manual) and the live queue surface.

| Method | Path | Access | Purpose | Feature |
|---|---|---|---|---|
| `POST` | `/walkin/ocr` | **admin only** | Submit an ID image, get parsed fields back | `F-07` |
| `POST` | `/walkin/register` | **admin only** | Manual or OCR-confirmed registration → creates `QueueTicket` | `F-07` |
| `GET` | `/queue/live/:doctor_id` | authenticated patient | Own live queue position, distance-to-turn, and estimated wait | `F-08` |
| `GET` | `/queue/master-view` | **admin only** | Waiting / in-progress / completed dashboard | `F-09` |
| `POST` | `/queue/call-next` | **admin only** | Single-button next-patient trigger | `F-09` |
| `GET` | `/queue/emergency-override/preview` | **admin only** | Impact preview for one waiting ticket; changes nothing | `F-10` |
| `POST` | `/queue/emergency-override` | **admin only** | Move a waiting ticket to the front with a reason | `F-10` |

## Requirements

- `FR-WALKIN-01` `/walkin/ocr` returns parsed identity fields and **never** the raw image.
  A MyKad number is read with or without dashes and returned as 12 digits, or `null` when none is found.
  A number whose first six digits are not a real date also returns `null` (`FR-WALKIN-22`).
  `parsed_fields` also has `full_name`, `date_of_birth` (`YYYY-MM-DD`), `gender` (`Male`/`Female`) and
  `nationality` (`Malaysian`), `home_address`, `home_postcode`, `home_city` and `home_state`, each `null` when not found (`FR-WALKIN-23`).
  `unsure_fields` names the fields whose repeated readings disagreed, so staff can check them.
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
- `FR-PRIV-05` The request needs the consent fields in `api/auth.md` (`F-21`). They replace any consent the
  patient gave before.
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

## Master View and call-next (`F-09`)

`GET /queue/master-view[?doctor_id=]` (admin; `Cache-Control: no-store`) returns
`{ queue_date, doctors: [...] }` for the current clinic-local day. Without `doctor_id` it lists every
active doctor plus any deleted doctor with tickets today; with it, only that doctor (`400` malformed,
`404` unknown). Each doctor entry is `{ doctor_id, doctor_name, current_ticket_id, waiting, in_progress,
completed }`. `waiting` holds `waiting` and `called` tickets in queue order; `completed` is newest first;
`no_show` tickets are left out. Each ticket is `{ ticket_id, appointment_id, is_follow_up, queue_number, status, patient_name, service,
doctor_name, room_name, is_emergency_override, arrived_at, called_at, completed_at }` (`appointment_id` and
`is_follow_up` added by `F-16`). Names of deleted
doctors and rooms still show (`FR-MASTER-10`); `room_name` is `null` for a ticket without a room.

`POST /queue/call-next` (admin) takes `{ doctor_id, expected_current_ticket_id: uuid | null }`, where the
second field is the ticket the caller sees in consultation (`null` if none). In one transaction under the
doctor-day lock:

- If the in-progress ticket is not `expected_current_ticket_id`: `409 { error: "Queue already advanced",
  doctor }`, no change (`FR-MASTER-06`).
- If nobody is in consultation or waiting: `200 { advanced: false, doctor }`, no change (`FR-MASTER-07`).
- Otherwise the in-progress ticket becomes `completed` (with `completed_at`) and its appointment
  `completed`; the first waiting ticket becomes `in_progress` (with `called_at`), its appointment staying
  `checked_in`. Returns `200 { advanced: true, completed_ticket_id, called_ticket_id, doctor }`; either id
  is `null` when there was nobody to finish or to call. Audited as `POST /queue/call-next`
  (`FR-MASTER-09`).

`doctor` is the same entry Master View returns, after the change. `400` for a malformed body, `404` for
an unknown doctor.
- `FR-OVR-01` `/queue/emergency-override` requires a reason (`BR-05`) and moves the ticket to the front
  of its doctor's waiting tickets, behind emergencies already waiting.

## Emergency override (`F-10`)

Both routes are admin only and send `Cache-Control: no-store`. Only today's `waiting` or `called` tickets
that are not already emergencies can be overridden.

`GET /queue/emergency-override/preview?ticket_id=` returns:

```json
{
  "ticket": { "ticket_id", "queue_number", "patient_name", "service", "duration_minutes",
              "current_place", "new_place" },
  "displaced": [{ "ticket_id", "queue_number", "patient_name", "current_place", "new_place",
                  "pushed_to_slot", "delay_minutes" }],
  "waiting_ticket_ids": ["…"]
}
```

Places count from 1 among the doctor's waiting tickets. Each displaced ticket moves back one place and
waits `duration_minutes` longer (the target's service duration, as in the F-08 wait estimate).
`pushed_to_slot` is the queue number that held the ticket's new place before the override.
`waiting_ticket_ids` is the order the preview was computed from.

`POST /queue/emergency-override` body:

```json
{ "ticket_id": "uuid", "reason": "not blank, at most 500 characters",
  "expected_waiting_ticket_ids": ["uuid", "…"] }
```

`override_reason` stores `reason` as typed. The dialog's quick-reason chips (`Medical Emergency`,
`Doctor Referral`, `Admin Priority`) only fill the text. Responses:

- `200 { ticket_id, new_place, doctor }`, where `doctor` is the Master View entry after the change.
- `400` malformed body or missing reason; nothing changes.
- `404` ticket not found or not today's.
- `409 { error, code: "not_waiting" | "already_emergency" }`.
- `409 { error, code: "stale", preview }` when today's waiting tickets no longer match
  `expected_waiting_ticket_ids`; `preview` is a fresh preview.

The write runs in one transaction under the doctor-day lock and renumbers the waiting tickets'
`current_position` (`data-model/queue.md`). Audited as `POST /queue/emergency-override` with `ticket_id`,
`patient_id`, `doctor_id`, `reason`, `original_position`, `previous_position`, `new_position` and
`displaced_count`.

## Walk-in registration request

`POST /walkin/register` retains the existing identity/OCR fields and supports an expanded patient
profile. The expanded request requires `full_name`, `date_of_birth`, `gender`, `home_address`,
`home_state`, `home_office_phone`, `mobile_phone`, `next_of_kin_name`, and
`next_of_kin_contact`. Both phone numbers are required. `registration_no` is required unless
`auto_rn` is true, in which case the server generates it. `registration_date` defaults to the
current clinic-local date.

Optional profile fields include `email`, `title`, `nationality`, `referred_by`, `home_postcode`, `home_city`,
next-of-kin relationship/email/address, and `matric_no`, `year_of_study` (a whole number from 1 to 6, `FR-WALKIN-25`), and `faculty`. Age is derived from date of birth and is returned in
the response; it is not stored separately. Patient Category and photo upload are not part of this
contract.

Race, religion, marital status, education, occupation, OKU and pensioner numbers, and the office address are no
longer collected or stored (`FR-WALKIN-21`, `F-22`). A request that still sends them succeeds and they are ignored.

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
- `FR-MASTER-10` `GET /queue/master-view` returns `doctor_name` and `room_name` for every ticket so staff
  see where each patient is going. Deleted doctors and rooms still resolve for existing tickets; a ticket
  issued before `F-17` has `room_name: null`.
- The patient's live ticket shows the room (`FR-QUEUE-08`).

## Gaps affecting this domain

| Gap | Open question |
|---|---|
| OCR provider, upload constraints (multipart, size, formats), PII retention | Resolved: Tesseract.js, JPEG/PNG, 5 MiB, in-memory only (`OQ-20` / `D-05`) |
| Unregistered walk-ins have no `Patient`/`Appointment`, but `QueueTicket` requires both | Resolved: guest `Patient` row (`OQ-04`) |
| `queue_number` prefix/reset cadence (`B-014`) | Resolved: `B-###` per doctor and local day (`OQ-16`) |
| Estimated-wait formula for the live view | Resolved for F-08: sum active-ticket durations ahead (`OQ-17`) |
| Realtime delivery for the live view | Resolved for F-08: 5-second polling, 10-second maximum delay (`OQ-18`) |
| Queue reordering tie-break and concurrency safety of call-next | Resolved for call-next: queue order, doctor-day lock, `expected_current_ticket_id` (`OQ-13`) |
| Emergency-override impact **preview** is promised by the spec but has no route | Resolved: `GET /queue/emergency-override/preview` (`OQ-19`) |
| Override ordering and concurrency | Resolved: behind earlier emergencies, doctor-day lock, stale-preview `409` (`OQ-13`) |
| Room capacity pause check | Resolved: no capacity rule (`OQ-05`) |