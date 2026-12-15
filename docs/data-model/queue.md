---
id: DATA-QUEUE
title: Data Model — Queue
status: active
parent: docs/SPEC.md
related: [data-model/_overview.md, index/business-rules.md, features/F-09-master-view-call-next.md]
last_verified: 2026-09-15
---

# Data Model — Queue

## `QueueTicket`

| Field | Type | Notes |
|---|---|---|
| `ticket_id` | UUID (PK) | |
| | `appointment_id` | FK → `Appointment` (1:1) | Non-null; enforced by a unique foreign key |
| `patient_id` | FK → `Patient` | Required; guest walk-ins use a guest `Patient` row (`OQ-04`) |
| `doctor_staff_id` | FK → `Staff` | |
| `queue_date` | Date | Local clinic calendar day; UTC midnight storage convention (`OQ-14`) |
| `queue_number` | String | `B-###`, reset per doctor per local clinic day (`OQ-16`) |
| `queue_status` | Enum(`waiting`, `called`, `in_progress`, `completed`, `no_show`) | Distinct from `Appointment.status`; see mapping note below |
| `is_emergency_override` | Boolean | |
| `override_reason` | String? | Mandatory when `is_emergency_override` (`BR-05`) |
| `override_by_staff_id` | FK → `Staff` (nullable) | |
| `original_position` / `current_position` | Int | Ordering tie-break rule missing — `OQ-13` |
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
- `current_position` changes on emergency override (`F-10`) and on every call-next (`F-09`).
- The F-08 live read orders active tickets by `current_position`, then `created_at`, then
  `ticket_id`. Mutation ordering and concurrency safety when call-next and overrides race remain
  open under `OQ-13`.

## Planned change (`F-17`)

Not built. `QueueTicket.doctor_staff_id → Staff` becomes `doctor_id → Doctor`, and a nullable
`room_id → Room` is added. The column is nullable only so tickets issued before `F-17` stay valid;
the API requires a room for every new walk-in (`FR-WALKIN-15`). The unique key becomes
`(doctor_id, queue_date, queue_number)`. Details: `data-model/clinic-resources.md`.
