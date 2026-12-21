---
id: FRONTEND-STAFF-AUDIT
title: Staff — System Audit Logs
status: implemented
parent: docs/frontend/_overview.md
related: [features/F-15-audit-logging.md, api/audit.md]
last_verified: 2026-12-21
---

# Staff — System Audit Logs

## Figma reference

- Screenshot reference: `docs/frontend/staff-audit-prototype.png` ("System Audit Logs", supplied
  2026-12-21). No Figma node has been inspected yet.
- Deliberate departures from the screenshot:
  - The sidebar keeps the existing staff navigation, with a new **Audit logs** item. The screenshot's
    Overview, Analytics, User Management and Suspension Review items are not built here.
  - The date filter starts empty, which means all dates. It is not pre-filled with today.
  - The role filter offers Patient, Admin and System. Admin is the only staff role (`OQ-26`).
  - Clicking a row expands its details (request, actor type and the `details` fields). The
    screenshot doesn't show this.

## Application mapping

- Route: `/staff/audit`
- Role: Admin only. Patient sessions are redirected to `/patient/dashboard`, and requests with no
  session go to `/login` (`BR-07`). The API enforces the same rule (`GET /audit-logs`).
- Owning feature: `F-15`
- Entry: the **Audit logs** item in the staff navigation
- Read-only: there are no actions.

## Layout and components

### Desktop (≥ 768px)

- **Header:** the title "System Audit Logs" and the subtitle "Review system activities, user
  actions, and administrative overrides."
- **Filter card** (to the right of the header on wide screens): a date input, **All Roles** and
  **All Modules**. Changing a filter returns to page 1.
- **Table card:**
  - **Columns:** Timestamp, User, Action, Module, IP Address.
    - Timestamp is `YYYY-MM-DD HH:mm:ss` on the clinic clock.
    - The IP address is monospace, or "—" when there is none.
  - **Action** is a label derived from the event:
    - "Created" has a green badge.
    - "Override" (emergency override) and "Auto-flagged" (BR-02) have red badges.
    - Every other label is plain text: Login Success, Logout, Status Updated, Rescheduled,
      Cancelled, Deleted, and so on.
  - **Module** is one of Appointments, Queue Master, Walk-in, Authentication, User Management,
    Account Review or Clinic Settings.
  - **Footer:** "Showing X to Y of N entries" on the left; on the right, previous, numbered pages
    with an ellipsis, and next. The current page is filled teal.

### Mobile (< 768px)

- The filters stack at full width.
- Each entry is a card showing the user and the action badge, then the module, then the timestamp
  and IP. Tapping a card expands its details.

## States and behavior

- **Loading:** "Loading audit logs…" until the first page arrives. Pagination is disabled while a
  page loads.
- **Empty:** "No audit entries match these filters."
- **Error:** an alert showing the API message, with **Try again**.
- **Page size:** 20, newest first.

## Tests

`cypress/e2e/f15-audit-ui.cy.ts` (API mocked), covering:

- columns, badges and modules
- pagination and the ellipsis
- the details row
- filter parameters, and the reset to page 1
- the empty and error states
- the patient redirect
- the mobile cards
