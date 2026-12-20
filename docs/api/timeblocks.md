---
id: API-TIMEBLOCKS
title: API — Calendar / Time-Blocks
status: active
parent: docs/SPEC.md
related: [api/_conventions.md, data-model/scheduling.md, features/F-11-timeblock-management.md]
last_verified: 2026-12-20
---

# API — Calendar / Time-Blocks

| Method | Path | Access | Purpose | Feature |
|---|---|---|---|---|
| `GET` | `/timeblocks?doctor_id=` | staff / read-only patient | List blocks for a doctor | `F-11` |
| `POST` | `/timeblocks` | staff | Create a block | `F-11` |
| `DELETE` | `/timeblocks/:id` | staff | Remove a block | `F-11` |

## Requirements

- `FR-TB-01` Creating a block records `doctor_id` and `blocked_by_staff_id`.
- `FR-TB-02` A block requires `start_datetime < end_datetime` and cannot span an existing block for
  the same doctor.
- `FR-TB-03` Blocked windows are excluded from bookable-slot generation (`FR-BOOK-05`).
- `FR-TB-04` `block_reason` is free text (e.g. "Annual Leave", "Academic Duty") with optional `notes`.
- `FR-TB-05` `GET /timeblocks` returns active blocks only; released blocks have `deleted_at` set
  and are excluded from availability and overlap checks.
- `FR-TB-06` `DELETE /timeblocks/:id` releases a block after staff confirmation, records an audit
  event, and returns `404` for an unknown or already released block.
- `POST /timeblocks` accepts `doctor_id`, ISO `start_datetime`, ISO `end_datetime`,
  `block_reason`, and optional `notes`; `DELETE /timeblocks/:id` requires `{ "confirm": true }`.
- Block creation and appointment confirmation use the same doctor-day transaction lock. A block
  cannot overlap a `confirmed` appointment, and an appointment cannot be confirmed inside an active
  block. Both lock the doctor's `Asia/Kuala_Lumpur` day.
- `FR-TB-08` `POST /walkin/register` returns `409` while the doctor is away (`api/walkin-queue.md`).
- `FR-TB-09` For a patient session, `GET /timeblocks` returns only `block_id`, `doctor_id`,
  `start_datetime` and `end_datetime`. Admins receive every field.
- `POST /timeblocks` returns `409` when the range overlaps other time off or a `confirmed`
  appointment (a `checked_in` visit does not block: the patient stays in the queue), `404` for a deleted doctor and `400` when the end is not after the start.

## Notes

- Patients may read blocks (the portal shows doctor availability) but never create or delete them.
- Block creation/deletion must emit audit events (`F-15`) even though `TimeBlock` itself has no
  audit columns.

## Doctor resource (`F-17`)

`doctor_id` refers to the `Doctor` table; an unknown or deleted doctor returns `404` on creation. Deleting
a doctor does not release or remove that doctor's time-blocks; they remain as history.
See `api/clinic-resources.md`.
