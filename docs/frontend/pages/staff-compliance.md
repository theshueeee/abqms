---
id: FRONTEND-STAFF-COMPLIANCE
title: Staff Compliance — Suspension Mediation Portal
status: implemented
parent: docs/frontend/_overview.md
related: [features/F-25-simpler-account-review.md, features/F-19-suspension-mediation-portal.md, features/F-12-flagging-and-suspension.md, api/accounts.md]
last_verified: 2026-12-30
---

# Staff Compliance — Suspension Mediation Portal

`F-19` replaces the `F-12` two-list page (Flagged for review / Suspended accounts) on the same route.
The two-list layout and its `f12-compliance-ui.cy.ts` assertions are retired when `F-19` ships.

## Figma reference

- Screenshot reference: `docs/frontend/staff-mediation-prototype.png` ("Suspension Mediation Portal",
  supplied 2026-12-21). No Figma node has been inspected yet.
- Deliberate departures from the screenshot, decided in `F-19`:
  - There is no **Escalate to Management** link (decision 2).
  - "System Auto-Action: Account Suspended" reads **Flagged automatically**, because the system never
    suspends.
  - The sidebar keeps the existing staff navigation. The page stays under **Account review**, not
    "Reports", and the screenshot's Dashboard, Appointments and Emergency Entry are not built here.

## Application mapping

- Route: `/staff/compliance?tab=suggested|suspended&q=&page=&patient=`
- Role: Admin only. Patient sessions redirect to `/patient/dashboard`, and missing sessions go to
  `/login` (`BR-07`).
- Owning feature: `F-19` (built on `F-12`); suggestions and concern levels by `F-20`; simplified by `F-25`
- Entry: staff navigation item **Account review**
- Exit actions: the review actions in the panel

## Layout and components

### Desktop (≥ 1024px)

- **Header:** the title "Suspension Mediation Portal" and the subtitle "Review accounts suggested
  for missed visits and late cancellations, and suspend or unsuspend them."
- **Toolbar card:** a search input ("Search patient name or IC...") and a segmented tab control
  `Suggested · Suspended`, each showing its count.
- **Table card:**
  - Columns are Patient (initial avatar and name), IC Number, Issues and Last Action.
  - Issues uses an icon and colour by signal: red warning triangle for late cancellations,
    amber flag for no-shows, teal info for reschedules.
  - Last Action shows a short label ("Suspended by <admin>", "Reinstated by <admin>", or an older flag or warning) with the date on a second line.
  - The selected row gets a teal left border and a light teal background.
  - The footer reads "Showing 1 to 10 of 45 entries", with Previous and Next.
- **Review panel** (about 420px, slides over the right of the table, with a close ×):
  1. **Patient card:** initial avatar, name, `IC • phone`, and a status chip (Suspended red, Active teal).
  2. **Incident Timeline:** a vertical line with dots, red for moderation events and grey for
     behaviour events. Each event shows `DATE • SOURCE` (System, admin name, Late Cancellation,
     No-show, Reschedule), a bold title, and detail lines. Moderation events can carry a tag such as
     "Suspicious Pattern" (the flagging reason). Cancellations read `Reason: "…" (Cancelled 15 mins
     prior)`, or "Reason: None provided".
  3. **Action footer**, one button at most:
     - Suggested: **Suspend Account** (full width, filled red).
     - Suspended: **Unsuspend Account** (full width, filled teal).
     - Anything else: the line "No action needed. Showing history only."

### Mobile (< 768px)

- The search and tabs stack, and the tabs scroll horizontally inside their own control.
- The table becomes a list of cards: name and IC, then the signal, then the last action.
- The review panel opens as a full-screen sheet with a back button.
- No horizontal page scrolling at 390px.

### Concern level (`F-20`)

A chip, "High concern" (red), "Medium concern" (amber) or "Low concern" (grey), sits under Issues on
each row and beside the status chip in the panel. The panel also lists every count, for example "3 no-shows,
1 late cancellation in 90 days".

### AI summary (`F-20`)

- **Card:** between the patient card and the timeline, for suggested and suspended patients. It starts as
  a **Summarise with AI** button. The result shows the summary as plain text, "Suggested action: <action>" and
  "AI-generated. Check the timeline before deciding." The counts and concern level sit just above, in the patient card.
- **Loading:** the button reads "Summarising..." and is disabled. Every review action stays usable.
- **Error:** the API's message with **Try again**.
- **Not set up:** the button is hidden. A saved summary still shows.
- **Agreement:** under the page subtitle, "Admins followed 14 of 17 AI suggestions (82%)" or "No AI suggestions
  reviewed yet". It is hidden when the service is off and nothing was ever reviewed.
- The suggestion presses nothing. An answer for a patient who is no longer open is dropped.

## States and behavior

- **Loading:** table skeleton rows, and a timeline skeleton in the panel.
- **Empty:**
  - "No suggested accounts right now." / "No suspended accounts."
  - A search with no match: "No patients match "<q>"."
- **Error:** a retryable alert with **Try again** for the table or the panel, each on its own.
- **Confirm:** Suspend asks for confirmation and says the patient cannot sign in or book. Unsuspend does not ask.
- **Saving:** the action is disabled.
- **Success:**
  - A status message ("Account suspended: Khairul Anwar") is shown.
  - The table and counts refetch, and the panel stays open with the new status
    and timeline.
  - If the patient left the current tab, the row disappears but the panel stays until it is closed.
- **`409`:** the message is shown and the panel and table reload.
- **Session expired:** `401` goes to `/login`.

## Integration

| Purpose | Request |
|---|---|
| Table | `GET /api/accounts/review?status=&q=&page=` |
| Panel | `GET /api/accounts/:id/timeline` |
| Suspend | `PATCH /api/accounts/:id/suspend { expected_status, summary_id? }` |
| AI summary | `POST /api/accounts/:id/ai-summary`; every action also sends `summary_id` when a summary is on screen |
| Unsuspend | `PATCH /api/accounts/:id/reinstate { expected_status, summary_id? }` |

The role is read from `GET /auth/me`, and nothing loads until it is confirmed as `admin`.

## Accessibility

- The tabs are a `tablist` with counts in their names ("Suspended, 2").
- The table is a real `table`. Each row is reachable by keyboard, and Enter opens the panel.
- The panel is a labelled dialog ("Mediation review for <name>"). Focus goes to the patient name on
  open and back to the row on close.
- The timeline is an ordered list, and each event's date is in a `time` element.
- Status and errors use `role="status"` / `role="alert"`. Status chips carry text, not colour alone.

## Acceptance criteria

1. The desktop layout matches the screenshot reference with the departures listed above.
2. The mobile layout follows the card and sheet behaviour with no horizontal page scrolling at 390px.
3. Every state above is implemented, and admin-only access is enforced by the API.
4. `F-19` API integration tests and `f19-mediation-ui.cy.ts` pass.
