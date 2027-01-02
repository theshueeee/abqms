---
id: FRONTEND-PATIENT-LIVE-QUEUE
title: Patient Live Queue
status: implemented
parent: docs/frontend/_overview.md
---

# Patient Live Queue

## Design reference

Screenshot supplied 2026-12-20 ("Live Queue Tracker"). The capture is cut off below `Up Next`; the page
ends there by decision.

![Live queue design](../patient-live-queue-prototype.png)

## Application mapping

- Route: `/patient/queue`
- Role: authenticated patient
- Owning feature: `features/F-08-queue-live-view.md`
- Entry: the `Queue` navigation item, or `View Live Queue` on the dashboard
- Exit: the shell navigation, or `Back to home` when there is no ticket (close button removed 2027-01-02)

## Layout

Inside `PatientShell`, a teal panel that fills the page (2027-01-02) with:

- the title `Live Queue Ticket Tracker`, with a status dot and `Dental Clinic UM` under it (renamed 2027-01-02;
  the screenshot's clinic name was replaced);
- `Now Serving` with the queue number, or `No one is being served right now` (replaced a dash, 2026-12-29);
- `Your Ticket`: queue number, the patient's own name (added 2026-12-29), patients ahead, estimated wait, and the room when the ticket has one
  (added to the screenshot by decision);
- `Up Next`: the tickets ahead in queue order, then the patient's own, marked `YOU`. Two columns on
  mobile, four from the `sm` breakpoint.

## States

| State | What the patient sees |
|---|---|
| Loading | `Loading your queue...` |
| Waiting | Patients ahead and estimated wait, or `You're next` when no one is ahead |
| Called | `It's your turn. Please go in now.` |
| In progress | `Your visit is in progress.` |
| No active ticket | Explanation and `Back to home`; the page keeps checking |
| First load failed | The error and `Try again` |
| Out of date | Last data kept, amber dot and a warning, cleared by the next successful poll |

## Behaviour

- `apps/web/src/lib/use-live-queue.ts` serves this page and the dashboard card.
- The doctor comes from the patient's `checked_in` appointments for today in `Asia/Kuala_Lumpur`, newest
  first; the first with an active ticket is used.
- A poll starts 5 seconds after the previous one finishes, and is abandoned after 10 seconds. Polling
  pauses while the tab is hidden and resumes at once when it is visible. An ended session goes to `/login`.
- Status changes are announced through a polite live region; unchanged polls are silent.

## Integration

`GET /api/appointments` and `GET /api/queue/live/:doctor_id` (`api/walkin-queue.md`). The name comes from the
patient's own appointments; the queue response carries no names (`FR-QUEUE-05`).

## Tests

`cypress/e2e/f08-live-queue-ui.cy.ts` (mocked) and `cypress/e2e/f08-live-queue-e2e.cy.ts` (unmocked).
