---
id: F-10
title: Emergency Override
spec_status: complete
delivery_status: tested
blocked_by: []
parent: docs/SPEC.md
related: [api/walkin-queue.md, data-model/queue.md, features/F-13-analytics.md]
rules: [BR-05, BR-04]
depends_on: [F-09]
last_verified: 2026-12-21
---

# F-10 — Emergency Override

## Purpose

Let staff move a patient to the front of the queue with a mandatory, auditable reason — and see the
consequences before committing.

## In scope

Reason capture (quick-select or free text), impact preview, front-of-queue reordering, override
bookkeeping, abuse-monitoring data.

## Out of scope

The general queue advancement (`F-09`), compliance review of override abuse (`F-12`).

## Decisions (2026-12-21)

`OQ-13` and `OQ-19` were blockers. Both are now decided:

1. **Ordering.** An override puts the ticket behind emergencies already waiting and ahead of every
   ordinary waiting ticket. Emergencies are served first-come among themselves.
2. **Renumbering.** The waiting (`waiting`/`called`) tickets get consecutive `current_position`s from the
   in-progress ticket's position + 1 (1 if nobody is in consultation). `original_position` never changes.
3. **Concurrency.** The override takes the doctor-day lock (`apps/api/src/queue/locks.ts`), the same one
   call-next, check-in, booking and walk-in registration take. The request names the waiting order its
   preview showed (`expected_waiting_ticket_ids`). If that has changed, it returns `409` with a fresh
   preview and changes nothing.
4. **Eligibility.** Only today's `waiting` or `called` tickets that are not already emergencies. Not a
   ticket in consultation, and not a booking whose patient has not checked in.
5. **No undo.** An override is final and audited.
6. **Preview.** `GET /queue/emergency-override/preview?ticket_id=` lists the displaced tickets. Each
   moves back one place and waits longer by the target's service duration, the same arithmetic as the
   F-08 wait estimate.
7. **Reasons.** One free-text reason, not blank, at most 500 characters, stored as typed. The quick-reason
   chips (Medical Emergency / Doctor Referral / Admin Priority) fill the text box (design:
   `frontend/staff-emergency-override-prototype.png`).
8. **No WhatsApp notice.** The design's "Notify displaced patients via WhatsApp" checkbox is not built:
   there is no WhatsApp channel, and `F-14` is Web Push only.

## Requirements

| ID | Requirement | API |
|---|---|---|
| `FR-OVR-01` | Override requires a non-blank reason; quick-reason chips (Medical Emergency / Doctor Referral / Admin Priority) fill it (`BR-05`) | `POST /queue/emergency-override` |
| `FR-OVR-02` | The selected ticket moves to the front of its doctor's waiting tickets immediately, behind emergencies already waiting (decision 1) | `POST /queue/emergency-override` |
| `FR-OVR-03` | Before confirming, staff can preview who is bumped and by how many places and minutes; a confirm based on an outdated preview is refused | `GET /queue/emergency-override/preview` |
| `FR-OVR-04` | `is_emergency_override`, `override_reason`, `override_by_staff_id` and `original_position` are persisted | `POST /queue/emergency-override` |
| `FR-OVR-05` | Every override is logged for abuse monitoring (`BR-05`) and visible in the audit log | → `F-15` |
| `FR-OVR-06` | Overrides respect the same doctor/day scope as the queue under `BR-04` | `POST /queue/emergency-override` |
| `FR-OVR-07` | Only admins may override (`BR-07`); patients cannot | both routes |

## Acceptance criteria

1. **Given** a waiting ticket, **when** an override is posted without a reason, **then** the request is
   refused and no reorder happens (`BR-05`).
2. **Given** a valid reason, **when** the override commits, **then** the ticket is first among the
   doctor's waiting tickets (behind any earlier emergency) while `original_position` retains its issue
   value, and the waiting positions are consecutive.
3. **Given** a queue of 5, **when** the preview is requested, **then** it lists the displaced tickets and
   the delay for each, and the preview itself changes no state.
4. **Given** a patient session, **when** it attempts an override, **then** the response is `403`.
5. **Given** an override, **when** the audit trail is read, **then** actor, reason and timestamp are
   present.
6. **Given** a preview, **when** another ticket joins or leaves the waiting list before confirm, **then**
   confirm returns `409` with a fresh preview and nothing changes.
7. **Given** a ticket in consultation, completed, or already an emergency, **when** an override is
   posted, **then** the response is `409` and nothing changes.
8. **Given** an earlier emergency is waiting, **when** a second ticket is overridden, **then** it is
   placed directly behind the earlier emergency.

## Test plan

| Level | What | Fixtures |
|---|---|---|
| Unit | reorder function: displaced positions and delay arithmetic | `queue-ordering` |
| Integration | a blank reason is refused; the reason is stored verbatim | none |
| Integration | override moves to front; `original_position` unchanged | `queue-day` |
| Integration | preview is side-effect free (snapshot state before/after) | `queue-day` |
| Concurrency | override racing a call-next leaves consistent, gap-free positions | `queue-day` |
| Negative | missing reason; patient actor; ticket from another doctor/day | `patient-booker` |

## Open questions

None. `OQ-13` and `OQ-19` are decided for this feature (see Decisions).

## Implementation status

**Built and tested 2026-12-21.** `apps/api/src/queue/override.ts` (ordering and renumbering, pure) and the
two routes in `apps/api/src/queue/routes.ts`. The **Emergency override** button and dialog are on
`/staff/queue` (`apps/web/src/app/staff/queue/override-dialog.tsx`). Tests: `queue-override.integration.test.ts`
(13, including the race with call-next), `f10-override-ui.cy.ts` (8, mocked), `f10-override-e2e.cy.ts`
(unmocked). The `F-08` follow-up is done: `f08-live-queue-e2e.cy.ts` shows a displaced patient's view
gaining one patient ahead. `FR-OVR-05` is read through the audit log (`F-15`); the
Reports page's per-staff count was removed 2027-01-03.

## Commit scope

`feat(F-10): emergency override with reason and impact preview`