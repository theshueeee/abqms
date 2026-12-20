---
id: FRONTEND-ADMIN-SERVICES
title: Admin Settings — Services
status: active
parent: docs/frontend/_overview.md
related: [features/F-04-appointment-types-and-booking.md, api/appointments.md, frontend/pages/admin-settings.md]
last_verified: 2026-12-21
---

# Admin Settings — Services

Built 2026-12-21 (`F-04`). There is no Figma frame; it follows the Settings layout in
`admin-settings.md`.

## Application mapping

- Route: `/staff/settings/services`
- Role: Admin only; the Settings layout checks the session and the API stays authoritative (`BR-07`).
- Entry: Settings menu item "Services"

## Layout and components

- A table with name, duration, Active/Inactive, and per row Edit plus Activate or Deactivate.
  Below the `sm` breakpoint each row is a stacked card.
- "Add service" opens a dialog with a name field and a duration list (30 to 300 minutes). Edit uses the
  same dialog and sends only what changed.
- Activate and Deactivate each open a confirmation dialog (`staff/settings/settings-dialog.tsx`).

## States and behavior

- Loading, list failure with `Try again`, and empty list with the Add action.
- Validation: the name is trimmed and must be 1–100 characters.
- Refusals (`409`) show in the open dialog: duplicate name, last active service, and a duration change on
  a service in use (with the counts, suggesting a new service instead).
- Saving: dialog buttons are disabled, so a second click cannot submit twice.
- Success: the list reloads and a status message confirms the change.
- Already gone (`404`): the dialog closes and the list reloads. Session expired (`401`): `/login`.

## Integration

- `GET /api/appointment-types/all`, `POST /api/appointment-types`, `PATCH /api/appointment-types/:id`
- Contracts: `api/appointments.md`.

## Accessibility

- As in `admin-settings.md`; row buttons are labelled with the service name; no horizontal scrolling at
  390px.
