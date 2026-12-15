---
id: API-CLINIC-RESOURCES
title: API — Doctors & Rooms
status: planned
parent: docs/SPEC.md
related: [api/_conventions.md, data-model/clinic-resources.md, features/F-17-doctor-room-management.md, api/walkin-queue.md]
last_verified: 2026-12-15
---

# API — Doctors & Rooms (planned, `F-17`)

**Planned, not built.** Today `GET /doctors` returns every active staff member
(`api/_conventions.md`). `F-17` replaces that source with the `Doctor` table. Permissions follow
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

- `GET /doctors` returns `{ doctors: [{ doctor_id, full_name }] }`, ordered by name. This replaces the
  current `{ staff_id, full_name }` item shape; the field is renamed `doctor_id`, so the booking and
  walk-in web clients change with it.
- `GET /rooms` returns `{ rooms: [{ room_id, name }] }`, ordered by name.
- `POST` bodies are `{ full_name }` (doctor) or `{ name }` (room) and return the created row with `201`.
- `PATCH` accepts the same single field and returns the updated row.
- `DELETE` returns `204`.
- Names are trimmed and must be 1–100 characters (`400` otherwise). A duplicate among non-deleted rows
  returns `409`. Ids must be UUIDs (`400`); a missing or already-deleted id returns `404`.
- A blocked delete returns `409` with `{ "error": "...", "blocking": { "active_tickets": n,
  "upcoming_appointments": n } }` (`upcoming_appointments` is present for doctors only).
- Non-admin writes return `403`; unauthenticated calls return `401` (`BR-07`).
- Deleting and registering use the same doctor-day transaction lock so they cannot race
  (`FR-CLIN-10`). Audit writes are silent (`BR-06`).

## Related renames in other contracts

Planned with `F-17`, each owned by the file named:

- `api/walkin-queue.md`: `/queue/live/:doctor_staff_id` becomes `/queue/live/:doctor_id`; walk-in
  registration requires `doctor_id` and `room_id`.
- `api/appointments.md`: `doctor_staff_id` becomes `doctor_id` in the availability and booking
  requests and the appointment filter, and in the response `doctor` object.
- `api/timeblocks.md`: `doctor_staff_id` becomes `doctor_id`.

The old names stay valid until `F-17` stage A ships.
