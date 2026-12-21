---
id: FRONTEND-PATIENT-RECORDS
title: Patient Records
status: implemented
parent: docs/frontend/_overview.md
related: [features/F-02-patient-auth.md, api/auth.md, frontend/pages/patient-dashboard.md]
last_verified: 2026-12-21
---

# Patient Records

Built 2026-12-21 (`F-02`, `FR-AUTH-08`). There is no Figma frame; it follows the patient dashboard cards.

## Application mapping

- Route: `/patient/records`
- Role: Patient only; the patient layout checks the session and the API stays authoritative (`BR-07`).
- Entry: the dashboard's "My Records" tile and "View All" link, and the "Records" navigation item.

## Layout and components

- `Upcoming visits`: `pending`, `confirmed` and `checked_in` visits dated today or later, by clinic date.
- `Past and cancelled visits`: every other visit. Both lists are newest first.
- Each card shows the service, status (`no_show` reads "Missed"), date and time, doctor, "Booked online"
  or "Walk-in", queue number and status, cancellation reason, and reschedule history.

## States and behavior

- Loading, load failure with `Try again`, and an empty state with `Book an appointment`.
- A section with nothing to show says so. Session ended (`401`): `/login`.

## Follow-ups (`F-16`)

A follow-up reads "Follow-up to your <date> visit". The visit it continues reads "Follow-up booked for
<date, time>" for each follow-up that is not cancelled.

## Integration

- `GET /api/patients/me/records`; contract in `api/auth.md`.
