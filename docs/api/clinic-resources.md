---
id: API-CLINIC-RESOURCES
title: API — Doctors & Rooms
status: active
parent: docs/SPEC.md
related: [api/_conventions.md, data-model/clinic-resources.md, features/F-17-doctor-room-management.md, api/walkin-queue.md]
last_verified: 2026-12-15
---

# API — Doctors & Rooms (`F-17`)

Built in `F-17` stage A. Permissions follow
`index/roles-and-rbac.md`; error bodies use `{ "error": "message" }` (`OQ-19`).

| Method | Path | Access | Purpose | Requirement |
|---|---|---|---|---|
| `GET` | `/doctors` | authenticated | List non-deleted doctors | `FR-CLIN-09` |
| `POST` | `/doctors` | **admin only** | Create a doctor | `FR-CLIN-01` |
| `PATCH` | `/doctors/:id` | **admin only** | Rename a doctor | `FR-CLIN-02` |
| `DELETE` | `/doctors/:id` | **admin only** | Soft-delete a doctor | `FR-CLIN-03`, `FR-CLIN-08` |
| `GET` | `/rooms` | authenticated | List non-deleted rooms | `FR-CLIN-09` |
| `POST` | `/rooms` | **admin only** | Create a room | `FR-CLIN-04` |
| `PATCH` | `/rooms/:id` | **admin only** | Rename a room | `FR-CLIN-05` |
| `DELETE` | `/rooms/:id` | **admin only** | Soft-delete a room | `FR-CLIN-06`, `FR-CLIN-08` |

## Contracts

- `GET /doctors` returns `{ doctors: [{ doctor_id, full_name }] }`, ordered by name. Staff
  accounts are never listed.
- `GET /rooms` returns `{ rooms: [{ room_id, name }] }`, ordered by name.
- `POST` bodies are `{ full_name }` (doctor) or `{ name }` (room) and return `201` with
  `{ doctor: { doctor_id, full_name } }` or `{ room: { room_id, name } }`.
- `PATCH` accepts the same single field and returns the same shape with `200`.
- `DELETE` returns `204`.
- Names are trimmed and must be 1–100 characters (`400` otherwise). A duplicate among non-deleted rows
  returns `409`. Ids must be UUIDs (`400`); a missing or already-deleted id returns `404`.
- A blocked delete returns `409` with `{ "error": "...", "blocking": { "active_tickets": n,
  "upcoming_appointments": n } }` (`upcoming_appointments` is present for doctors only).
- Non-admin writes return `403`; unauthenticated calls return `401` (`BR-07`).
- Assigning work (walk-in, booking, reschedule, time-block) takes a shared row lock on the `Doctor`, and on
  the `Room` for walk-ins; deleting takes an exclusive one, so they cannot race (`FR-CLIN-10`). The
  doctor-day lock is not enough: rooms are shared between doctors and bookings may be for another day.
- Audit writes are silent (`BR-06`).

## Related contracts

`doctor_staff_id` was renamed `doctor_id` in `api/walkin-queue.md`, `api/appointments.md` and
`api/timeblocks.md`. The old name is no longer accepted.
