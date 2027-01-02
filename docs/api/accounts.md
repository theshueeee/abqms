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
| `GET` | `/accounts/suspended` | **admin only** | Accounts under an active suspension, for reinstate review | `F-12` |
| `PATCH` | `/accounts/:id/suspend` | **admin only** | Suspend a suggested account | `F-12`, `F-25` |
| `PATCH` | `/accounts/:id/reinstate` | **admin only** | Unsuspend an account | `F-12`, `F-25` |
| `GET` | `/accounts/review` | **admin only** | The account review table | `F-19` |
| `GET` | `/accounts/:id/timeline` | **admin only** | One patient's incident timeline | `F-19` |
| `POST` | `/accounts/:id/ai-summary` | **admin only** | Summarise one account with AI | `F-20` |

Access follows `index/roles-and-rbac.md`: the review lists and suspend/reinstate are all
admin-only (`OQ-26`, decided 2026-12-17).

## Requirements

- `FR-MOD-03` Suspend sets `Patient.account_status = suspended`, stores `suspension_reason`, and
  records `reviewed_by_staff_id` + `reviewed_at` + `outcome`.
- `FR-MOD-04` Reinstate returns the account to `active` and records the same review fields.
- `FR-MOD-06` A suspended patient must be unable to book, reschedule, or register a walk-in.

## Review contracts (`F-19`, `F-20`, simplified by `F-25`)

### `GET /accounts/review?status=&q=&page=`

- `status` is `suggested` (default) or `suspended`. `page` starts at 1, with 10 rows per page. `q` is optional; if
  given it must be 2–100 trimmed characters, matched case-insensitively against `full_name` and
  `last_known_id_number`. Any invalid parameter returns `400`.
- **Suggested** = not suspended, Medium or High concern (`FR-AIR-01`), and an incident later than every review
  decision (`ModerationAction.created_at`, or `SuspensionRecord.reviewed_at` for reviews before `F-19`). High comes
  first, then the newest incident. **Suspended** = `account_status = suspended`, newest activity first.

```json
{
  "items": [{
    "patient": { "patient_id": "…", "full_name": "…", "ic_number": "880214-10-5345", "phone_number": "…", "email": "…", "account_status": "suspended" },
    "review_status": "suspended",
    "signals": { "late_cancellations": 4, "no_shows": 0, "reschedules": 1, "strongest": "late_cancellations", "window_days": 90 },
    "concern": "medium",
    "last_action": { "label": "Suspended by …", "at": "…", "by": "…" }
  }],
  "counts": { "suggested": 3, "suspended": 2 },
  "page": 1, "page_size": 10, "total": 2,
  "ai": { "enabled": true, "decided": 0, "followed": 0 }
}
```

`ic_number` and `last_action` can be `null`. `review_status` is `suspended` or `active`. A late cancellation was made
less than 24 hours before the slot; one made after the check-in window closed (slot + 15 minutes) counts as a no-show.
`counts` ignore `q` and `page`.

### `GET /accounts/:id/timeline`

Returns `{ patient, review_status, signals, concern, suggested, ai_consent, ai_summary, events }`, events newest
first. Each event is `{ type, at, source, title, details }`:

- `suspended`, `reinstated`: from `ModerationAction`, or the `SuspensionRecord` for reviews before `F-19`.
- `flagged`, `flag_cleared`, `warned`, `kept_suspended`, `suggestion_dismissed`: history from before `F-25`.
- `late_cancellation`, `cancellation`, `no_show` and `reschedule`: the last 90 days, with the visit's details.

Unknown patient: `404`. Admin notes, `password_hash`, the ID type and `suspension_reason` are never returned.

### Review actions

| Request | Effect | `409` |
|---|---|---|
| `PATCH /accounts/:id/suspend` | New `SuspensionRecord` (`suspended`); account `suspended`; the reason is the counts, for example "3 no-shows in 90 days" | "Account is already suspended", "Account is not suggested for review" |
| `PATCH /accounts/:id/reinstate` | Open suspensions → `reinstated`; account `active`; reason cleared | "Account is not suspended" |

- The body is optional: `expected_status` (the status the panel loaded) and `summary_id`. A reason or notes are ignored.
- Each action takes a patient-scoped lock. If `expected_status` no longer matches, it returns
  `409 { error: "Account changed. Reload and try again." }` (`FR-MED-17`).
- Each action writes one `ModerationAction` and one audit row. Success returns `{ suspension, patient_id, action }`,
  where `action` is `suspended` or `reinstated`.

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
| suggested | `suspend`, `dismiss` |
| suspended | `reinstate`, `keep_suspended` |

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
