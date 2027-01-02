---
id: F-05
title: Check-in & Late Handling
spec_status: complete
delivery_status: shipped
blocked_by: [queue model]
parent: docs/SPEC.md
related: [api/appointments.md, index/business-rules.md, features/F-06-reschedule-and-cancel.md]
rules: [BR-03]
depends_on: [F-04]
last_verified: 2026-12-29
---

# F-05 — Check-in & Late Handling

## Purpose

Enforce the check-in window (30 minutes before to 15 minutes after the slot) and route late arrivals into the reschedule prompt.

## In scope

Check-in inside the window, `no_show` handling (including unattended bookings), the new-booking prompt, visible
status effect on the patient view.

## Out of scope

The reschedule transaction itself (`F-06`), AM walk-in registration (`F-07`).

## Blockers

Resolved: `OQ-14` (timezone), `OQ-21` (check-in actor), and the `F-06` dependency (the decline path
`FR-CHKIN-03` is implemented and tested). The remaining blocker is a dependency block, not an open
question:

- The **queue model** — `QueueTicket` is now part of the F-07 implementation; successful F-05
  check-in creates or reuses the queue projection (`FR-CHKIN-05`).

## Decision

Resolved on 2026-11-21, alongside `OQ-14` and `OQ-21`:

- **Window.** Check-in is accepted in
  `[scheduled_datetime - 30 minutes, scheduled_datetime + 15 minutes]`. Both
  boundaries are **inclusive**: a check-in at exactly -30:00 or +15:00 succeeds, and one millisecond
  outside fails.
- **Early check-in (changed 2027-01-03).** The window opens 30 minutes before the slot, so a patient
  who arrives early need not wait for the slot time; anything earlier is refused. It opened at the slot
  time until 2026-12-29, then 15 minutes before. Slots are 30 minutes apart, so neighbouring windows now
  overlap: the queue follows check-in order, so an early patient can be queued ahead of a patient with an
  earlier slot who checks in later.
- **Late arrival.** Missing the window sets `status = no_show` and returns a reschedule prompt.
- **Unattended bookings become `no_show` (`OQ-24`).** A booked appointment nobody checks in moves to
  `no_show` when its window ends. The API's sweep runs at startup and every minute after that
  (`FR-CHKIN-07`). A check-in attempted after the window, before the sweep has run, makes the same
  transition itself and returns the reschedule prompt.
- **Repeat check-in.** A second check-in on an already-`checked_in` appointment is refused with
  `409`, so that a single check-in can never create more than one queue entry once the queue model
  lands.
- **Actor.** The owning patient or any active admin may check
  in (`OQ-21`).

## Requirements

| ID | Requirement | API |
|---|---|---|
| `FR-CHKIN-01` | Check-in is accepted only from 30 minutes before to 15 minutes after `scheduled_datetime` (`BR-03`) | `POST /appointments/:id/checkin` |
| `FR-CHKIN-05` | Check-in sets `Appointment.status = checked_in` and is reflected in Master View | `POST …/checkin` → `F-09` — the check-in ticket is listed in Master View |
| `FR-CHKIN-02` | Missing the window sets `no_show` and returns a reschedule prompt | `POST /appointments/:id/checkin` |
| `FR-CHKIN-03` | A missed visit stays `no_show`: the prompt offers only a new booking, and cancelling a `no_show` is refused (`OQ-25` reversed 2026-12-23: a missed visit stays a no-show) | `PATCH /appointments/:id/cancel` → `409` |
| `FR-CHKIN-04` | Check-in is rejected for `cancelled` / `no_show` / `completed` appointments | `POST …/checkin` |
| `FR-CHKIN-06` | Only the owning patient (if `OQ-21` allows) or staff may check in | `POST …/checkin` |
| `FR-CHKIN-07` | A `pending` or `confirmed` appointment whose check-in window has ended becomes `no_show` without anyone acting, within a minute; each move is audited as `appointment.no_show` by `system` (`OQ-24`) | sweep in the API process |

## Acceptance criteria

1. **Given** a confirmed appointment, **when** check-in happens 10 minutes after the slot time, **then**
   it succeeds and status becomes `checked_in`.
2. **Given** the same appointment, **when** check-in is attempted 16 minutes after the slot time, **then**
   it is refused and the status becomes `no_show` with a reschedule prompt in the response.
3. **Given** a `no_show` appointment, **when** a cancel is attempted, **then** it is refused with `409` and
   the appointment stays `no_show`; the prompt offers only **Book a new time**.
4. **Given** a `cancelled` appointment, **when** check-in is attempted, **then** it is refused.
5. **Given** a successful check-in, **when** Master View is fetched, **then** the appointment appears as
   arrived without a page reload requirement (`NFR-RT-01`).

## Test plan

| Level | What | Fixtures |
|---|---|---|
| Unit | window boundary at exactly 15:00 minutes — inclusive at -15:00.000 and +15:00.000, refused one millisecond outside | `appointment-window` |
| Integration | check-in inside/outside window | `patient-booker` |
| Integration | cancelling a `no_show` is refused; the sweep moves unattended bookings (`no-show-sweep.integration.test.ts`) | `patient-booker` |
| Integration | Master View lists the check-in ticket (`queue-master.integration.test.ts`) | `staff-admin`, `patient-booker` |
| Negative | non-owner check-in; already-completed check-in | `patient-other` |
| Negative | check-in more than 30 minutes before the scheduled time | `patient-booker` |
| Negative | repeat check-in on a `checked_in` appointment | `patient-booker` |
| Integration | a failed ticket leaves the visit `confirmed` with no ticket; parallel check-ins get different numbers | `appointments.integration.test.ts` |
| UI | every dashboard check-in state and declining a missed visit | `cypress/e2e/f05-checkin-ui.cy.ts` |
| E2E | booked visit checked in at its start time, ticket shown | `cypress/e2e/f05-checkin-e2e.cy.ts` |
| Integration | audit row written for a `checked_in` and a `no_show` transition | `patient-booker` |

## Open questions

None outstanding. `OQ-24` (the `no_show` sweep) was decided on 2026-12-23 and built as `FR-CHKIN-07`.

## Implementation status

The check-in endpoint `POST /appointments/:id/checkin` is implemented with the window, actor,
terminal-state and repeat-check-in rules above, and successful check-in creates or reuses the queue
ticket projection. A `no_show` can no longer be cancelled; the decline path (`OQ-25`) was removed on
2026-12-23. Master View exists since F-09 (2026-12-21) and lists every ticket of the day; since 2026-12-24
`queue-master.integration.test.ts` checks that a patient's check-in appears there (`FR-CHKIN-05`).

Since 2026-12-21 the status change and the queue ticket are saved in one transaction, and patients check
in from the dashboard (`frontend/pages/patient-dashboard.md`). A missed visit offers only a new booking
(`OQ-25` reversed 2026-12-23).

## Commit scope

`feat(F-05): 15-minute check-in window and late handling`