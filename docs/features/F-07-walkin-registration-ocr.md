---
id: F-07
title: Walk-in Registration (OCR + Manual)
spec_status: complete
delivery_status: built
blocked_by: []
parent: docs/SPEC.md
related: [api/walkin-queue.md, data-model/queue.md, features/F-08-queue-live-view.md, features/F-17-doctor-room-management.md]
rules: [BR-01, BR-04]
depends_on: [F-03, F-04]
last_verified: 2026-12-15
---

# F-07 — Walk-in Registration (OCR + Manual)

## Purpose

Register an AM walk-in — by OCR ID scan or manual entry — and issue a live virtual queue ticket.

## In scope

ID image → parsed fields, manual fallback, returning-patient ID reuse, atomic `Appointment` +
`QueueTicket` creation, `queue_number` issuance, immediate visibility in Master View.

## Out of scope

Queue progression and call-next (`F-09`), the patient's live view (`F-08`).

## Blockers
Resolved:

- `OQ-04` — unregistered walk-ins use an active guest `Patient` row in the registration transaction.
- `OQ-16` — queue numbers use `B-###` per doctor and local clinic day.
- `OQ-20` / `D-05` — Tesseract.js processes JPEG/PNG uploads in memory with no image retention.
- `OQ-23` — QR is removed; `checkin_method` supports `ocr` or `manual`.

## Requirements

| ID | Requirement | API |
|---|---|---|
| `FR-WALKIN-01` | OCR endpoint accepts an ID image and returns parsed identity fields; the raw image is never echoed back | `POST /walkin/ocr` |
| `FR-WALKIN-02` | Manual registration is always available and is the fallback when OCR fails or is refused | `POST /walkin/register` |
| `FR-WALKIN-03` | A returning patient's `last_known_id_type` / `last_known_id_number` may be reused | `POST /walkin/register` |
| `FR-WALKIN-04` | Registration creates the `Appointment` (`booking_channel = walk_in`) and its 1:1 `QueueTicket` atomically | `POST /walkin/register` |
| `FR-WALKIN-05` | A unique `queue_number` is issued and returned immediately | `POST /walkin/register` |
| `FR-WALKIN-06` | An unregistered walk-in can be registered without a prior patient account (blocked — `OQ-04`) | `POST /walkin/register` |
| `FR-WALKIN-07` | `checkin_method` records `ocr` \| `manual` \| `qr`; `is_checkin_verified` reflects OCR confirmation | `POST /walkin/register` |
| `FR-WALKIN-08` | Registration outside AM mode is refused (`BR-04`) | `POST /walkin/register` |
| `FR-WALKIN-09` | The walk-in counts toward the doctor's daily cap (`BR-01`) — inclusion is undecided (`OQ-15`) | `POST /walkin/register` |
| `FR-WALKIN-10` | The new ticket is visible in Master View immediately | → `F-09` |
| `FR-WALKIN-11` | Registration persists the expanded patient profile and next-of-kin details | `POST /walkin/register` |
| `FR-WALKIN-12` | Auto RN generates Registration No; otherwise staff supplies it | `POST /walkin/register` |
| `FR-WALKIN-13` | Parent-ID use is recorded and participates in returning-patient matching | `POST /walkin/register` |
| `FR-WALKIN-14` | Staff UI collects required and optional registration, contact, next-of-kin, and UM-student fields; age is derived from DOB | `/staff/walk-ins` |
| `FR-WALKIN-15` | **Planned (`F-17`).** Registration requires an active visiting doctor (`doctor_id`) and an active visiting room (`room_id`), chosen independently; a missing, unknown or deleted doctor or room is refused and creates no `Appointment` or `QueueTicket` | `POST /walkin/register` |
| `FR-WALKIN-16` | **Planned (`F-17`).** The staff form loads the doctor and room lists, requires one of each, and blocks submission with a clear message when either list is empty | `/staff/walk-ins` |

## Acceptance criteria

