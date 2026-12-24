---
id: F-09
title: Master View & Call-Next
spec_status: complete
delivery_status: shipped
blocked_by: []
parent: docs/SPEC.md
related: [api/walkin-queue.md, data-model/queue.md, requirements/non-functional.md]
rules: [BR-04, BR-06]
depends_on: [F-03, F-07]
last_verified: 2026-12-21
---

# F-09 — Master View & Call-Next

## Purpose

The staff dashboard for the AM queue, and the single-click action that moves the queue forward.

## In scope

Waiting / in-progress / completed grouping, the one-click call-next action and its status transitions,
realtime sync, concurrency safety.

## Out of scope

Emergency overrides (`F-10`), registration (`F-07`). The patient's live ticket already shows the room (`FR-QUEUE-08`).

## Decisions

- `OQ-05` (decided 2026-12-21) — there is no room-capacity rule. `FR-MASTER-05` was removed; rooms are
  shown on tickets only.
- `OQ-11` (decided 2026-11-20) — `Appointment.status` is authoritative. Call-next completes the
  appointment of the visit it finishes; the called ticket's appointment stays `checked_in`.
- `OQ-13` (decided 2026-12-21) — the next ticket is the first `waiting` or `called` ticket by
  `current_position`, then `created_at`, then `ticket_id`. Call-next runs under the doctor-day advisory
  lock and carries `expected_current_ticket_id`, the ticket the caller sees in consultation. If that is no
  longer the in-progress ticket, the press is refused with `409` and nothing changes, so two simultaneous
  presses advance exactly one ticket.
- `OQ-18` (decided 2026-12-21) — Master View polls every 5 seconds, pausing while the tab is hidden.
  Changes appear within 10 seconds (`NFR-RT-02`).

## Requirements

| ID | Requirement | API |
|---|---|---|
| `FR-MASTER-01` | Tickets are grouped as waiting / in-progress / completed for the current day | `GET /queue/master-view` |
| `FR-MASTER-02` | **Call next** is a single action: previous → `Completed`, next → `Ongoing` | `POST /queue/call-next` |
| `FR-MASTER-03` | Call-next completes the finished visit's `Appointment.status`, per `OQ-11` | `POST /queue/call-next` |
| `FR-MASTER-04` | Both surfaces reflect the change without a manual refresh (`NFR-RT-01`) | per `OQ-18` |
| `FR-MASTER-06` | Concurrent call-next requests cannot double-advance the queue or skip a ticket (`OQ-13`): a stale `expected_current_ticket_id` returns `409` | `POST /queue/call-next` |
| `FR-MASTER-07` | Calling next with an empty queue returns a clear no-op response, not an error | `POST /queue/call-next` |
| `FR-MASTER-08` | Only admins may read Master View or call next (`BR-07`) | both |
| `FR-MASTER-09` | Every call-next is audited silently (`BR-06`) | → `F-15` |
| `FR-MASTER-10` | Every ticket in Master View shows its visiting doctor's name and visiting room's name, in all three groups. Names of a doctor or room deleted later still display (history) | `GET /queue/master-view` |

## Acceptance criteria

1. **Given** a queue of 5 waiting tickets, **when** staff presses call next once, **then** exactly one
   request is issued, the previous ticket is `completed` and the new one is `in_progress`.
2. **Given** two staff sessions, **when** both call next at the same moment, **then** exactly one ticket
   advances and no ticket is skipped or duplicated.
3. **Given** an empty queue, **when** call next is pressed, **then** the response is a no-op with no
   state change.
4. **Given** a successful call-next, **when** a patient's live view is open, **then** it updates within
   the `NFR-RT-02` budget.
5. **Given** a non-staff session, **when** Master View is requested, **then** the response is `403`.
6. **Given** a walk-in registered with a doctor and a room, **when** Master View is next
   fetched, **then** its ticket shows that doctor's and room's names; **and given** that doctor or room is
   later deleted, **then** the existing ticket still shows the names.

## Test plan

| Level | What | Fixtures |
|---|---|---|
| Unit | next-patient selection, including emergency overrides and ties | `queue-ordering` |
| Unit | status transition matrix (queue status × appointment status) | `queue-day` |
| Integration | call-next happy path; empty-queue no-op | `queue-day` |
| Concurrency | two parallel call-next calls advance exactly one ticket (transaction/row-lock proof) | `queue-day` |
| Integration | realtime propagation to a subscribed client | `queue-day` |
| Negative | patient session refused on both routes | `patient-booker` |
| Integration | tickets carry doctor and room names, including for soft-deleted ones | `queue-day` |

## Open questions

None. Unattended bookings have no ticket, so they never appear here; since `OQ-24` they also become
`no_show` when their check-in window ends (`FR-CHKIN-07`).

## Implementation status

Built and tested 2026-12-21 on `feat/f09-master-view`. API: `GET /queue/master-view` and
`POST /queue/call-next` in `apps/api/src/queue/routes.ts`; the doctor-day lock is shared by booking,
check-in, walk-in registration and call-next (`apps/api/src/queue/locks.ts`). Web: `/staff/queue`
(`frontend/pages/staff-queue.md`). Tests: `queue-master.integration.test.ts` (grouping, names of deleted
doctors and rooms, transitions, empty no-op, stale refusal, three parallel presses, live-queue
propagation, access, audit), `f09-master-view-ui.cy.ts` and `f09-master-view-e2e.cy.ts`.

Known limits: a `called` ticket is shown as waiting and is called like one (nothing sets `called` yet);
call-next cannot mark a no-show or skip a patient; tickets from earlier days are not shown.

## Follow-up owed to `F-08`

Done: `queue-master.integration.test.ts` shows the patient's live queue following call-next.

## Commit scope

`feat(F-09): master view and single-click call next`