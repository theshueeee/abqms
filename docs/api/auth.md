---
id: API-AUTH
title: API — Auth
status: active
parent: docs/SPEC.md
related: [api/_conventions.md, index/roles-and-rbac.md, features/F-02-patient-auth.md, features/F-03-staff-provisioning-rbac.md]
last_verified: 2026-12-25
---

# API — Auth

Owns: patient authentication, password recovery, staff provisioning, the patient's own records, and
admin patient search.

| Method | Path | Access | Purpose | Feature |
|---|---|---|---|---|
| `POST` | `/auth/signup` | public (patient) | Create a patient account | `F-02` |
| `POST` | `/auth/login` | public (patient \| staff) | Authenticate; **role resolved server-side** | `F-02`, `F-03` |
| `POST` | `/auth/forgot-password` | public | Start password reset | `F-02` |
| `POST` | `/auth/reset-password` | public (token) | Complete password reset | `F-02` |
| `GET` | `/auth/me` | authenticated (patient \\| staff) | Current actor id + role, plus `full_name` for a patient (dashboard greeting); used by patient portal role gate | `F-12` (`OQ-19` partial) |
| `POST` | `/auth/staff/create` | **admin only** (`BR-07`) | Provision a staff account | `F-03` |
| `GET` | `/auth/staff` | **admin only** | List admin accounts | `F-03` |
| `PATCH` | `/auth/staff/:id` | **admin only** | Activate or deactivate an account | `F-03` |
| `GET` | `/patients/me/records` | **patient only** | The signed-in patient's own visits | `F-02` |
| `POST` | `/patients/me/consent` | **patient only** | Agree to the current privacy notice | `F-21` |
| `GET` | `/patients/me` | **patient only** | Everything held about the signed-in patient | `F-23` |
| `PATCH` | `/patients/me` | **patient only** | Correct own details | `F-23` |
| `PUT` | `/patients/me/ai-consent` | **patient only** | Turn AI consent on or off | `F-23` |
| `POST` | `/patients/me/erase` | **patient only** | Delete own account and data | `F-23` |
| `GET` | `/patients/search?q=` | **admin only** | Find a patient to book for | `F-18` |
| `GET` | `/patients/inactive` | **admin only** | Patients with nothing in 24 months | `F-24` |

## Requirements

- `FR-AUTH-01` Signup accepts an identity + password and persists `Patient` (`data-model/patient-staff.md`).
- `FR-AUTH-02` Login accepts the patient's unique email + password (`OQ-01`, decided 2026-10-29).
- `FR-AUTH-03` Login for staff must reject `is_active = false` accounts.
- `FR-AUTH-04` Forgot-password issues a single-use, expiring token whose hash is stored in
  `PasswordResetToken`; the raw token is never persisted (`OQ-12`, decided 2026-10-29).
- `FR-AUTH-05` Reset-password consumes the token and re-hashes the password.
- `FR-AUTH-10` Reset-password also revokes every session of that account, so each device signs in again.
- `FR-AUTH-06` Sessions use opaque database-backed tokens in secure HTTP-only cookies
  (`OQ-12`/`OQ-22`, decided 2026-10-29).
- `FR-AUTH-07` Rate limiting on login attempts — `OQ-19`.
- `FR-AUTH-08` Patient can read their own records ("view records" capability,
  `index/roles-and-rbac.md`) through `GET /patients/me/records` (`OQ-19`, decided 2026-12-21).

## Consent contract (`F-21`)

`POST /auth/signup`, `POST /walkin/register` and `POST /patients/me/consent` take the same fields:

| Field | Rule |
|---|---|
| `privacy_consent` | required, must be `true` |
| `privacy_notice_version` | required, must be the version in force |
| `ai_consent` | optional, default `false` |
| `consent_guardian_name` | 2–120 characters; required when the patient is under 18, otherwise not stored |

A missing or outdated consent is `400 { error: "Invalid request", details }`. A missing guardian is
`400 { error: "A parent or guardian must agree for a patient under 18. Enter their name." }`.

`POST /patients/me/consent` returns `204`, or `403` for an admin. For a patient, `GET /auth/me` also returns
`consent_required` and `guardian_required`, which the portal uses to ask (`FR-PRIV-06`).

## My data contract (`F-23`)

All four take the patient from the session and refuse an admin with `403`.

- `GET /patients/me` returns `200 { patient }` with the profile, `next_of_kin` (or `null`), account status and consent
  fields. It is the only route that returns the full ID number. The password hash is never sent.
- `PATCH /patients/me` takes any of `full_name`, `email`, `phone_number`, `date_of_birth` (`YYYY-MM-DD`),
  `home_address`, `home_postcode`, `home_city`, `home_state` and `next_of_kin`, and returns `200 { patient }`. Any
  other field is a `400`. An empty optional field is cleared, and `next_of_kin: null` removes it. A new `email`
  also needs `current_password`.
