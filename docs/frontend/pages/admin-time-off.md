---
id: FRONTEND-ADMIN-TIME-OFF
title: Admin Settings — Doctor Time Off
status: active
parent: docs/frontend/_overview.md
related: [features/F-11-timeblock-management.md, api/timeblocks.md, frontend/pages/admin-settings.md]
last_verified: 2026-12-20
---

# Admin Settings — Doctor Time Off

Built 2026-12-20 (`F-11`). There is no Figma frame; it follows the Settings layout in
`admin-settings.md`.

## Application mapping

- Route: `/staff/settings/time-off`
- Role: Admin only; the Settings layout checks the session and the API stays authoritative (`BR-07`).
- Entry: Settings menu item "Doctor time off"

## Layout and behavior

- A list of current and upcoming time off, soonest first: doctor, dates, reason, notes and Remove.
  Time off that has ended is hidden. A select filters by doctor. Time off of a deleted doctor is
  labelled "Deleted doctor".
- **Add time off** dialog: doctor, start date, end date, "All day" (on by default), start and end time
  when it is off, reason (required), notes.
- All times are clinic time (`+08:00`) whatever the computer's time zone. For all day the end date is
  included: 22–24 December is sent as 22 December 00:00 to 25 December 00:00.
- A clash with an appointment (`409`) shows the API message, keeps the form and asks the admin to
  reschedule or cancel that appointment first. Nothing is cancelled automatically.
- Removing asks for confirmation and says the times become bookable again.
- States: loading, empty, load error with `Try again`, saving (controls disabled), already removed
  (`404`), session expired (`401` goes to `/login`).

## Integration

- `GET /api/timeblocks`, `POST /api/timeblocks`, `DELETE /api/timeblocks/:id`, `GET /api/doctors`

## Accessibility

- Labelled inputs, status/alert roles, focus returned to the trigger (or the card heading after a
  removal), and no horizontal scrolling at 390px.
