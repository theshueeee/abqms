---
id: F-08
title: Live Queue View (Patient-Facing)
spec_status: complete
delivery_status: shipped
blocked_by: []
parent: docs/SPEC.md
related: [api/walkin-queue.md, data-model/queue.md, requirements/non-functional.md]
rules: [BR-04]
depends_on: [F-07]
last_verified: 2026-12-20
---

# F-08 — Live Queue View (Patient-Facing)

## Purpose

Give a walk-in patient real-time transparency: their position, how many patients are ahead, and an
estimated wait.

## In scope

Patient-facing live queue read, distance-to-turn, estimated wait, realtime delivery to the browser,
privacy scoping.

## Out of scope

Queue mutation (`F-09`, `F-10`), staff Master View.

## Blockers

- `OQ-17` — resolved for F-08: estimated wait sums expected service durations for active tickets
  ahead. F-13 analytics formulas remain open.
- `OQ-18` — resolved for F-08: the patient client polls every 5 seconds with a maximum
  commit-to-view delay of 10 seconds. F-09 uses the same transport (decided 2026-12-21).
- `OQ-16` — resolved: queue numbers use `B-###` per doctor and clinic-local day.

## Requirements

| ID | Requirement | API |
|---|---|---|
| `FR-QUEUE-01` | The patient sees their own ticket's position and status | `GET /queue/live/:doctor_id` |
| `FR-QUEUE-02` | **Distance-to-turn** = number of tickets ahead in the same doctor's queue | `GET /queue/live/:doctor_id` |
| `FR-QUEUE-03` | An estimated wait is shown, derived from `OQ-17`'s formula | same |
| `FR-QUEUE-04` | Updates reach the patient without manual refresh (`NFR-RT-01`) | per `OQ-18` |
| `FR-QUEUE-05` | The response never exposes other patients' identity data. Beyond counts and the caller's own ticket, it shows only queue numbers and statuses (`FR-QUEUE-09`) | same |
| `FR-QUEUE-06` | The live view is scoped per doctor and per day | same |
| `FR-QUEUE-07` | An emergency override is reflected in the patient's view (`F-10`) | same |
| `FR-QUEUE-08` | The patient sees the room on their ticket, when it has one (decided 2026-12-20) | same |
| `FR-QUEUE-09` | The patient sees the number being served, and the numbers and statuses of the tickets ahead (decided 2026-12-20) | same |

## Acceptance criteria

1. **Given** a patient with 3 tickets ahead, **when** the live view is fetched, **then**
   `distance_to_turn = 3`.
2. **Given** the queue advances, **when** call-next succeeds, **then** the patient's view updates within
   the `NFR-RT-02` budget without a manual refresh.
3. **Given** patient A queries the queue, **when** the payload is inspected, **then** no other patient's
   name, ID or contact detail is present.
4. **Given** an emergency override jumps another patient ahead, **when** the view updates, **then**
   `distance_to_turn` increases accordingly and the position change is not silently swallowed.
5. **Given** an active ticket exists for the patient, **when** the patient polls every 5 seconds,
   **then** queue state changes appear within 10 seconds of the database change.

## Test plan

| Level | What | Fixtures |
|---|---|---|
| Unit | distance-to-turn counting, including ties and override bumps | `queue-ordering` |
| Unit | ETA formula boundaries (0 ahead, N ahead) once `OQ-17` is fixed | `queue-ordering` |
| Integration | live view reflects call-next within the realtime budget | `staff-admin`, `queue-day` |
| Security | response contains no other-patient PII | `queue-day` |
| E2E | two browser sessions: staff calls next, patient view updates | `queue-day` |

## Open questions

`OQ-17` (F-13 analytics only) · `OQ-18` (F-09 transport only).

## Implementation status

**Built 2026-12-20:** `/patient/queue`, the dashboard queue card and the API fields for `FR-QUEUE-08` and
`FR-QUEUE-09` (`frontend/pages/patient-live-queue.md`). The feature stays `built` until `F-10` supplies the
real override action. Real call-next exists since `F-09` (2026-12-21): `queue-master.integration.test.ts`
shows the live queue following it. The end-to-end test still completes a ticket directly in the database,
because call-next would also start the next patient.

**Tested 2026-12-21:** with `F-10` built, `f08-live-queue-e2e.cy.ts` overrides a later walk-in through the
real API and the patient's open view moves from 0 to 1 patient ahead without a reload (`FR-QUEUE-07`).

## Commit scope

`feat(F-08): patient live queue view with distance-to-turn`