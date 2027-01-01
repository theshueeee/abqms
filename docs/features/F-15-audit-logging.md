---
id: F-15
title: Audit Logging
spec_status: complete
delivery_status: shipped
blocked_by: []
parent: docs/SPEC.md
related: [api/audit.md, data-model/audit-notification.md, requirements/non-functional.md, frontend/pages/staff-audit.md]
rules: [BR-06, BR-07]
depends_on: [F-03]
last_verified: 2026-12-21
---

# F-15 — Audit Logging

## Purpose

Record every meaningful action silently and in the background, so the system is accountable without
ever slowing down or exposing itself to users.

## In scope

The cross-cutting write path for audit events, non-HTTP event coverage, the read endpoint, filtering,
retention and the admin **System Audit Logs** page (`/staff/audit`).

## Out of scope

- Analytics aggregation (`F-13`). Audit data is an operational trail, not a metric source.
- The 08:00 reminder cron event. The name `notification.reminder_sent` is reserved, and `F-14` adds
  it together with the scheduler.

## Decisions (2026-12-21)

These close `OQ-08` and the audit part of `OQ-22`.

1. **Event and actor type.** Every row has an `event` (a dotted semantic name, listed below) and an
   `actor_type` (`patient`, `staff` or `system`). `action` (the HTTP verb) and `resource` (the path)
   stay. A `system` row has no `user_id`. Migration `20261223000000_f15_audit_event_actor` backfills
   existing rows. Legacy BR-02 flag rows become `system` rows, and the flagged patient and the
   triggering actor move into `details`.
2. **Auth events: successes only.** The system audits signup, successful login, logout, a
   password-reset request for a known account, and a completed reset. Failed logins are not audited:
   the `LoginAttempt` throttle (`F-02`) already covers them. A reset request writes a row only for a
   known account, and the response stays identical either way, so accounts can't be enumerated.
3. **Retention: indefinite.** The system never purges entries. Since 2027-01-01 their IP addresses are cleared
   after 24 months (`F-24`). Revisit this only if table size
   becomes a problem.
4. **IP address.** Each row stores the client IP (`ip_address`). A `system` row and any row written
   before F-15 have none. `TRUST_PROXY` (default `0`; `1` on Render) tells Express how many proxies
   to trust. With `0`, a client can't forge `X-Forwarded-For`.
5. **Immutability is enforced at the API level.** No route writes, updates or deletes entries. There
   is no database trigger, because test cleanup deletes the test's own rows.
6. **UI.** An **Audit logs** item in the staff navigation opens `/staff/audit`. The page follows the
   supplied "System Audit Logs" design (`frontend/pages/staff-audit.md`).

### Event namespace

| Module | Events |
|---|---|
| Authentication | `auth.signup`, `auth.login`, `auth.logout`, `auth.password_reset_requested`, `auth.password_reset` |
| User Management | `staff.create`, `staff.activate`, `staff.deactivate` |
| Appointments | `appointment.book`, `appointment.follow_up`, `appointment.checkin`, `appointment.no_show`, `appointment.reschedule`, `appointment.cancel` |
| Account Review | `account.system_flag` (actor `system`), `account.suspend`, `account.reinstate`, `account.warn`, `account.keep_suspended`, `account.flag`, `account.dismiss_suggestion`, `account.ai_summary`, `account.erase` |
| Patient Data | `privacy.consent`, `privacy.update`, `privacy.ai_consent`, `patient.search`, `patient.view` |
| Clinic Settings | `timeblock.create`, `timeblock.release`, `doctor.create/update/delete`, `room.create/update/delete`, `service.create`, `service.update` |
| Queue Master | `queue.call_next`, `queue.emergency_override` |
| Walk-in | `walkin.register` |

The list lives in `AUDIT_EVENTS` in `apps/api/src/audit.ts`, and the `AuditEvent` type rejects any
event that isn't on it.

## Requirements

| ID | Requirement | API |
|---|---|---|
| `FR-AUDIT-01` | Every mutating request writes exactly one audit row with actor, action, resource and timestamp | all |
| `FR-AUDIT-02` | Logging is **silent and non-blocking**: a logging failure must not fail the request and must not appear in any UI response (`BR-06`, `NFR-AUD-01`) | all |
| `FR-AUDIT-03` | Non-HTTP events are representable (login, password reset, automatic flag, override) through `event` | — |
| `FR-AUDIT-04` | The actor's type (patient, staff or system) is resolvable from every entry through `actor_type` | `GET /audit-logs` |
| `FR-AUDIT-05` | `details` records enough context to reconstruct what changed, with no secrets or password material. Keys matching `password`, `token`, `secret` or `hash` are dropped before the write. | all |
| `FR-AUDIT-06` | `GET /audit-logs` is admin only (`BR-07`) | `GET /audit-logs` |
| `FR-AUDIT-07` | Supports filtering by date (a clinic calendar day) or range, role, module, event and actor | `GET /audit-logs` |
| `FR-AUDIT-08` | Entries are immutable: no update or delete route exists. The one exception is that deleting a patient's data clears their IP addresses and registration number (`F-23`) | — |

## Acceptance criteria

1. **Given** any mutating request, **when** it completes, **then** exactly one audit row exists for it.
2. **Given** the audit sink is forced to fail, **when** a booking request is made, **then** the booking
   still succeeds and no error surfaces to the caller (`BR-06`).
3. **Given** a patient login, **when** the trail is read, **then** the entry identifies the event as a
   login by a patient actor, not an ambiguous POST.
4. **Given** a patient session, **when** `/audit-logs` is requested, **then** the response is `403`.
5. **Given** an audit payload, **when** inspected, **then** no password or token value is present.

## Test plan

| Level | What | Where |
|---|---|---|
| Unit | redaction of credential-like keys | `audit.integration.test.ts` |
| Integration | auth events, one row each, right actor type and IP; failed login writes none | `audit.integration.test.ts` |
| Integration | automatic BR-02 flag recorded as `account.system_flag` by `system` | `reschedule-cancel.integration.test.ts` |
| Resilience | audit sink failure leaves a booking `201` with no error | `audit.integration.test.ts`, `admin-accounts.integration.test.ts` |
| Security | admin-only read (`401`, `403`); no write routes; no secret in `details` | `audit.integration.test.ts`, `access-control.integration.test.ts` |
| Integration | filters, the KL day boundary, pagination and `total` | `audit.integration.test.ts` |
| Migration | the backfill maps legacy rows to events and actor types | `audit.migration.test.ts` |
| UI | table, badges, filters, pagination, details, empty, error, patient redirect, mobile | `cypress/e2e/f15-audit-ui.cy.ts` |
| End to end | unmocked: an admin's real doctor create and rename, and their login, appear in the trail with the right role, module and details | `cypress/e2e/f15-audit-e2e.cy.ts` |

## Open questions

None. `OQ-08` and the audit-retention part of `OQ-22` were decided on 2026-12-21.

## Commit scope

`feat(F-15): silent audit logging and audit trail reader`
