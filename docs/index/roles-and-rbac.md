---
id: IDX-RBAC
title: Roles and RBAC
status: active
parent: docs/SPEC.md
related: [index/business-rules.md, api/_conventions.md, features/F-03-staff-provisioning-rbac.md]
last_verified: 2026-12-21
---

# Roles and RBAC

Authoritative role/capability matrix. Authorization facts live here; endpoints in `api/*` reference
this file instead of restating permissions. Enforcement is `BR-07` / `NFR-RBAC-01`.

## Actors

| Actor | Type | Can log in? | Key capabilities |
|---|---|---|---|
| **Patient** | Human, web portal (mobile-friendly, no install) | Yes | Sign up/login, book / reschedule / cancel appointments, view live queue position (distance-to-turn), view own records |
| **Admin** | Human, staff role `admin` (the only staff role) | Yes | Manage queue (call next, emergency override), register walk-ins, view every doctor's afternoon schedule and book on a patient's behalf (`F-18`), manage doctor calendar/time-blocks, review flagged accounts and suspend/reinstate/warn (`F-12`, `F-19`), view analytics and audit logs, provision admin accounts (`provisioned_by` self-reference), manage doctors and rooms (`F-17`) |
| **OCR** | Internal system actor | No | Auto-extracts patient data from ID during walk-in registration |
| **Web Push (browser push services)** | External system actor | No | Delivers booking confirmations, reminders and account warnings to patients who allowed notifications (`D-06`) |

There are exactly two login roles, **Patient** and **Admin** (`OQ-26`, decided 2026-12-17). Wherever another
document says "staff", it means an admin: `Staff` is the table that stores admin accounts.

**Doctors are not actors in this system** — they have no login and no role (`BR-08`). The "doctor
resource" that bookings are assigned to is, per `OQ-02` (decided 2026-12-15), a separate `Doctor` table
managed by admins (`F-17`).

## Endpoint × role matrix

| Capability | Patient | Admin | Endpoints |
|---|---|---|---|
| Sign up / login / forgot / reset password | ✅ own | ✅ own | `api/auth.md` |
| Read own records | ✅ own | ❌ | `GET /patients/me/records` — `api/auth.md` |
| Agree to the privacy notice | ✅ own | ❌ (records it at a walk-in) | `POST /patients/me/consent` — `api/auth.md` |
| See, correct and delete own data (`F-23`) | ✅ own | ❌ | `/patients/me` — `api/auth.md` |
| Delete a patient's data (`F-23`) | ❌ | ✅ | `POST /accounts/:id/erase` — `api/accounts.md` |
| List inactive patients (`F-24`) | ❌ | ✅ | `GET /patients/inactive` — `api/auth.md` |
| Save or remove own push subscriptions | ✅ own | ❌ | `POST`/`DELETE /notifications/subscriptions` — `api/notifications.md` |
| Create staff account | ❌ | ✅ | `POST /auth/staff/create` |
| List, deactivate, reactivate admin accounts | ❌ | ✅ | `GET /auth/staff`, `PATCH /auth/staff/:id` — `api/auth.md` |
| Read appointment types / doctors / cancel reasons | ✅ | ✅ | `api/_conventions.md` (read-only reference data) |
| List all services, add, edit, activate, deactivate | ❌ | ✅ | `GET /appointment-types/all`, `POST/PATCH /appointment-types` — `api/appointments.md` |
| Read rooms (selection list) | ✅ | ✅ | `GET /rooms` — `api/clinic-resources.md` |
| Add / edit / delete doctors and rooms | ❌ | ✅ | `POST/PATCH/DELETE /doctors`, `/rooms` — `api/clinic-resources.md` |
| Book appointment | ✅ own | ✅ | `POST /appointments` |
| List appointments | own only | filterable by date/doctor | `GET /appointments` |
| Check in | ✅ own only | ✅ | `POST /appointments/:id/checkin` |
| Reschedule / cancel | ✅ own | ✅ | `api/appointments.md` |
| Read own reschedule allowance | ✅ own | ✅ (`?patient_id=`) | `GET /appointments/policy-limits` |
| Walk-in OCR + register | ❌ | ✅ | `api/walkin-queue.md` |
| Live queue position | ✅ own ticket | ❌ (`OQ-27`) | `GET /queue/live/:doctor_id` |
| Master View | ❌ | ✅ | `GET /queue/master-view` |
| Call next | ❌ | ✅ | `POST /queue/call-next` |
| Emergency override | ❌ | ✅ | `POST /queue/emergency-override` |
| Time-block management | read-only: times only, no reason or notes | ✅ | `api/timeblocks.md` |
| Suspension review lists (flagged / suspended) | ❌ | ✅ | `api/accounts.md` |
| Suspend / reinstate an account | ❌ | ✅ | `PATCH /accounts/:id/suspend`, `PATCH /accounts/:id/reinstate` |
| Flag an account / dismiss a suggested review (`F-20`) | ❌ | ✅ | `PATCH /accounts/:id/flag`, `PATCH /accounts/:id/dismiss-suggestion` |
| Summarise an account with AI (`F-20`) | ❌ | ✅ | `POST /accounts/:id/ai-summary` |
| Analytics dashboard | ❌ | ✅ | `GET /analytics/dashboard` |
| Audit logs | ❌ | ✅ | `GET /audit-logs` |

## Enforcement notes

- Role is resolved **server-side** at login; the client never asserts its own role.
- Patient portal routes verify the current actor through `GET /auth/me` before rendering patient content; staff sessions are redirected to the staff portal.
- Staff accounts are deactivatable via `Staff.is_active`; an inactive staff member must fail
  authentication even with correct credentials (`F-03`).
- Read-only reference data (appointment types, doctors, cancellation reasons) must be readable by
  patients or the booking UI cannot function — see `OQ-19`.
- Reschedule and cancel are refused on terminal statuses (`cancelled`, `completed`, `no_show`,
  `checked_in`), with no exception: the `FR-CHKIN-03` decline path that cancelled a `no_show` was removed
  on 2026-12-23 (`OQ-25` reversed).