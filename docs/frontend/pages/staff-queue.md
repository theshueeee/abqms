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

## Follow-ups (`F-16`)

Each completed ticket has a **Book follow-up** link that opens the `F-18` booking panel with that patient
fixed, the ticket's doctor if still active, and the next clinic day. A success message reads "Booked a
follow-up for <patient> with <doctor> on <date, time>". Follow-up tickets carry a "Follow-up" tag.

## Integration

- `GET /api/queue/master-view`, `POST /api/queue/call-next`; client in `apps/web/src/lib/master-view.ts`;
  contract in `api/walkin-queue.md`.
- Tests: `cypress/e2e/f09-master-view-ui.cy.ts` (mocked states, mobile), `cypress/e2e/f09-master-view-e2e.cy.ts`.
