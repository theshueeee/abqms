---
id: FRONTEND-STAFF-SCHEDULE
title: Staff Schedule (Afternoon Appointment Calendar)
status: implemented
parent: docs/frontend/_overview.md
related: [features/F-18-staff-schedule-calendar.md, api/appointments.md, api/auth.md, api/timeblocks.md, frontend/pages/admin-time-off.md]
last_verified: 2026-12-21
---

# Staff Schedule — Afternoon Appointment Calendar

## Figma reference

- Screenshot reference: `docs/frontend/staff-schedule-prototype.png` ("Afternoon Appointment Calendar",
  supplied 2026-12-21). No Figma node has been inspected yet.
- Deliberate departures from the screenshot, decided in `F-18`:
  - The panel title "Book Follow-up" becomes **Book Appointment** (decision 1).
  - Doctor rows show an initials avatar, the name and a derived status, with no specialty or photo.
    The "In Surgery" status becomes **Away** (decision 2).
  - The search placeholder "Name or MRN" becomes **Name, email, phone or IC** (decision 3).
  - The sidebar keeps the existing staff navigation plus a new **Schedule** item. The screenshot's
    Dashboard, Appointments, Reports and Emergency Entry are not built here.

## Application mapping

- Route: `/staff/schedule?date=YYYY-MM-DD` (the date defaults to today in clinic time)
- Role: Admin only. The staff layout checks the session, and the API stays authoritative (`BR-07`).
- Owning feature: `F-18`
- Entry: staff navigation item **Schedule**
- Exit actions: **Morning Queue View** → `/staff/queue`

## Layout and components

### Desktop (≥ 1024px)

