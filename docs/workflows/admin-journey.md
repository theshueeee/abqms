---
id: WF-ADMIN
title: Workflow — Admin Journey
status: active
parent: docs/SPEC.md
related: [workflows/patient-journey.md, index/roles-and-rbac.md]
last_verified: 2026-12-17
---

# Workflow — Admin Journey

Narrative view of the staff day. Behaviour is specified in the linked feature files.

## 1. Intake

1. Check for an existing appointment.
2. If booked → check the patient in directly. → `F-05-checkin-and-late-handling.md`
3. If walk-in → OCR or manual registration → choose the visiting doctor and room (`F-17`) →
   issue a virtual queue ticket → the patient appears in Master View. → `F-07-walkin-registration-ocr.md`

## 2. Queue management sub-process (AM)

1. Check room capacity; pause the queue if the room is full.
   → `F-09-master-view-call-next.md` · ⚠ rooms are admin-managed (`F-17`), but the capacity rule is undefined (`OQ-05`).
2. Check for emergency-flagged patients → jump them to the front of the queue.
   → `F-10-emergency-override.md`
3. **"Call next patient"** — one button. Statuses update: previous → `Completed`, new → `Ongoing`,
   and Master View / DB stay in sync. → `F-09-master-view-call-next.md`

## 3. Post-consultation

Book a follow-up if needed, otherwise end. → `F-16-followup-booking.md`

## 4. Parallel admin streams (always available)

| Stream | Feature | Open questions |
|---|---|---|
| Time-block management (lock/release the calendar for leave / academic duties) | `F-11-timeblock-management.md` | — |
| Afternoon schedule: see every doctor's PM day, book a patient into a slot, block a doctor's time from the grid | `F-18-staff-schedule-calendar.md` | — |
| Compliance review: flag → review (suspicious cancellations / excessive reschedules / override abuse) → suspend or clear | `F-12-flagging-and-suspension.md` | `OQ-10` |
| Mediation: search flagged/suspended/warned patients by name or IC, read the incident timeline, then reinstate, warn, keep suspended or clear | `F-19-suspension-mediation-portal.md` | — |
| Analytics dashboard (traffic, no-show rate, visits by doctor) | `F-13-analytics.md` | `OQ-17` |
| Reading the audit trail (`/staff/audit`) | `F-15-audit-logging.md` | — |
| Add / edit / delete doctors and visiting rooms in Settings (built last) | `F-17-doctor-room-management.md` | — |

## 5. Cross-cutting constraints on the admin's day

- Every action is server-side authorised (`BR-07`) — no client-side-only hiding.
- Every mutating action is audited silently (`BR-06`).
- Doctors never appear as system users; the admin acts on their behalf (`BR-08`).