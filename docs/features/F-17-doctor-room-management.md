---
id: F-17
title: Doctor & Room Management (Admin Settings)
spec_status: complete
delivery_status: shipped
blocked_by: []
parent: docs/SPEC.md
related: [api/clinic-resources.md, data-model/clinic-resources.md, features/F-07-walkin-registration-ocr.md, frontend/pages/admin-settings.md]
rules: [BR-07, BR-08]
depends_on: [F-03, F-07]
last_verified: 2026-12-20
---

# F-17 — Doctor & Room Management (Admin Settings)

## Purpose

Let an admin add, edit and delete the clinic's doctors and visiting rooms, and let staff choose a
doctor and a room for each walk-in at registration. Doctors stay non-login resources (`BR-08`).

## In scope

- A `Doctor` table (replaces the staff-linked doctor placeholder, decides `OQ-02`) and a `Room` table.
- Admin-only create / edit / delete of both, with soft deletion and a blocked-deletion rule.
- Read routes that feed the walk-in form's doctor and room selectors.
- The walk-in registration change: doctor **and** room are required (`FR-WALKIN-15`, `FR-WALKIN-16`
  in `F-07`).
- The admin Settings page.

## Out of scope

- Room capacity and the "pause when full" rule (`OQ-05`, owned by `F-09`).
- Doctor working hours, specialities, contact details or photos.
- Fixed doctor-to-room pairing (doctor and room are chosen independently).
- Showing the room on the patient's live ticket, specified by `FR-QUEUE-08` in `F-08`. Showing doctor and room in Master View is specified by `FR-MASTER-10` in `F-09`.
- Room selection for PM online bookings (patients never choose a room or doctor, `FR-BOOK-10`).
- Doctor login (`BR-08`).

## Delivery stages

| Stage | Content | When |
|---|---|---|
| A — Backend + walk-in | `Doctor`/`Room` schema and migration, the routes in `api/clinic-resources.md`, and the `F-07` walk-in changes | With the walk-in rework |
| B — Settings page | `/staff/settings` (`frontend/pages/admin-settings.md`) | Built 2026-12-20, before `F-09` (brought forward from the end of the build order) |

## Requirements

| ID | Requirement | API |
|---|---|---|
| `FR-CLIN-01` | Admin can create a doctor with a `full_name` | `POST /doctors` |
| `FR-CLIN-02` | Admin can rename a doctor | `PATCH /doctors/:id` |
| `FR-CLIN-03` | Admin can delete a doctor; deletion is a soft delete (`deleted_at`) and past appointments, tickets and time-blocks keep showing the doctor's name | `DELETE /doctors/:id` |
| `FR-CLIN-04` | Admin can create a room with a `name` | `POST /rooms` |
| `FR-CLIN-05` | Admin can rename a room | `PATCH /rooms/:id` |
| `FR-CLIN-06` | Admin can delete a room; soft delete, and past tickets keep showing the room's name | `DELETE /rooms/:id` |
| `FR-CLIN-07` | Doctor and room names are trimmed, 1–100 characters, and unique ignoring case among non-deleted records; a duplicate is refused with `409` | create / edit routes |
| `FR-CLIN-08` | Deleting a doctor or room is refused with `409` and the blocking counts while it has active work (see below); it never silently reassigns or cancels anything | `DELETE` routes |
| `FR-CLIN-09` | Any authenticated user can list non-deleted doctors and rooms for selection; writes are admin-only (`BR-07`) | `GET /doctors`, `GET /rooms` |
| `FR-CLIN-10` | The walk-in doctor/room check and a concurrent delete cannot race: registering against an item deleted a moment earlier is refused, never accepted | `POST /walkin/register`, `DELETE` routes |
| `FR-CLIN-11` | Every create, edit and delete is audited silently (`BR-06`, `F-15`) | all writes |
| `FR-CLIN-12` | The admin Settings page lists doctors and rooms and offers add, edit and delete with a confirmation step; patients cannot open it (stage B) | `/staff/settings` |

### What blocks a deletion (`FR-CLIN-08`)

