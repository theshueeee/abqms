---
id: FRONTEND-STAFF-QUEUE
title: Staff Queue (Master View)
status: implemented
parent: docs/frontend/_overview.md
related: [features/F-09-master-view-call-next.md, api/walkin-queue.md, frontend/pages/walk-in-registration.md]
last_verified: 2026-12-21
---

# Staff Queue (Master View)

Built 2026-12-21 (`F-09`). There is no Figma frame; it follows the staff Settings and Compliance cards.

## Application mapping

- Route: `/staff/queue`, linked as "Queue" in staff navigation and from the walk-in confirmation.
- Role: admin only. The page checks `/auth/me` (patients go to `/patient/dashboard`, no session to
  `/login`); the API stays authoritative (`BR-07`).

## Layout and components

- Header: "Queue" and today's clinic date. A doctor filter appears when there is more than one doctor.
- One card per doctor: name, "Now serving" and the waiting count, the **Call next** button, then three
  columns — Waiting, In progress, Completed — stacked on mobile.
- Each ticket shows its queue number, patient name, service, room, doctor and the time it arrived, was
  called or finished. Emergency and Called tickets carry a badge.
- The button says what it will do: `Call A-003`, `Finish A-002 and call A-003`, `Finish A-002`, or a
  disabled `Call next` when nobody is waiting or in consultation.

## States and behavior

- Polls `GET /api/queue/master-view` every 5 seconds, paused while the tab is hidden (`OQ-18`).
- Loading; load failure with `Try again`; a later failed refresh keeps the last data with a warning.
- Call next sends the ticket on screen as `expected_current_ticket_id` and is disabled while the request
  runs, so one press is one request (`NFR-UX-01`). The response's doctor entry replaces the card at once.
- Results: "Now serving A-003.", "Consultation finished. No one else is waiting.", "No one is waiting."
  (no-op), or, on `409`, "The queue had already moved on. It has been refreshed; check it and try again."

## Emergency override (`F-10`)

- Each waiting ticket that is not already an emergency has an **Emergency** button. It opens a dialog
  titled "Emergency override for <number>, <patient>".
- Reason: radio options Medical Emergency, Doctor Referral, Admin Priority and Other. Other shows a text
  box (at most 500 characters). **Confirm override** stays disabled until a reason is given.
- Impact preview, loaded from `GET /api/queue/emergency-override/preview` when the dialog opens: the
  ticket's new place, then each displaced ticket as "B-004 Jane Tan: place 2 → 3, +15 min", or "Nobody
  is displaced." when it is already first.
- Confirm sends the preview's `waiting_ticket_ids`. It is disabled while the request runs. On success the
  dialog closes, the response's doctor entry replaces the card, and the message reads
  "B-007 moved to the front of the queue."
- On a stale `409` the dialog shows the new preview with "The queue changed. Check the new impact and
  confirm again." Other `409`s close the dialog with the server's message and refresh the queue.
- Emergency tickets keep the rose "Emergency" badge. Polling continues while the dialog is open.

## Follow-ups (`F-16`)

Each completed ticket has a **Book follow-up** link that opens the `F-18` booking panel with that patient
fixed, the ticket's doctor if still active, and the next clinic day. A success message reads "Booked a
follow-up for <patient> with <doctor> on <date, time>". Follow-up tickets carry a "Follow-up" tag.

## Integration

- `GET /api/queue/master-view`, `POST /api/queue/call-next`, `GET /api/queue/emergency-override/preview`,
  `POST /api/queue/emergency-override`; client in `apps/web/src/lib/master-view.ts`;
  contract in `api/walkin-queue.md`.
- Tests: `cypress/e2e/f09-master-view-ui.cy.ts` (mocked states, mobile), `cypress/e2e/f09-master-view-e2e.cy.ts`,
  `cypress/e2e/f10-override-ui.cy.ts`, `cypress/e2e/f10-override-e2e.cy.ts`.
