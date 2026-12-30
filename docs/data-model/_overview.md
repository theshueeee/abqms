---
id: IDX-DATA-OVERVIEW
title: Data Model Overview (ERD)
status: active
parent: docs/SPEC.md
related: [data-model/patient-staff.md, data-model/scheduling.md, data-model/queue.md, data-model/moderation.md, data-model/audit-notification.md, data-model/clinic-resources.md]
last_verified: 2026-12-15
---

# Data Model — Overview

Prisma-oriented entity model. **Schema facts live only in this directory.** Entity detail is split
by domain; this file holds the ERD, the relationship summary and the conventions.

## Entity map

| Domain file | Entities |
|---|---|
| `data-model/patient-staff.md` | `Patient`, `Staff` |
| `data-model/scheduling.md` | `AppointmentType`, `Appointment`, `RescheduleLog`, `TimeBlock` |
| `data-model/queue.md` | `QueueTicket` |
| `data-model/moderation.md` | `SuspensionRecord`, `ModerationAction` (`F-19`), `AiReviewSummary` (`F-20`), `CancellationReason` |
| `data-model/audit-notification.md` | `AuditLog` + proposed-but-unspecified tables |
| `data-model/clinic-resources.md` | `Doctor`, `Room` |

## Relationship summary

- `Patient` 1—N `Appointment`, `QueueTicket`, `RescheduleLog`, `SuspensionRecord`, `ModerationAction`, `AiReviewSummary`
- `Staff` 1—N `Appointment` (as doctor), `QueueTicket` (as override actor), `TimeBlock`
  — since `F-17`, the doctor links go to `Doctor` 1—N `Appointment`, `QueueTicket`, `TimeBlock`, and
  `Room` 1—N `QueueTicket` (`data-model/clinic-resources.md`)
- `Staff` 1—N `Staff` (self-reference via `provisioned_by`)
- `Appointment` 1—1 `QueueTicket`
- `Appointment` N—1 `AppointmentType`
- `Appointment` 1—N `RescheduleLog`
- `Appointment` self-reference via `parent_appointment_id` (follow-up chains)
- `Appointment` N—1 `CancellationReason` (nullable)

## Conventions

- Primary keys are `UUID`.
- Every entity carries `created_at` / `updated_at` unless noted otherwise.
- Timestamps are stored as `DateTime` in UTC and shown in `Asia/Kuala_Lumpur` (UTC+8) — `OQ-14`, decided 2026-11-21.
- Enums are Prisma enums; the current value sets are low-level facts and changing one is a spec change.
- `TimeBlock` uses `deleted_at` soft deletion; released blocks are excluded from normal reads and
  availability checks while remaining auditable (`OQ-07`).

## Known model-level conflicts

| # | Conflict | Open question |
|---|---|---|
| 1 | `Patient` has no unique IC / Matric No. column, yet login is specified as IC or Matric No. | `OQ-01` |
| 2 | `Appointment.doctor_staff_id → Staff`, but `Staff.role` excludes doctors and `BR-08` says doctors don't use the system | `OQ-02` — **decided 2026-12-15**: separate `Doctor` table, built in `F-17` (`data-model/clinic-resources.md`) |
| 3 | `Patient.reschedule_credits` vs `Appointment.reschedule_count` both model `BR-02` — **resolved** by `OQ-03` (2026-11-22): `RescheduleLog` is authoritative and both columns were dropped | `OQ-03` |
| 4 | `QueueTicket.appointment_id` is a non-null 1:1, but unregistered walk-ins have no `Patient`/`Appointment` | `OQ-04` |
| 5 | No room/capacity entity exists although `F-09` requires a capacity check | `OQ-05` — a `Room` entity exists since `F-17`; the capacity rule stays open |
| 6 | `cancellation_reason_id` is nullable in the model but required by the cancel contract — **resolved** by `OQ-09` (2026-11-22): two `CHECK` constraints enforce it | `OQ-09` |
| 7 | No notification-delivery or password-reset token tables exist — **resolved** by `OQ-12`: `PasswordResetToken` (2026-10-29); no delivery table, `Appointment.reminder_sent_at` instead (2026-12-25) | `OQ-12` |
| 8 | Queue ordering has no tie-break rule, so `original/current_position` is unsafe under concurrency | `OQ-13` |