| Item | Blocked while any of these exist |
|---|---|
| Doctor | A `waiting`, `called` or `in_progress` queue ticket for the current clinic-local day; a `pending` or `confirmed` appointment scheduled from now onward |
| Room | A `waiting`, `called` or `in_progress` queue ticket for the current clinic-local day |

Tickets from earlier days never block, because nothing closes them until `F-09` exists. The `409`
body names the item and returns the counts so the admin knows what to clear first.

## Acceptance criteria

1. **Given** an `admin` session, **when** a valid doctor name is posted, **then** the doctor exists and is
   returned by `GET /doctors`.
2. **Given** a patient session, **when** any doctor or room write is attempted,
   **then** the response is `403` and nothing changes.
3. **Given** a doctor named "Dr Lim", **when** "dr lim " is posted, **then** the request is refused with `409`.
4. **Given** a doctor with a waiting ticket today, **when** the admin deletes the doctor, **then** the
   response is `409` with the ticket count and the doctor stays selectable.
5. **Given** a doctor with no active work, **when** the admin deletes it, **then** it disappears from
   `GET /doctors` while an old ticket and appointment still return its name.
6. **Given** a deleted room, **when** a walk-in is registered with that room, **then** the registration is
   refused and no `Appointment` or `QueueTicket` exists.
7. **Given** a delete and a registration for the same doctor racing, **when** both finish, **then** either
   the delete was refused or the registration was refused, never both accepted.
8. **Given** a create, edit or delete, **when** the audit sink fails, **then** the request still succeeds.
9. **Given** the migration runs on a database with existing bookings, **when** it finishes, **then** every
   existing appointment, ticket and time-block still resolves to the same doctor name.
10. **Given** stage B, **when** an admin opens `/staff/settings`, **then** both lists render, and a
    patient is redirected away.

## Test plan

| Level | What | Fixtures |
|---|---|---|
| Integration | create / edit / list doctors and rooms | `staff-admin` |
| Integration | role guard: patient refused on every write | `patient-booker` |
| Integration | duplicate and case-insensitive name refusal; trimming; length bounds | `staff-admin` |
| Integration | delete blocked by an active ticket or upcoming appointment; allowed otherwise | `queue-day` |
| Integration | soft-deleted item hidden from lists but still resolved by history reads | `queue-day` |
| Integration | migration keeps existing appointment/ticket/time-block doctor references | `db-migrated` |
| Concurrency | delete versus walk-in registration (`FR-CLIN-10`) | `queue-day` |
| Integration | audit failure does not fail the write | `audit-fail` |
| Cypress | stage B: add, edit, delete with confirmation; blocked-delete message; non-admin redirect | `f17-settings-ui.cy.ts` |

## Open questions

None blocking. Resolves `OQ-02` (doctor model, decided 2026-12-15). `OQ-05` stays open for the room
capacity rule only.

## Implementation status

**Stage A built and tested 2026-12-15:** schema, migration, the `/doctors` and `/rooms` routes, and the
walk-in doctor and room selectors. `FR-CLIN-01`…`FR-CLIN-11` are covered by
`clinic-resources.integration.test.ts` and `clinic-resources.migration.test.ts`; the walk-in form by
`f07-walkin-ui.cy.ts`.

**Stage B built and tested 2026-12-20:** the Settings page (`FR-CLIN-12`), covered by
`f17-settings-ui.cy.ts` (mocked states) and `f17-settings-e2e.cy.ts` (real API and database).

Design decisions for stage B:

- Settings has a menu with one page per section; doctors and rooms are two cards on the first page.
- Doctors and rooms are a name only, added and renamed in a pop-up dialog. No API or schema change.
- A menu item is added only together with its page.
- All staff pages share one navigation, with a Sign out that ends the session.

Known limit: online booking does not let patients pick a doctor. It uses General Clinic Doctor, or the
earliest-created active doctor if that one is deleted, so a new doctor can be chosen for walk-ins but does
not share online bookings. Changing that is a separate decision (`FR-BOOK-10`).

Known edge: an appointment whose start time has passed no longer blocks deletion, so a doctor can be
deleted while a patient is still inside the 15-minute check-in window. Check-in still works and the ticket
keeps the deleted doctor's name.

## Commit scope

`feat(F-17): admin-managed doctors and rooms`
