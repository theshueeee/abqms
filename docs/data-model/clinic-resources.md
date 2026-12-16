---
id: DATA-CLINIC-RESOURCES
title: Data Model — Doctors & Rooms
status: active
parent: docs/SPEC.md
related: [data-model/_overview.md, data-model/scheduling.md, data-model/queue.md, features/F-17-doctor-room-management.md]
last_verified: 2026-12-15
---

# Data Model — Doctors & Rooms (`F-17`)

Built in `F-17` stage A (migration `20261215120000_clinic_resources`). This file decides `OQ-02`.

## `Doctor`

| Field | Type | Notes |
|---|---|---|
| `doctor_id` | UUID (PK) | Migrated doctors keep their old `Staff.staff_id` value |
| `full_name` | String | Trimmed, 1–100 characters |
| `created_at` / `updated_at` | DateTime | |
| `deleted_at` | DateTime? | Null means active; set by an admin delete |

A doctor has no email, password, role or session and can never sign in (`BR-08`).

## `Room`

| Field | Type | Notes |
|---|---|---|
| `room_id` | UUID (PK) | |
| `name` | String | Trimmed, 1–100 characters |
| `created_at` / `updated_at` | DateTime | |
| `deleted_at` | DateTime? | Null means active |

No capacity field: the capacity rule is still open (`OQ-05`).

## Uniqueness

`full_name` and `name` are unique ignoring case among rows where `deleted_at IS NULL` (partial unique
index on the lower-cased value), so a deleted name can be reused.

## Relationship changes

| Existing link | Change |
|---|---|
| `Appointment.doctor_staff_id → Staff` | Renamed `doctor_id → Doctor` |
| `QueueTicket.doctor_staff_id → Staff` | Renamed `doctor_id → Doctor`; the unique key becomes `(doctor_id, queue_date, queue_number)` |
| `TimeBlock.doctor_staff_id → Staff` | Renamed `doctor_id → Doctor` |
| *(new)* `QueueTicket.room_id → Room` | Nullable in the column so tickets issued before `F-17` stay valid; the API requires it for every new walk-in (`FR-WALKIN-15`) |

`Appointment` gets no room: PM bookings have none. All doctor and room links use `ON DELETE RESTRICT`;
rows are never hard-deleted, so history keeps resolving names.

## Deletion rules

Soft delete only. Blocking conditions are owned by `FR-CLIN-08`. The doctor-day advisory lock used by
booking, time-blocks and queue-number allocation keys on `doctor_id`. Deletion is serialised by row
locks on `Doctor` and `Room` instead (`api/clinic-resources.md`).

## Migration

1. Create `Doctor` and `Room`.
2. Copy every `Staff` row referenced by an `Appointment`, `QueueTicket` or `TimeBlock` into `Doctor`
   with the same UUID and `full_name`.
3. Keep the seeded `General Clinic Doctor` (`20000000-0000-4000-8000-000000000001`) active. Any other
   copied row is soft-deleted, so history resolves but staff accounts do not appear as selectable
   doctors.
4. Seed one active room, `General Clinic Room`, so walk-ins work before the Settings page exists.
5. Rename the three `doctor_staff_id` columns and repoint their foreign keys and indexes to `Doctor`.
6. Add `QueueTicket.room_id`.

The old `General Clinic Doctor` `Staff` row is left in place. The partial unique indexes exist only in the
migration, because the Prisma schema cannot express them.
