# Admin Settings — Doctors & Rooms

**Deferred.** Built last, after every other feature (`F-17` stage B). No Figma frame has been
inspected; this page records requirements only, and the layout is to be confirmed against Figma
before implementation.

## Application mapping

- Route: `/staff/settings`
- Role: Admin only. A Dental Assistant is redirected to `/staff/compliance`; unauthenticated users go to
  `/login`; patients go to the patient portal. The API stays authoritative (`BR-07`).
- Owning feature: `F-17`
- Entry: admin navigation item "Settings"

## Layout and components

- Desktop: staff navigation rail, page title, then two cards: **Doctors** and **Visiting rooms**.
- Mobile: cards stacked in one column with full-width actions.
- Each card: a list (name, edit, delete), an "Add" action opening a dialog with one name field, and an
  edit dialog with the same field.
- Delete always opens a confirmation dialog naming the item.
- Reuse the existing teal/green palette and shared card, dialog, alert and form primitives.

## States and behavior

- Loading: load `GET /api/auth/me`, `GET /api/doctors`, `GET /api/rooms`.
- Empty: explain that walk-in registration needs at least one doctor and one room, with the Add action.
- Validation: required name, 100-character limit; show a duplicate-name error (`409`) without closing the dialog.
- Blocked delete: show the `409` counts, for example "Dr Lim has 2 patients waiting today. Clear them
  first." The item stays in the list.
- Success: the list refreshes and a status message confirms the change.
- Error: show the API error without clearing the dialog input.

## Integration

- `GET /api/auth/me`
- `GET /api/doctors`, `POST /api/doctors`, `PATCH /api/doctors/:id`, `DELETE /api/doctors/:id`
- `GET /api/rooms`, `POST /api/rooms`, `PATCH /api/rooms/:id`, `DELETE /api/rooms/:id`
- Contracts: `api/clinic-resources.md`. Use the existing cookie-based API client.

## Accessibility

- Dialogs trap focus and return it to the triggering control; labels on every input; feedback exposed
  with status/alert roles; visible keyboard focus; usable at narrow viewports.
