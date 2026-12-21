---
id: DATA-QUEUE
title: Data Model — Queue
status: active
parent: docs/SPEC.md
related: [data-model/_overview.md, index/business-rules.md, features/F-09-master-view-call-next.md]
last_verified: 2026-12-22
---

# Data Model — Queue

## `QueueTicket`

| Field | Type | Notes |
|---|---|---|
| `ticket_id` | UUID (PK) | |
| | `appointment_id` | FK → `Appointment` (1:1) | Non-null; enforced by a unique foreign key |
| `patient_id` | FK → `Patient` | Required; guest walk-ins use a guest `Patient` row (`OQ-04`) |
| `doctor_id` | FK → `Doctor` | `data-model/clinic-resources.md` |
| `room_id` | FK → `Room`, nullable | Null only on tickets with no room: issued before `F-17`, or from a PM booking check-in |
| `queue_date` | Date | Local clinic calendar day, written as UTC midnight of that day by `queueDateFor()` (`queue/locks.ts`). Raw SQL reads it as the clinic date (`OQ-14`) |
| `queue_number` | String | `B-###`, reset per doctor per local clinic day (`OQ-16`) |
| `queue_status` | Enum(`waiting`, `called`, `in_progress`, `completed`, `no_show`) | Distinct from `Appointment.status`; see mapping note below |
| `is_emergency_override` | Boolean | |
| `override_reason` | String? | Mandatory when `is_emergency_override` (`BR-05`) |
| `override_by_staff_id` | FK → `Staff` (nullable) | |
| `original_position` / `current_position` | Int | Ties broken by `created_at`, then `ticket_id` (`OQ-13`) |
| `checkin_method` | Enum(`ocr`, `manual`) | `qr` removed by `OQ-23` |
| `ocr_id_type` / `ocr_id_number` | String? | Overlaps `Appointment.walkin_*` |
| `is_checkin_verified` | Boolean | |
| `called_at` / `arrived_at` / `completed_at` | DateTime? | |
| `created_at` / `updated_at` | DateTime | |

## Status mapping (two parallel state machines)

| Concept | `Appointment.status` | `QueueTicket.queue_status` |
|---|---|---|
| Booked, not yet arrived | `pending` / `confirmed` | *(no ticket)* |
| Arrived | `checked_in` | `waiting` |
| Called to room | `checked_in` | `called` |
| In consultation | `checked_in` | `in_progress` |
| Consultation finished | `completed` | `completed` |
| Did not arrive | `no_show` | `no_show` |

`Appointment.status` is authoritative (`OQ-11`). A successful F-04 booking is `confirmed`; queue
status is projected after check-in and queue actions. F-09 owns the runtime projection.

## Ordering rules

- `original_position` is frozen at ticket issue.
- `current_position` changes on emergency override (`F-10`). Call-next does not rewrite positions: it
  changes statuses, and order comes from status plus position.
- Active tickets are ordered by `current_position`, then `created_at`, then `ticket_id` (F-08 live read,
  F-09 Master View and the choice of the next ticket).
- Call-next (`F-09`) runs in one transaction under the doctor-day advisory lock
  (`apps/api/src/queue/locks.ts`), which booking, check-in and walk-in registration also take. It names
  the ticket the caller expects in consultation and is refused with `409` if that has changed (`OQ-13`).
  Overrides (`F-10`) take the same lock.
- An emergency override (`F-10`) places the ticket behind emergencies already waiting and ahead of every
  other waiting ticket, then renumbers the waiting (`waiting`/`called`) tickets' `current_position`
  consecutively from the in-progress ticket's position + 1, or from 1 if nobody is in consultation.
  New arrivals still get `count + 1`, so they join the back.

## Doctor and room links (`F-17`)

The API requires a room for every new walk-in (`FR-WALKIN-15`). The unique key is
`(doctor_id, queue_date, queue_number)`. Details: `data-model/clinic-resources.md`.