- **Header row:** a back-arrow link "Morning Queue View", the title "Afternoon Schedule", and a date
  control `‹ Today, 24 Oct ›` (the label reads "Today" only on today's date). On the right are two
  buttons: **Block Time** (outlined, with a block icon) and **Book Appointment** (filled teal, with a
  plus icon).
- **Grid:**
  - The first column is labelled PRACTITIONER, with one cell per doctor holding an initials avatar,
    the name and a status dot ("Available" in teal, "Away" in amber; today only).
  - Time columns are 12:00 PM to 4:30 PM in 30-minute steps. Hour lines are solid and half-hour lines
    dashed. The grid scrolls horizontally inside its card if the viewport is narrow. The page itself
    never scrolls horizontally.
  - **Appointment card:** a status chip (Confirmed, Pending, Checked in, Completed or No-show), then
    the patient name in bold, the service, and the time range at the bottom. It spans its duration.
    Completed and no-show cards are muted.
  - **Block bar:** light grey with a centered label holding the reason. It spans the blocked part of
    the PM window.
  - **Empty bookable cell:** on hover or focus it shows a "+" and opens a small menu with
    **Book appointment** and **Block time**. Past or elapsed cells show no affordance.
- **Right panel (booking):** about 360px wide, opened beside the grid, with a close (×) button.
  1. **Patient Search:** a search input with a results list.
  2. **Service Required:** a select.
  3. **Doctor:** a select, pre-filled from the clicked cell.
  4. **Date and time:** a date plus a slot select, pre-filled from the clicked cell.
  5. **Selected Slot summary:** a card with a calendar icon and the date and time, and a person icon
     and the doctor.
  6. **Confirm Booking**, pinned at the bottom (filled teal).
- **Block Time:** reuses the `Add time off` dialog from `admin-time-off.md` without changes. When it
  is opened from a cell, it gets `doctor_id`, the date, and the start and end of that slot, with
  "All day" off.

### Mobile (< 768px)

- The header stacks: the title and date control first, then the two buttons full width.
- A **Doctor** select replaces the practitioner column. It shows one doctor's afternoon as a vertical
  list of 30-minute rows, with cards and blocks spanning rows.
- The booking panel opens as a full-screen sheet with the same fields.
- No horizontal scrolling at 390px.

### Tokens and components

Use the colours, radius and type from `_design-system.md`. Reuse `StaffNavigation` (adding the
`schedule` section) and the time-off dialog component.

## States and behavior

- **Default:** the grid for the URL date, with the doctor status shown on today's date only.
- **Loading:** skeleton rows; the header controls stay usable.
- **Empty:** with no active doctors, the message "No doctors yet" links to `/staff/settings`. A doctor
  with nothing booked shows an empty row.
- **Error:** an inline alert "Unable to load the schedule" with **Try again**, keeping the last grid
  if there is one.
- **Past date:** the whole grid is read-only. Cards and blocks still open their details.
- **Booking panel:**
  - Patient search waits 300 ms after typing and needs 2+ characters. It can show "No patients
    found". A suspended result shows a "Suspended" badge and is disabled.
  - **Confirm Booking** is disabled until a patient, service, doctor and fitting slot are chosen.
  - While saving, every control is disabled. On success the panel closes, a status message reads
    "Booked <patient> with <doctor> at <time>", and the grid refreshes.
  - On `409`, the panel shows the API message, keeps the patient and service, and reloads the grid
    and slots. On `404` (doctor or service removed), it shows the message and reloads the doctor and
    service lists.
- **Service clash:** if the chosen slot cannot fit the service, the panel shows "This service needs
  <n> minutes, which runs into another booking, time off or the end of the afternoon" and Confirm
  stays disabled.
- **Block details:** a dialog showing the doctor, time range, reason and notes, with **Remove** and
  the `F-11` confirmation ("These times become bookable again").
- **Appointment details:** a read-only dialog showing the patient name, email, phone, service,
  status, time and doctor.
- **Session expired:** a `401` from any call goes to `/login`.
- **Polling:** every 30 seconds while visible, paused while the tab is hidden, and refreshed when the
  tab regains focus. A refresh never closes an open panel or dialog.

## Follow-ups (`F-16`)

- Cards for follow-ups carry a violet "Follow-up" tag, and their details name the original visit.
- The details of a `completed` visit offer **Book follow-up**. It opens the booking panel titled
  **Book Follow-up**: the patient is shown, not searched, with "Follow-up to the <date, time> visit with
  <doctor>". The doctor defaults to the visit's, the date to the next clinic day. Confirm sends
  `POST /api/appointments/:id/follow-up`.

## Integration

| Purpose | Request |
|---|---|
| Load the grid | `GET /api/appointments/schedule?date=YYYY-MM-DD` |
| Patient search | `GET /api/patients/search?q=` |
| Panel lists | `GET /api/appointment-types`, `GET /api/doctors` |
| Slot choices and fit | `GET /api/appointments/availability?date=&doctor_id=&appointment_type_id=` |
| Book | `POST /api/appointments { patient_id, doctor_id, appointment_type_id, scheduled_datetime }` |
| Block | `POST /api/timeblocks`, `DELETE /api/timeblocks/:id { confirm: true }` |

All times are clinic time (`+08:00`), whatever the computer's time zone.

## Accessibility

- The grid is a `table` with the doctor as row header and times as column headers. Each card and
  block is a button whose name gives the patient or reason, the doctor and the time.
- Empty cells are buttons named "Book or block <doctor>, <time>". Their menu is keyboard-operable,
  and Escape closes it.
- The booking panel is labelled "Book appointment". Focus moves to the search input on open and back
  to the trigger on close.
- The search results are a listbox with `aria-activedescendant`.
- Status messages use `role="status"` and errors `role="alert"`.
- Colour is never the only status cue: the chip text and dot label are always present.

## Acceptance criteria

1. The desktop layout matches the screenshot reference with the departures listed above.
2. The mobile layout follows the single-doctor behaviour with no horizontal page scrolling at 390px.
3. Every state listed above is implemented, and admin-only access is enforced by the API.
4. `F-18` API integration tests and focused Cypress coverage pass.
