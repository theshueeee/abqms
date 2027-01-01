---
id: DATA-MODERATION
title: Data Model — Moderation
status: active
parent: docs/SPEC.md
related: [data-model/_overview.md, index/business-rules.md, features/F-12-flagging-and-suspension.md, features/F-19-suspension-mediation-portal.md]
last_verified: 2026-12-30
---

# Data Model — Moderation

Entities: `SuspensionRecord`, `ModerationAction`, `AiReviewSummary`, `CancellationReason`.

## `SuspensionRecord`

| Field | Type | Notes |
|---|---|---|
| `suspension_id` | UUID (PK) | |
| `patient_id` | FK → `Patient` | |
| `flagging_reason` | String | |
| `triggered_by` | Enum(`system`, `staff`) | `system` = automatic on `BR-02` breach |
| `flagged_at` | DateTime | |
| `reviewed_by_staff_id` | FK → `Staff` (nullable) | |
| `reviewed_at` | DateTime? | |
| `outcome` | Enum(`pending`, `suspended`, `reinstated`, `warned`) | `warned` added by `F-19` |
| `admin_notes` | String? | |

**Mapping (OQ-10, decided 2026-11-22):** `SuspensionRecord.outcome` and `Patient.account_status` describe
the same compliance state machine. `pending ⇒ flagged`, `suspended ⇒ suspended`, `reinstated ⇒ active`,
`warned ⇒ active` (`F-19`, 2026-12-21).
The projection is enforced by `apps/api/src/moderation/mapping.ts` and applied by the F-12 review routes;
a suspended patient's fresh login is refused and any pre-existing session is rejected by the auth
middleware (`FR-MOD-06`).

**Narrow slice decided 2026-11-22 (`OQ-10`).** `F-06` creates the first `SuspensionRecord`: a
`BR-02` breach writes `triggered_by = system`, `outcome = pending`, and sets
`Patient.account_status = flagged`. The review actions (suspend, reinstate) and the other two
moderation signals stay with `F-12`.

## `ModerationAction` (`F-19`, migration `20261221000000_f19_mediation`)

One row per review action, so the incident timeline does not depend on overwriting
`SuspensionRecord` fields.

| Field | Type | Notes |
|---|---|---|
| `action_id` | UUID (PK) | |
| `patient_id` | FK → `Patient` | Indexed with `created_at` for the timeline |
| `suspension_id` | FK → `SuspensionRecord` (nullable) | The record the action reviewed |
| `action` | Enum(`suspended`, `reinstated`, `flag_cleared`, `warned`, `kept_suspended`, `suggestion_dismissed`) | `suggestion_dismissed` added by `F-20` (migration `20261229000000_f20_suggestion_dismissed`); it has no `suspension_id`. An admin's flag writes no action: its `SuspensionRecord` is the timeline event |
| `staff_id` | FK → `Staff` | The admin who acted |
| `notes` | String? | Required for `warned` and `kept_suspended` (API-enforced). For `suspended`, the `admin_notes` or else the suspension reason |
| `created_at` | DateTime | Defaults to `now()` |

The action and its `SuspensionRecord`/`Patient` change commit in one transaction (`FR-MED-16`). No
backfill is needed. Earlier reviews still show in the timeline from `SuspensionRecord.reviewed_at`.

## `AiReviewSummary` (`F-20`, migration `20261230000000_f20_ai_review_summary`)

One row per AI summary. Deleted with the patient.

| Field | Type | Notes |
|---|---|---|
| `summary_id` | UUID (PK) | |
| `patient_id` | FK → `Patient` | Indexed with `facts_key` |
| `requested_by_staff_id` | FK → `Staff` | |
| `facts` | JSON | Exactly what was sent to the AI (`FR-AIR-06`) |
| `facts_key` | String | Hash of the account status, concern level and event ids. The summary is current while it matches (`FR-AIR-09`) |
| `summary` | String | 1–600 characters, plain text |
| `suggested_action` | Enum(`flag`, `dismiss`, `suspend`, `warn`, `clear_flag`, `reinstate`, `keep_suspended`) | |
| `model` | String | The `AI_MODEL` used |
| `created_at` | DateTime | |
| `admin_action` | Same enum, nullable | What the admin then did. Agreement is `admin_action = suggested_action` |
| `decided_by_staff_id` | FK → `Staff` (nullable) | |
| `decided_at` | DateTime? | |

## `CancellationReason`

| Field | Type |
|---|---|
| `reason_id` | UUID (PK) |
| `reason_text` | String |
| `is_active` | Boolean |
| `is_system` | Boolean |

Read-only reference data — the booking UI needs a list endpoint to pick from (`OQ-19`, decided
2026-11-22 for `F-06`: `GET /cancellation-reasons` returns the active, non-system reasons).

`is_system = true` marks a reason that only the server may use. `F-06` seeds one
(`...0099`, "Appointment declined after no-show") for the `FR-CHKIN-03` decline path; `F-23` adds `...0098`,
"Patient data deleted", for visits cancelled by a deletion. Neither is
offered to patients, so a patient-supplied system reason id is refused with `404`.

Seeded reasons: `Schedule conflict`, `Feeling unwell`, `No longer needed`, `Other`.

## Moderation signals (from the original spec)

Compliance review watches for: suspicious cancellations · excessive reschedules · emergency-override
abuse (`BR-05` logging exists precisely to support the third one). Only the reschedule signal has a
numeric trigger (`BR-02`, fewer than 5 per 30 days); the other two are **manual-review-only**
(`OQ-10`, decided 2026-11-22) — a reviewer raises a staff flag instead of a threshold firing.