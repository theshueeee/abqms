# Admin Settings — Doctors & Rooms

Built 2026-12-20 (`F-17` stage B). There is no Figma frame; the layout below was agreed for the build
and follows the walk-in page's colours and card style.

## Application mapping

- Route: `/staff/settings`
- Role: Admin only. Unauthenticated users go to
  `/login`; patients go to the patient portal. The API stays authoritative (`BR-07`).
- Owning feature: `F-17`
- Entry: staff navigation item "Settings"

## Layout and components

```
+----------+------------------+--------------------------------+
| Walk-ins | Settings         | Doctors & rooms                |
| Account  |                  |                                |
| review   | > Doctors & rooms| +- Doctors --+ +- Rooms -----+ |
| Settings |                  | | [+ Add]    | | [+ Add]     | |
|          |                  | | Dr Aminah  | | Room 1      | |
| Sign out |                  | | Dr Lim     | | Room 2      | |
+----------+------------------+-+------------+-+-------------+-+
```

- Desktop: staff navigation rail, a Settings menu column, then the section. The two cards sit side by side
  from the `lg` breakpoint and stack below it.
- Mobile: the Settings menu is a wrapping row above the content.
- Settings menu: built from one list in `staff/settings/layout.tsx`, which also checks the session.
  Later sections add their entry there together with their page.
- Each card: a list (name, Rename, Delete), an "Add" button opening a dialog with one name field, and a
  rename dialog with the same field.
- Delete always opens a confirmation dialog naming the item. For the last doctor or room it warns that
  walk-in registration stops (for a doctor, online booking too).
- Shared components: `staff/staff-navigation.tsx` (all staff pages) and `staff/settings/settings-dialog.tsx`
  (native `<dialog>`, reused by later sections).

## States and behavior

- Session: checked once for all Settings pages; if it cannot be verified, `Try again` re-checks it.
- Loading: each list shows its own status message.
- List failure: an error with `Try again`; the other card keeps working.
- Empty: explain that walk-in registration needs at least one doctor and one room, with the Add action.
- Validation: the name is trimmed and must be 1–100 characters; a duplicate (`409`) shows the API message.
  The dialog stays open with what was typed.
- Saving: dialog buttons are disabled, so a second click cannot submit twice.
- Success: the list reloads and a status message confirms the change.
- Blocked delete: the item stays and the dialog shows the counts, for example "Dr Lim has 2 patients in
  today's queue and 1 upcoming appointment."
- Already deleted elsewhere (`404`): the dialog closes, the list reloads and says it no longer exists.
- Session expired (`401`): go to `/login`.

## Integration

- `GET /api/auth/me`
- `GET /api/doctors`, `POST /api/doctors`, `PATCH /api/doctors/:id`, `DELETE /api/doctors/:id`
- `GET /api/rooms`, `POST /api/rooms`, `PATCH /api/rooms/:id`, `DELETE /api/rooms/:id`
- Contracts: `api/clinic-resources.md`. Use the existing cookie-based API client.

## Accessibility

- Dialogs trap focus, close on Escape and return focus to the triggering control, or to the card heading
  after a delete; labels on every input; feedback exposed with status/alert roles; visible keyboard focus;
  no horizontal scrolling at 390px.
