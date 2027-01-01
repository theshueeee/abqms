---
id: API-ACCOUNTS
title: API — Accounts / Moderation
status: active
parent: docs/SPEC.md
related: [api/_conventions.md, index/business-rules.md, data-model/moderation.md, features/F-12-flagging-and-suspension.md]
last_verified: 2026-12-30
---

# API — Accounts / Moderation

| Method | Path | Access | Purpose | Feature |
|---|---|---|---|---|
| `GET` | `/accounts/flagged` | **admin only** | Queue of flagged accounts awaiting review | `F-12` |
| `GET` | `/accounts/suspended` | **admin only** | Accounts under an active suspension, for reinstate review | `F-12` |
| `PATCH` | `/accounts/:id/suspend` | **admin only** | Suspend a flagged account | `F-12` |
| `PATCH` | `/accounts/:id/reinstate` | **admin only** | Clear a flag / reinstate | `F-12`, `F-19` |
| `GET` | `/accounts/review` | **admin only** | The mediation portal table | `F-19` |
| `GET` | `/accounts/:id/timeline` | **admin only** | One patient's incident timeline | `F-19` |
| `PATCH` | `/accounts/:id/warn` | **admin only** | Issue a warning and restore access | `F-19` |
| `PATCH` | `/accounts/:id/keep-suspended` | **admin only** | Record a review that keeps the suspension | `F-19` |
| `PATCH` | `/accounts/:id/flag` | **admin only** | Flag an active account | `F-20` |
| `PATCH` | `/accounts/:id/dismiss-suggestion` | **admin only** | Dismiss a suggested review | `F-20` |
| `POST` | `/accounts/:id/ai-summary` | **admin only** | Summarise one account with AI | `F-20` |

Access follows `index/roles-and-rbac.md`: the review lists and suspend/reinstate are all
admin-only (`OQ-26`, decided 2026-12-17).

## Requirements

- `FR-MOD-01` Flagging can be triggered by the system (`triggered_by = system`, e.g. the `BR-02`
  breach in `F-06`) or by staff.
- `FR-MOD-02` `/accounts/flagged` lists accounts with an unreviewed `SuspensionRecord`
  (`outcome = pending`).
- `FR-MOD-03` Suspend sets `Patient.account_status = suspended`, stores `suspension_reason`, and
  records `reviewed_by_staff_id` + `reviewed_at` + `outcome`.
- `FR-MOD-04` Reinstate returns the account to `active` and records the same review fields.
- `FR-MOD-05` `admin_notes` is optional but persisted on both paths.
- `FR-MOD-06` A suspended patient must be unable to book, reschedule, or register a walk-in.

## Resolved decisions

- `OQ-10` (2026-11-22): mapping is `pending ⇒ flagged`, `suspended ⇒ suspended`, `reinstated ⇒ active`
  (see `data-model/moderation.md`). Only the reschedule signal has a numeric trigger; the other two
  review signals are manual-review-only.
- `OQ-21` (2026-11-22): suspend/reinstate are **admin only**. Since `OQ-26` (2026-12-17) the review
  lists are too.

## F-19 mediation contracts

### `GET /accounts/review?status=&q=&page=`

- `status` is `all` (default), `flagged`, `suspended` or `warned`. `page` starts at 1, with 10 rows
  per page. `q` is optional; if given it must be 2–100 trimmed characters, matched case-insensitively
  against `full_name` and `last_known_id_number`. Any invalid parameter returns `400`.
- **Flagged** = `account_status = flagged`. **Suspended** = `account_status = suspended`. **Warned** =
  the latest `SuspensionRecord` has `outcome = warned` and `reviewed_at` in the last 90 days.
- Rows are sorted by their latest activity (the newest of `flagged_at`, `reviewed_at` and
  `ModerationAction.created_at`), newest first.

```json
{
  "items": [{
    "patient": { "patient_id": "…", "full_name": "…", "ic_number": "880214-10-5345", "phone_number": "…", "email": "…", "account_status": "suspended" },
    "review_status": "suspended",
    "signals": { "late_cancellations": 4, "no_shows": 0, "reschedules": 1, "window_days": 90 },
    "last_action": { "label": "System flagged", "at": "…", "by": null }
  }],
  "counts": { "all": 6, "flagged": 3, "suspended": 2, "warned": 1 },
  "page": 1, "page_size": 10, "total": 6
}
```

`ic_number` is `last_known_id_number`, or `null`. `review_status` is `flagged`, `suspended` or `warned`.
A late cancellation is a cancelled appointment with `cancelled_at` less than 24 hours before
`scheduled_datetime`, excluding the decline path (`details.path = "decline_reschedule"`, system
reason). `counts` ignore `q` and `page`.

### `GET /accounts/:id/timeline`

Returns `{ patient, review_status, events }`, newest first. The `patient` object has the same fields
as above. Each event is `{ type, at, source, title, details }`:

- `flagged`: `source` is `system` or the admin's name; `details.reason` holds `flagging_reason`.
- `suspended`, `reinstated`, `flag_cleared`, `warned`, `kept_suspended`: from `ModerationAction`,
  falling back to `SuspensionRecord` review fields for reviews made before `F-19`; `details.notes`.
- `late_cancellation` and `cancellation` (last 90 days): `details` holds the service, doctor,
  `reason_text` and `minutes_before` (null when `cancelled_at` is null).
- `no_show` and `reschedule` (last 90 days): service, doctor, old and new times.

Unknown patient: `404`. `password_hash`, the ID type and `suspension_reason` stay internal. The
admin's notes are returned only to admins.

### Review actions

