---
id: DATA-PATIENT-STAFF
title: Data Model — Patient & Staff
status: active
parent: docs/SPEC.md
related: [data-model/_overview.md, index/roles-and-rbac.md, index/business-rules.md]
last_verified: 2026-12-17
---

# Data Model — Patient & Staff

## `Patient`

| Field | Type | Notes |
|---|---|---|
| `patient_id` | UUID (PK) | |
| `full_name` | String | |
| `email` | String (unique) | |
| `phone_number` | String | |
| `password_hash` | String | Hashing algorithm undecided — `OQ-22` |
| `date_of_birth` | DateTime | |
| `account_status` | Enum(`active`, `suspended`, `flagged`) | Mapping to `SuspensionRecord.outcome` undecided — `OQ-10` (narrow slice decided 2026-11-22: a `BR-02` breach sets `flagged`) |
| `suspension_reason` | String? | |
| `last_known_id_type` | String? | For OCR-reused ID (MyKad / Passport) |
| `last_known_id_number` | String? | |
| `privacy_notice_version` | String? | The notice the patient agreed to (`F-21`); null before `F-21` |
| `privacy_consent_at` | DateTime? | When they agreed |
| `consent_guardian_name` | String? | Who agreed for a patient under 18 |
| `ai_consent_at` | DateTime? | When they agreed to AI summaries; null means no |
| `erased_at` | DateTime? | When the personal data was deleted (`F-23`). The row stays, without an identity |
| `created_at` / `updated_at` | DateTime | |

`Patient.reschedule_credits` was **dropped** by `OQ-03` (2026-11-22). The reschedule budget is
counted from `RescheduleLog` rows instead — see `data-model/scheduling.md`.

`F-22` (2027-01-01) **dropped** twelve walk-in columns the clinic does not need: `race`, `religion`,
`marital_status`, `educational_level`, `occupation_status`, `occupation`, `oku_no`, `pensioner_no`,
`office_address`, `office_postcode`, `office_city` and `office_state`.

Patient login uses the unique email address plus password (`OQ-01`, decided 2026-10-29).

## `Staff`

| Field | Type | Notes |
|---|---|---|
| `staff_id` | UUID (PK) | |
| `full_name` | String | |
| `email` | String (unique) | |
| `password_hash` | String | |
| `phone_number` | String | |
| `role` | Enum(`admin`) | The only staff role (`OQ-26`). Doctors are **NOT** a role here (`BR-08`); see `OQ-02` for how the doctor resource is modelled |
| `is_active` | Boolean | Inactive staff must fail authentication (`F-03`) |
| `provisioned_by` | FK → `Staff.staff_id` (self-ref, nullable) | Tracks who created the account |
| `created_at` / `updated_at` | DateTime | |

**Former gap (`OQ-02`):** `Appointment.doctor_staff_id` was a FK to `Staff`, but no `Staff` row can
represent a doctor under the current `role` enum. One of these must change:
(a) add a non-login `doctor` role to the enum, (b) split out a `Doctor` entity, or
(c) relabel bookings to reference a staff-managed doctor resource table.

**Decided 2026-12-15 (`OQ-02`): option (b).** Doctors move to their own `Doctor` table with no login,
managed by admins. Built in `F-17`; see `data-model/clinic-resources.md`.

## Authentication support records

`Session` stores an opaque token hash, actor type, patient/staff reference, expiry, and optional
revocation timestamp. `PasswordResetToken` stores only a hash of the single-use token, its account
reference, expiry, and consumption timestamp. `LoginAttempt` stores the normalized login key,
failure count, block expiry, and update timestamp so throttling is durable across API restarts.
Passwords use Argon2id; see `OQ-12` and `OQ-22`.