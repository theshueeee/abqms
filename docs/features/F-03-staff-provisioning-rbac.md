---
id: F-03
title: Staff Provisioning & RBAC Enforcement
spec_status: complete
delivery_status: shipped
blocked_by: []
parent: docs/SPEC.md
related: [api/auth.md, index/roles-and-rbac.md, api/_conventions.md]
rules: [BR-07, BR-08]
depends_on: [F-02]
last_verified: 2026-12-21
---

# F-03 — Staff Provisioning & RBAC Enforcement

## Purpose

Allow an admin to provision staff accounts and guarantee that every route is authorised server-side.

## In scope

`POST /auth/staff/create`, `provisioned_by` tracking, `is_active` lifecycle, the admin accounts page
(`frontend/pages/admin-accounts.md`), a reusable server-side RBAC guard applied to all routes.

## Out of scope

Patient signup (`F-02`), the business actions those staff perform (later features).

## First admin bootstrap

When a database has no Admin account, an operator may explicitly run
`npm run bootstrap:admin --workspace apps/api` to create the first active Admin. The command requires
`BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_PHONE`,
`BOOTSTRAP_ADMIN_PASSWORD` (minimum 12 characters), and
`BOOTSTRAP_ADMIN_CONFIRM_DATABASE` matching the host in `DATABASE_URL`. It refuses to run in
production, when an Admin already exists, or when the email belongs to a patient or staff account;
it never runs during application startup or deployment.
The password is hashed with Argon2id and is never logged or stored in plaintext. Once an Admin
exists, create any additional staff through the admin-only `POST /auth/staff/create` route.

Run the command only after checking the configured non-production database. If the confirmation
host does not match, the command exits before writing and reports the expected database host.
Provide the password through a temporary, untracked runtime environment; never put it in a script
or commit it in an environment file.

## Requirements

| ID | Requirement | API |
|---|---|---|
| `FR-STAFF-01` | Only `admin` may create staff accounts | `POST /auth/staff/create` |
| `FR-STAFF-02` | The creator is recorded in `Staff.provisioned_by` | `POST /auth/staff/create` |
| `FR-STAFF-03` | `role` accepts only `admin` (`OQ-26`) — **no doctor role** (`BR-08`) | `POST /auth/staff/create` |
| `FR-STAFF-04` | Duplicate staff email is rejected | `POST /auth/staff/create` |
| `FR-STAFF-05` | An `is_active = false` staff member fails authentication with correct credentials | `POST /auth/login` |
| `FR-STAFF-06` | Every route is guarded server-side; unauthenticated and wrong-role calls are refused with no data leakage | all |
| `FR-STAFF-07` | The guard is applied centrally so a new route cannot silently ship unguarded | all |
| `FR-STAFF-08` | Staff creation, deactivation and reactivation are audited, without email or password (`F-15`) | `POST /auth/staff/create`, `PATCH /auth/staff/:id` |
| `FR-STAFF-09` | An admin can list admin accounts, with who added each; password hashes are never returned | `GET /auth/staff` |
| `FR-STAFF-10` | An admin can deactivate or reactivate an account. There is no delete, because other records refer to it | `PATCH /auth/staff/:id` |
| `FR-STAFF-11` | Deactivating your own account or the last active admin is refused, including concurrent requests | `PATCH /auth/staff/:id` |
| `FR-STAFF-12` | Deactivating revokes that admin's sessions in the same transaction; reactivating does not restore them | `PATCH /auth/staff/:id` |
| `FR-STAFF-13` | A patient and an admin cannot share an email, since login looks for patients first: admin creation and patient signup patient signup and walk-in registration (`FR-WALKIN-20`) all refuse it | `POST /auth/staff/create`, `POST /auth/signup`, `POST /walkin/register` |

## Acceptance criteria

1. **Given** a patient session, **when** `POST /auth/staff/create` is called, **then** the
   response is `403` and no staff row is created.
2. **Given** an `admin` session, **when** a valid staff payload is posted, **then** the row exists with
   `provisioned_by` set to the admin's `staff_id`.
3. **Given** an `admin` session, **when** `role: "doctor"` or `role: "dental_assistant"` is posted, **then** the request is rejected
   by validation.
4. **Given** a deactivated staff account, **when** it attempts login, **then** authentication fails even
   with the correct password.
5. **Given** any protected route, **when** called with no session, **then** the response is `401` with
   no resource data.

## Test plan

| Level | What | Fixtures |
|---|---|---|
| Integration | admin creates an admin account; patient is refused | `staff-admin`, `patient-booker` |
| Integration | invalid role rejected | `staff-admin` |
| Integration | deactivated account cannot authenticate | `staff-inactive` |
| Guard sweep | every registered route is covered by the guard (list routes from the router, assert protected) | `patient-booker` |
| Negative | no-session call on each protected route returns 401 | none |
| Access table | `access-control.integration.test.ts` lists every route; a new route fails until added | own patient and admin |
| Accounts | `admin-accounts.integration.test.ts` (runs on its own), `f03-admins-ui.cy.ts`, `f03-admins-e2e.cy.ts` | own admins |
| E2E | no-session staff provisioning returns 401 through the running API | `cypress/e2e/auth.cy.ts` |

## Open questions

`OQ-02` — does not block staff provisioning itself. Decided 2026-12-15: doctors become a separate
non-login `Doctor` table managed by admins (`F-17`); `FR-STAFF-03` still has no doctor role.

## Checkpoint notes (2026-11-17)

The shared session guard and role checks typecheck successfully. Database-backed login throttling
is now shared across API instances. Integration coverage now passes for admin provisioning, creator
tracking, invalid roles, inactive staff, patient refusal, and unauthenticated access.

## Known limits

- An email already shared by a patient and an admin is not repaired; login still picks the patient.
- A first password is never sent by the app (`OQ-28`, decided 2026-12-25: email carries reset links
  only); the adding admin shares it privately. The new admin can then use Forgot Password, whose link
  goes by email (`F-14`).

## Commit scope

`feat(F-03): staff provisioning and server-side RBAC guard`