| Request | Allowed from | Effect | Wrong status |
|---|---|---|---|
| `PATCH /accounts/:id/warn { admin_notes }` | flagged, suspended | latest open record → `warned`; account `active`; `suspension_reason` cleared; warning notification queued (`F-14`) | `409 { error: "Account has nothing to warn about" }` |
| `PATCH /accounts/:id/keep-suspended { admin_notes }` | suspended | `ModerationAction(kept_suspended)` only | `409 { error: "Account has no active suspension to review" }` |
| `PATCH /accounts/:id/reinstate { admin_notes? }` | suspended, **flagged** (new) | suspended → `reinstated` (as `F-12`); flagged → pending record `reinstated`, action `flag_cleared`; account `active` | `409` as today |

- `admin_notes` is trimmed, 1–1000 characters where it is required. Missing or empty returns
  `400 { error: "Notes are required" }`.
- Each action takes a patient-scoped advisory lock and re-reads `account_status` inside the
  transaction. A status that changed since the panel loaded returns
  `409 { error: "Account changed. Reload and try again." }` (`FR-MED-17`).
- Each action writes one `ModerationAction` and one audit row (`BR-06`: an audit failure does not
  fail the action). The suspend action also writes `ModerationAction(suspended)` from `F-19` on.
- `GET /accounts/flagged` and `GET /accounts/suspended` stay unchanged for compatibility.

### As built (2026-12-21)

- Every action body also accepts an optional `expected_status` (`active`, `flagged` or `suspended`): the
  status the panel loaded. A mismatch inside the lock is the `FR-MED-17` `409`. Without it, the
  wrong-status `409` from the table above applies.
- Success returns `{ suspension, patient_id, action }`. `action` is `suspended`, `warned`,
  `kept_suspended`, `reinstated` or `flag_cleared`.
- An action resolves every open record of the current state, not only the newest.
- `signals` also carries `strongest` (`late_cancellations`, `no_shows`, `reschedules` or `null`), using the
  `FR-MED-06` ranking.
- The decline-path exclusion is applied by time, not by reading the audit log: a cancellation made after
  the check-in window closed (slot + 15 minutes) is counted and shown as a `no_show`.
- A staff-raised flag has no staff id, so its `source` is `Staff` and its label "Flagged by staff".
- `last_action.label` is one of: "System flagged", "Flagged by staff", "Suspended by <admin>", "Warned by
  <admin>", "Kept suspended by <admin>", "Reinstated by <admin>" or "Flag cleared by <admin>".

## F-20 suggested reviews (part 1, built 2026-12-29)

- `GET /accounts/review` also accepts `status=suggested`, and `counts` has `suggested`. **All** leaves
  suggestions out. A suggested row has `review_status` `active` or `warned`, and `last_action` can be `null`.
  High concern comes first, then the newest incident.
- Every row, and `GET /accounts/:id/timeline`, carries `concern` (`low`, `medium` or `high`, `FR-AIR-01`). The
  timeline also has `signals` (as on a row) and `suggested` (boolean).
- **Suggested** = `account_status = active`, Medium or High, and an incident later than every review decision
  (`ModerationAction.created_at`, or `SuspensionRecord.reviewed_at` for reviews before `F-19`). A late
  cancellation happens at `cancelled_at`; a no-show at the end of its check-in window.
- Both actions use the `F-19` lock, `expected_status` and response shape.

| Request | Effect | Errors |
|---|---|---|
| `PATCH /accounts/:id/flag { reason, expected_status? }` | New pending `SuspensionRecord` (`staff`); account `flagged`; `action = flagged` | `400` reason missing or over 500 characters · `409 { error: "Only an active account can be flagged" }` |
| `PATCH /accounts/:id/dismiss-suggestion { admin_notes?, expected_status? }` | `ModerationAction(suggestion_dismissed)`; `suspension` is `null` | `409 { error: "Account is not suggested for review" }` |

## F-20 AI summary (part 2, built 2026-12-30)

- `GET /accounts/review` also returns `ai: { enabled, decided, followed }`. `decided` counts the summaries an
  admin acted on, and `followed` those where the action matched the suggestion.
- `GET /accounts/:id/timeline` also returns `ai_summary`: the saved summary while it is current, or `null`.
  `ai_consent` says whether the patient agreed to AI summaries (`FR-PRIV-07`).
  Opening the timeline writes a `patient.view` audit row (`FR-RET-03`).

### `POST /accounts/:id/ai-summary` (no body)

`200 { ai_summary: { summary_id, summary, suggested_action, created_at } }`. A current summary is returned
again without a new AI call, even when the service is off. `suggested_action` is one of:

| Account | Allowed |
|---|---|
| suggested | `flag`, `dismiss` |
| flagged | `suspend`, `warn`, `clear_flag` |
| suspended | `reinstate`, `warn`, `keep_suspended` |

| Error | When |
|---|---|
| `404` | Unknown patient |
| `409` | Nothing to review, the patient has not agreed to AI summaries, or the account changed during the AI call (nothing is saved) |
| `429` | The AI service's limit is reached |
| `502` | The service failed, took over 15 seconds, or sent an invalid reply |
| `503` | The service is not set up |

- The request sends only the `FR-AIR-06` facts. Its events are the timeline's, from the last 90 days,
  including earlier reviews by type only (for example `warned`), never their notes or who made them.
- Every review action also accepts `summary_id`, the summary on screen. It is saved with the action, in the
  same transaction. One that is malformed, another patient's, already decided or out of date is ignored.
- Each new summary writes an `account.ai_summary` audit row, without the summary text.

## F-23 Deleting a patient's data

`POST /accounts/:id/erase` (admin only, no body) permanently deletes a patient's personal data and returns `204`.
What is removed is in `features/F-23-my-data-and-deletion.md`. It returns `400` for a malformed id, `404` for an
unknown or already deleted patient, and `409` while the patient is in today's queue. Every other route here returns
`404` for a deleted patient.
