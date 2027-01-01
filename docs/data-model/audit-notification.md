---
id: DATA-AUDIT-NOTIFICATION
title: Data Model — Audit & Notification
status: active
parent: docs/SPEC.md
related: [data-model/_overview.md, index/business-rules.md, features/F-14-notifications.md, features/F-15-audit-logging.md]
last_verified: 2026-12-23
---

# Data Model — Audit & Notification

## `AuditLog` (implemented, `F-15`)

| Field | Type | Notes |
|---|---|---|
| `log_id` | UUID (PK) | |
| `user_id` | String? | Patient or staff ID. Null for `system` rows |
| `actor_type` | Enum(`patient`, `staff`, `system`) | Resolves the actor (`OQ-08`, decided 2026-12-21) |
| `event` | String | Semantic name such as `auth.login` or `account.system_flag`. The full list is in `features/F-15-audit-logging.md` |
| `action` | String | HTTP verb of the request that caused the event |
| `resource` | String | API path, e.g. `/appointments/:id/cancel` |
| `ip_address` | String? | Client IP. Null for `system` rows and for rows written before F-15 |
| `details` | JSON? | Context, with credential-like keys removed |
| `created_at` | DateTime | |

Indexes: `(created_at)`, `(event, created_at)`, `(actor_type, created_at)`, `(user_id, created_at)`,
`(resource, created_at)`. Rows are kept indefinitely and are never updated or deleted by the
application (`OQ-22`, `FR-AUDIT-08`), except that deleting a patient's data clears their IP addresses and
registration number (`F-23`), and IP addresses are cleared after 24 months (`F-24`).

## Proposed but unspecified tables

These are needed by specified behaviour but do not exist in the model. Each is tracked, not assumed.

| Table | Needed by | Open question |
|---|---|---|
| `PasswordResetToken` (or equivalent) | `POST /auth/forgot-password` → `POST /auth/reset-password` | `OQ-12` |
| `Session` / refresh-token store | Session strategy is undecided | `OQ-12`, `OQ-22` |
| `Room` capacity rule | "Check room capacity (pause if full)" in `F-09`. The `Room` entity exists since `F-17` (`data-model/clinic-resources.md`); only the capacity rule is open | `OQ-05` |
| `ClinicHours` / mode config | AM/PM dual-mode boundaries (`BR-04`) | `OQ-06` |
| `LoginId` (unique IC / Matric No.) | IC-or-Matric-No. login | `OQ-01` |

## Notification behaviour (specified)

- Channel: Web Push with VAPID (`D-06`, decided 2026-12-23), sent through a channel-agnostic
  `NotificationService`. Email (SMTP) carries password-reset links only (`OQ-28`, decided 2026-12-25).
- Booking confirmation push notification on `POST /appointments` success.
- Reminder push notification from 08:00 `Asia/Kuala_Lumpur` (`OQ-14`) for next-day appointments; the job
  checks every minute, so it catches up after downtime the same day.
- Patients without a saved push subscription receive nothing; the dashboard asks them to turn
  notifications on (`OQ-28`).
- Both are **automatic** — no manual staff trigger exists (`NFR-AUTO-01`).
- No `NotificationLog` (`OQ-12`, decided 2026-12-25): failures are written to the server log.

## `PushSubscription` (`F-14`, migration `20261225000000_f14_notifications`)

| Field | Type | Notes |
|---|---|---|
| `subscription_id` | UUID (PK) | |
| `patient_id` | UUID (FK → `Patient`, cascade delete) | indexed; a patient may have several devices |
| `endpoint` | Text, unique | the push service URL for one browser; never logged in full |
| `p256dh`, `auth` | Text | the browser's message encryption keys |
| `created_at` | DateTime | |

Deleted when the patient turns notifications off on that device, or when the push service answers `404`
or `410` (`FR-NOTIF-10`).

## `Appointment.reminder_sent_at` (`F-14`)

Nullable `DateTime`. Set, in one guarded `UPDATE … WHERE reminder_sent_at IS NULL`, when the day-before
reminder is claimed, so a visit is reminded at most once (`FR-NOTIF-04`). Cleared when the visit is
rescheduled (`FR-NOTIF-07`).