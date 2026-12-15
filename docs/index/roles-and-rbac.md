---
id: IDX-RBAC
title: Roles and RBAC
status: active
parent: docs/SPEC.md
related: [index/business-rules.md, api/_conventions.md, features/F-03-staff-provisioning-rbac.md]
last_verified: 2026-11-21
---

# Roles and RBAC

Authoritative role/capability matrix. Authorization facts live here; endpoints in `api/*` reference
this file instead of restating permissions. Enforcement is `BR-07` / `NFR-RBAC-01`.

## Actors

| Actor | Type | Can log in? | Key capabilities |
|---|---|---|---|
| **Patient** | Human, web portal (mobile-friendly, no install) | Yes | Sign up/login, book / reschedule / cancel appointments, walk-in registration, view live queue position (distance-to-turn), view own records |
| **Dental Assistant** | Human, staff role `dental_assistant` | Yes | Manage queue (call next, emergency override), register walk-ins, manage doctor calendar/time-blocks, review flagged accounts (suspension is admin-only), view analytics |
| **Admin** | Human, staff role `admin` | Yes | Everything a Dental Assistant can do, plus provision staff accounts (`provisioned_by` self-reference) and, planned (`F-17`), manage doctors and rooms in Settings |
| **OCR** | Internal system actor | No | Auto-extracts patient data from ID during walk-in registration |
| **Email (Resend)** | External system actor | No | Delivers booking confirmations and reminders |

**Doctors are not actors in this system** — they have no login and no role (`BR-08`). The "doctor
resource" that bookings are assigned to is, per `OQ-02` (decided 2026-12-15), a separate `Doctor` table
managed by admins (`F-17`, planned); today it is still a staff-linked placeholder.

## Endpoint × role matrix

| Capability | Patient | Dental Assistant | Admin | Endpoints |
|---|---|---|---|---|
| Sign up / login / forgot / reset password | ✅ own | ✅ own | ✅ own | `api/auth.md` |
| Create staff account | ❌ | ❌ | ✅ | `POST /auth/staff/create` |
| Read appointment types / doctors / cancel reasons | ✅ | ✅ | ✅ | `api/_conventions.md` (read-only reference data) |
| Read rooms (selection list) | ✅ | ✅ | ✅ | `GET /rooms` — planned (`F-17`), `api/clinic-resources.md` |
| Add / edit / delete doctors and rooms | ❌ | ❌ | ✅ | `POST/PATCH/DELETE /doctors`, `/rooms` — planned (`F-17`), `api/clinic-resources.md` |
| Book appointment | ✅ own | ✅ | ✅ | `POST /appointments` |
| List appointments | own only | filterable by date/doctor | filterable by date/doctor | `GET /appointments` |
| Check in | ✅ own only | ✅ | ✅ | `POST /appointments/:id/checkin` |
| Reschedule / cancel | ✅ own | ✅ | ✅ | `api/appointments.md` |
| Read own reschedule allowance | ✅ own | ✅ (`?patient_id=`) | ✅ | `GET /appointments/policy-limits` |
| Walk-in OCR + register | ✅ | ✅ | ✅ | `api/walkin-queue.md` |
| Live queue position | ✅ own ticket | ✅ | ✅ | `GET /queue/live/:doctor_staff_id` |
| Master View | ❌ | ✅ | ✅ | `GET /queue/master-view` |
| Call next | ❌ | ✅ | ✅ | `POST /queue/call-next` |
| Emergency override | ❌ | ✅ | ✅ | `POST /queue/emergency-override` |
| Time-block management | read-only | ✅ | ✅ | `api/timeblocks.md` |
| Suspension review lists (flagged / suspended) | ❌ | ✅ view | ✅ view | `api/accounts.md` |
| Suspend / reinstate an account | ❌ | ❌ | ✅ | `PATCH /accounts/:id/suspend`, `PATCH /accounts/:id/reinstate` |
| Analytics dashboard | ❌ | ✅ (`OQ-21`) | ✅ | `GET /analytics/dashboard` |
| Audit logs | ❌ | ✅ | ✅ | `GET /audit-logs` |

## Enforcement notes

- Role is resolved **server-side** at login; the client never asserts its own role.
- Patient portal routes verify the current actor through `GET /auth/me` before rendering patient content; staff sessions are redirected to the staff portal.
- Staff accounts are deactivatable via `Staff.is_active`; an inactive staff member must fail
  authentication even with correct credentials (`F-03`).
- Read-only reference data (appointment types, doctors, cancellation reasons) must be readable by
  patients or the booking UI cannot function — see `OQ-19`.
- Reschedule and cancel are refused on terminal statuses (`cancelled`, `completed`, `no_show`,
  `checked_in`). The single exception is the `FR-CHKIN-03` decline path, which cancels a `no_show`
  appointment (`OQ-25`).