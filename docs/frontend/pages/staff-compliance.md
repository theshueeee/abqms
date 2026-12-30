---
id: FRONTEND-STAFF-COMPLIANCE
title: Staff Compliance — Suspension Mediation Portal
status: implemented
parent: docs/frontend/_overview.md
related: [features/F-19-suspension-mediation-portal.md, features/F-12-flagging-and-suspension.md, api/accounts.md]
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

- Route: `/staff/compliance?tab=all|suggested|flagged|suspended|warned&q=&page=&patient=`
- Role: Admin only. Patient sessions redirect to `/patient/dashboard`, and missing sessions go to
  `/login` (`BR-07`).
- Owning feature: `F-19` (built on `F-12`); suggestions and concern levels by `F-20`
- Entry: staff navigation item **Account review**
- Exit actions: the review actions in the panel

## Layout and components

### Desktop (≥ 1024px)

- **Header:** the title "Suspension Mediation Portal" and the subtitle "Manage flagged patient
  accounts, review cancellation patterns, and decide on reinstatement."
- **Toolbar card:** a search input ("Search patient name or IC...") and a segmented tab control
  `All · Suggested · Flagged · Suspended · Warned`, each showing its count.
- **Table card:**
  - Columns are Patient (initial avatar and name), IC Number, Flags / Issues and Last Action.
  - Flags / Issues uses an icon and colour by signal: red warning triangle for late cancellations,
    amber flag for no-shows, teal info for reschedules.
  - Last Action shows a short label ("System flagged", "Suspended by <admin>", "Warned by <admin>",
    "Kept suspended") with the date on a second line.
  - The selected row gets a teal left border and a light teal background.
  - The footer reads "Showing 1 to 10 of 45 entries", with Previous and Next.
- **Review panel** (about 420px, slides over the right of the table, with a close ×):
  1. **Patient card:** initial avatar, name, `IC • phone`, and a status chip (Suspended red, Flagged
     amber, Warned amber outline, Active teal).
  2. **Incident Timeline:** a vertical line with dots, red for moderation events and grey for
     behaviour events. Each event shows `DATE • SOURCE` (System, admin name, Late Cancellation,
     No-show, Reschedule), a bold title, and detail lines. Moderation events can carry a tag such as
     "Suspicious Pattern" (the flagging reason). Cancellations read `Reason: "…" (Cancelled 15 mins
     prior)`, or "Reason: None provided".
  3. **Mediation Notes:** a textarea with the placeholder "Add notes regarding patient contact,
     warnings given, or reinstatement conditions...".
  4. **Action footer**, depending on status:
     - Suspended: **Reinstate Account** (full width, filled teal), then **Issue Warning** and **Keep
       Suspended** side by side (outlined).
     - Flagged: **Suspend Account** (full width, filled red), then **Issue Warning** and **Clear
       flag** (outlined).
     - Suggested (`F-20`): **Flag account** (full width, filled teal), then **Dismiss** (outlined).
     - Warned or active, and not suggested: no buttons. The line "No action needed. Showing history only." is shown.

### Mobile (< 768px)

- The search and tabs stack, and the tabs scroll horizontally inside their own control.
- The table becomes a list of cards: name and IC, then the signal, then the last action.
- The review panel opens as a full-screen sheet with a back button.
- No horizontal page scrolling at 390px.

### Concern level (`F-20`)

A chip, "High concern" (red), "Medium concern" (amber) or "Low concern" (grey), sits under Flags / Issues on
each row and beside the status chip in the panel. The panel also lists every count, for example "3 no-shows,
1 late cancellation in 90 days".

### AI summary (`F-20`)

- **Card:** between the patient card and the timeline, for suggested, flagged and suspended patients. It starts as
  a **Summarise with AI** button. The result shows the summary as plain text, "Suggested action: <action>" and
  "AI-generated. Check the timeline before deciding." The counts and concern level sit just above, in the patient card.
- **Loading:** the button reads "Summarising..." and is disabled. Every review action stays usable.
- **Error:** the API's message with **Try again**.
- **Not set up:** the button is hidden. A saved summary still shows.
- **Agreement:** under the page subtitle, "Admins followed 14 of 17 AI suggestions (82%)" or "No AI suggestions
  reviewed yet". It is hidden when the service is off and nothing was ever reviewed.
- The suggestion presses, preselects and prefills nothing. An answer for a patient who is no longer open is dropped.

## States and behavior

- **Loading:** table skeleton rows, and a timeline skeleton in the panel.
- **Empty:**
  - The "All" tab with nothing: "No accounts need review."
  - Other tabs: "No suggested accounts right now." / "No flagged accounts." / "No suspended accounts." / "No warnings in the last 90 days."
  - A search with no match: "No patients match "<q>"."
- **Error:** a retryable alert with **Try again** for the table or the panel, each on its own.
- **Validation:** pressing Issue Warning, Keep Suspended or Suspend with empty notes shows "Enter
  notes before <action>" under the textarea. Nothing is sent.
- **Confirm (Flag account):** the dialog has a required Reason, filled in from the counts and editable, and
  says the patient can still sign in and book. Dismiss needs no confirmation; its notes are optional.
- **Confirm:** Suspend and Issue Warning ask for confirmation in a small dialog. Issue Warning's
  dialog says the patient will be notified.
- **Saving:** all actions and the textarea are disabled.
- **Success:**
  - A status message ("Warning issued to Khairul Anwar") is shown.
  - The notes are cleared, the table and counts refetch, and the panel stays open with the new status
    and timeline.
  - If the patient left the current tab, the row disappears but the panel stays until it is closed.
- **`409`:** the message is shown and the panel and table reload.
- **Session expired:** `401` goes to `/login`.

## Integration

| Purpose | Request |
|---|---|
| Table | `GET /api/accounts/review?status=&q=&page=` |
| Panel | `GET /api/accounts/:id/timeline` |
| Suspend | `PATCH /api/accounts/:id/suspend { reason, admin_notes }` (the notes are used as the reason) |
| Issue Warning | `PATCH /api/accounts/:id/warn { admin_notes }` |
| Keep Suspended | `PATCH /api/accounts/:id/keep-suspended { admin_notes }` |
| Flag account | `PATCH /api/accounts/:id/flag { reason }` |
| Dismiss | `PATCH /api/accounts/:id/dismiss-suggestion { admin_notes? }` |
| AI summary | `POST /api/accounts/:id/ai-summary`; every action also sends `summary_id` when a summary is on screen |
| Reinstate / Clear flag | `PATCH /api/accounts/:id/reinstate { admin_notes? }` |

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
