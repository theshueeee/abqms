---
id: F-02
title: Patient Auth & Account Recovery
spec_status: specified
delivery_status: shipped
blocked_by: []
parent: docs/SPEC.md
related: [api/auth.md, data-model/patient-staff.md, features/F-03-staff-provisioning-rbac.md]
rules: [BR-07]
last_verified: 2026-12-21
---

# F-02 — Patient Auth & Account Recovery

## Purpose

Let a patient create an account, log in, recover a forgotten password, and view their own records.

## In scope

Patient signup, login (patient and staff, role resolved server-side), forgot/reset password, patient
records view.

## Out of scope

Staff account creation (`F-03`), session UI, notification content design (`F-14`).

## Blockers

Authentication decisions were recorded on 2026-10-29: email login, database-backed sessions,
Argon2id with a 12-character minimum, and hashed single-use reset tokens.

## Requirements

| ID | Requirement | API |
|---|---|---|
| `FR-AUTH-01` | Signup validates and persists a `Patient`; duplicate email rejected | `POST /auth/signup` |
| `FR-AUTH-02` | Login accepts IC or Matric No. + password (blocked — `OQ-01`) | `POST /auth/login` |
| `FR-AUTH-03` | Login resolves role server-side; client never asserts a role | `POST /auth/login` |
| `FR-AUTH-04` | Passwords stored only as hashes (`OQ-22` decides algorithm) | all |
| `FR-AUTH-05` | Forgot-password issues a single-use expiring token and never reveals whether an account exists. The reset link is emailed by `F-14` (`FR-NOTIF-14`, `OQ-28`) | `POST /auth/forgot-password` |
| `FR-AUTH-06` | Reset-password consumes the token and re-hashes the password | `POST /auth/reset-password` |
| `FR-AUTH-07` | Repeated failed logins are rate-limited | `POST /auth/login` |
| `FR-AUTH-08` | Patient reads their own records (bookings, tickets, reschedules) (`OQ-19`, decided 2026-12-21) | `GET /patients/me/records` |
| `FR-AUTH-09` | Suspended accounts cannot log in or act | all |
| `FR-AUTH-10` | A successful reset ends every signed-in session of that account (2027-01-01) | `POST /auth/reset-password` |

## Acceptance criteria

1. **Given** no account, **when** signup is posted with valid data, **then** a `Patient` row exists and
   the password is stored as a hash, never plaintext.
2. **Given** an existing account, **when** login is posted with the correct credential, **then** a
   session/ token is returned together with the server-resolved role.
3. **Given** wrong credentials, **when** login is posted, **then** the response is a generic
   authentication failure and the account is not disclosed.
4. **Given** a valid reset token, **when** reset-password is posted, **then** the old password stops
   working and the new one works, the token cannot be reused, and sessions opened before the reset are refused.
5. **Given** a suspended patient, **when** they log in, **then** access is refused.

## Test plan

| Level | What | Fixture |
|---|---|---|
| Unit | password hashing round-trip; opaque token hashing and uniqueness | `apps/api/test/auth.security.test.ts` |
| Integration | signup → login → reset → login cycle | `patient-auth-user` |
| Integration | rate limit trips after N failures | `patient-auth-ratelimit` |
| Negative | duplicate email; expired token; reused token; suspended login | `patient-suspended` |
| E2E | signup → login → logout through the running API | `cypress/e2e/auth.cy.ts` |
| Integration | records: own only, `401`/`403`, no private fields, deleted doctor's name | `apps/api/test/patient-records.integration.test.ts` |
| UI | records page states and entry links | `cypress/e2e/f02-records-ui.cy.ts` |

## Open questions

`OQ-19` (error contract).

## Checkpoint notes (2026-11-17)

Argon2id password hashing and opaque token generation now have passing unit coverage. Sessions use
production-aware secure cookies, failed-login throttling is database-backed, and reset-token
delivery is isolated behind an adapter. Database-backed integration coverage now passes for signup,
sessions, reset-token consumption, and login throttling. The patient records route remains
unspecified under `OQ-19`, so the feature is tested but not shipped.

## Checkpoint notes (2026-12-21)

The records route and `/patient/records` page are built and tested (`FR-AUTH-08`).

## Commit scope

`feat(F-02): patient signup, login, password reset`