- `PUT /patients/me/ai-consent` takes `{ ai_consent }` and returns `204`.
- `POST /patients/me/erase` takes `{ password }`, returns `204` and ends the session.

| Error | When |
|---|---|
| `403 { error: "Your current password is not correct" }` | The password is missing or wrong |
| `409` | The email is used by a patient or an admin; or, for a deletion, the patient is in today's queue |
| `429` | Five wrong passwords, counted together with failed sign-ins, block further tries for 15 minutes |

## Patient search contract (`F-18`)

`GET /patients/search?q=` is admin only (patient `403`). `q` is trimmed and must be 2–100
characters, otherwise `400 { error: "Search must be 2 to 100 characters" }`. The match is a
case-insensitive substring on `full_name`, `email`, `phone_number` or `last_known_id_number`. Up to
10 patients are returned, sorted by `full_name`.

```json
{ "patients": [ { "patient_id": "…", "full_name": "…", "email": "…", "phone_number": "…",
  "date_of_birth": "…", "account_status": "active", "id_type": "MyKad", "id_last4": "1234" } ] }
```

`password_hash`, `suspension_reason` and the full ID number are never returned. Suspended patients are
included so the admin sees why one cannot be booked (`FR-SBOOK-03`). Each search writes a `patient.search`
audit row with the ids returned, never the search text (`FR-RET-03`).

## Inactive patients contract (`F-24`)

`GET /patients/inactive` takes no parameters and returns `200 { patients, total }`, the longest inactive first and at
most 50. Each patient is `{ patient_id, full_name, email, phone_number, created_at, last_visit }`, where `last_visit`
is `null` for someone who never had one. It writes a `patient.search` row too.

## Admin account contracts

`POST /auth/staff/create` takes `{ full_name, email, phone_number, password, role: "admin" }` and returns
`201 { staff: { id, role } }`. It returns `409 { error: "Email is already registered" }` when an admin or
a patient has the email.

`GET /auth/staff` returns `{ staff: [{ staff_id, full_name, email, phone_number, is_active, created_at,
added_by }] }`, oldest first. `added_by` is a name, or `null`.

`PATCH /auth/staff/:id` takes `{ is_active }`.

| Outcome | Status | Body |
|---|---|---|
| Saved | `200` | `{ staff }` as in the list |
| Malformed id or body | `400` | `{ error }` |
| Unknown id | `404` | `{ error: "Admin account not found" }` |
| Your own account | `409` | `{ error: "You can't deactivate your own account" }` |
| Last active admin | `409` | `{ error: "At least one admin must stay active" }` |
| Caller deactivated meanwhile | `403` | `{ error: "Insufficient permissions" }` |

## Patient records contract

`GET /patients/me/records` takes no parameters; the patient comes from the session. It returns
`200 { records }`, newest scheduled time first, with `Cache-Control: no-store`. Each record is
`{ appointment_id, scheduled_datetime, status, booking_channel, appointment_type: { appointment_type },
doctor: { full_name }, cancellation_reason: { reason_text } | null,
queue_ticket: { queue_number, queue_status } | null, parent: { appointment_id, scheduled_datetime } | null,
follow_ups: [{ appointment_id, scheduled_datetime, status }], reschedule_logs: [{ old_scheduled_datetime,
new_scheduled_datetime, reason, rescheduled_at }] }` (`parent` and `follow_ups` added by `F-16`). History is newest first, and a deleted doctor's
name is still returned. No other field is sent. No session is `401`; an admin is `403`.

## Notes

- `POST /auth/signup` returns `409 { error: "Email is already registered" }` when a patient or an admin
  has the email.
- `POST /auth/staff/create` records the creator in `Staff.provisioned_by` (self-reference).
- The explicit first-admin bootstrap command and its runtime safeguards are documented in
  `features/F-03-staff-provisioning-rbac.md`; it is not an HTTP endpoint.
- `admin` is the only staff role (`OQ-26`), so any other `role` value is refused with `400`; there is no doctor account (`BR-08`, `OQ-02`).
- Sessions use an opaque token in an HTTP-only cookie; production adds the `Secure` cookie
  attribute.
- Failed-login throttling is stored in `LoginAttempt`, so limits survive API restarts and can be
  shared across API instances.
- Password reset token creation hands the link `${WEB_APP_URL}/reset-password?token=…` to the email
  adapter of `NotificationService` (`F-14`, `OQ-28` decided 2026-12-25). The email is sent without being
  awaited, so the `202` response takes the same time and reads the same whether or not the account
  exists, and an SMTP failure is only logged (`FR-NOTIF-14`). Raw tokens are never logged.
- Audit events: token issuance, password reset, staff creation, deactivation and reactivation (`F-15`).
- Integration coverage is in `apps/api/test/auth.integration.test.ts`; Cypress API E2E coverage is
  in `cypress/e2e/auth.cy.ts`. Both use the configured PostgreSQL-backed API.