1. **Given** a readable ID image, **when** it is posted to `/walkin/ocr`, **then** the response contains
   parsed fields and no image data.
2. **Given** OCR failure, **when** the staff submits the manual form, **then** registration still
   completes and `checkin_method = manual`.
3. **Given** a manual registration, **when** it commits, **then** exactly one `Appointment` and one
   `QueueTicket` exist, sharing the same `appointment_id`, and a `queue_number` was returned.
4. **Given** a registered walk-in, **when** Master View is next fetched, **then** the ticket appears
   with `queue_status = waiting`.
5. **Given** a partially failing registration (ticket insert fails), **when** the request returns an
   error, **then** no orphan `Appointment` row remains.
6. **Given** staff completes the expanded registration form, **when** they submit, **then** all
   supported details are included in the API request and the issued queue number is shown.
7. **Given** Auto RN is selected, **when** the form is submitted, **then** the manual Registration No
   field is disabled and the API generates the number; otherwise the staff-entered number is required.
8. **Given** a date of birth is entered, **when** it changes, **then** the read-only Age field shows
   the age calculated for the clinic-local date.
9. **Given** the form is opened on a narrow viewport, **when** staff enters the expanded details,
   **then** the form remains usable without horizontal overflow.
10. **Given** (planned, `F-17`) the staff form is opened, **when** it loads, **then** the doctor and
    room selectors list only non-deleted doctors and rooms, and submitting without both is blocked.
11. **Given** (planned, `F-17`) a walk-in is registered with a doctor and room, **when** it commits,
    **then** the `QueueTicket` stores that doctor and room, and a doctor or room deleted a moment
    earlier is refused with no `Appointment` or `QueueTicket` created.

## Test plan

| Level | What | Fixtures |
|---|---|---|
| Unit | ID-field parsing/normalisation from a sample OCR payload | `ocr-samples` |
| Integration | OCR path end-to-end with a stubbed provider | `ocr-stub` |
| Integration | manual path with no existing patient | `walkin-guest` |
| Integration | returning patient reuses stored ID fields | `patient-returning` |
| Integration | atomicity: forced ticket-insert failure leaves no appointment | `db-failpoint` |
| Negative | unsupported file type / oversized upload rejected | `upload-bad` |
| Cypress | expanded form payload, Auto RN, derived age, and mobile layout | `f07-walkin-ui.cy.ts` |
| Integration | (planned, `F-17`) doctor and room required; unknown, deleted or missing ones refused with no orphan rows | `walkin-clinic-resources` |
| Cypress | (planned, `F-17`) doctor and room selectors, empty-list block, payload carries `doctor_id` and `room_id` | `f07-walkin-ui.cy.ts` |

## Open questions
Resolved for implementation: `OQ-04`, `OQ-16`, `OQ-20`, `D-05`, `OQ-23`.

## Implementation status

Manual and OCR registration routes are implemented against Tesseract.js and Prisma. The expanded
staff form is implemented and its focused Cypress suite passes all eight cases. The manual guest
path and PM-mode refusal passed database-backed integration tests against a disposable local
PostgreSQL database with all migrations applied. The expanded-profile migration is now applied to
the configured database, but its integration tests have not been run there. OCR, returning-patient
reuse, atomicity-failure, and queue-number uniqueness validation also remain outstanding, so overall
delivery stays `built`.

### Planned change (`F-17`, 2026-12-15)

Walk-in registration will be reworked so staff choose the visiting doctor and the visiting room,
both from admin-managed lists (`features/F-17-doctor-room-management.md`). This adds
`FR-WALKIN-15` and `FR-WALKIN-16`, replaces `doctor_staff_id` with `doctor_id` in the request, and
adds `room_id`. Once shipped, requests without a room are refused; the legacy-request allowance in
`api/walkin-queue.md` no longer covers the doctor and room fields. Nothing in this section is built yet.

## Commit scope

`feat(F-07): walk-in registration with OCR and manual fallback`