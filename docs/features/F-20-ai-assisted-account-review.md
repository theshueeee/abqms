---
id: F-20
title: AI-Assisted Account Review
spec_status: complete
delivery_status: tested
blocked_by: []
parent: docs/SPEC.md
related: [api/accounts.md, data-model/moderation.md, frontend/pages/staff-compliance.md, features/F-12-flagging-and-suspension.md, features/F-19-suspension-mediation-portal.md]
rules: [BR-02, BR-06, BR-07]
depends_on: [F-12, F-19]
last_verified: 2026-12-30
---

# F-20 — AI-Assisted Account Review

> **Changed by `F-25` (2027-01-03):** Flag account and Dismiss are replaced by Suspend, and the AI actions changed. See `features/F-25-simpler-account-review.md`.

## Purpose

Help an admin notice patients with a worrying attendance pattern and understand it quickly.
**Rules detect, AI explains, an admin decides.** Today a patient with six no-shows is never brought to
anyone's attention, because `BR-02` (reschedules) is the only automatic flag.

## In scope

On the existing Account review page (`/staff/compliance`): a concern level, a **Suggested** tab with
**Flag account** and **Dismiss**, an AI summary on request, and a record of how often admins agree with it.

## Out of scope

- Automatic flags, warnings or suspensions from this feature. `BR-02` stays the only automatic flag (`OQ-10`).
- Training a model, chat, and anything shown to patients.

## Decisions (2026-12-29)

1. **The concern level is a fixed rule, not AI**, so it is repeatable and testable (`FR-AIR-01`).
2. **The AI receives only the facts listed in `FR-AIR-06`.** No identity, demographic or typed text leaves
   the system. This also means text a patient types can never steer the AI.
3. **The AI runs only when an admin clicks.** With reuse (`FR-AIR-09`) this suits a free tier.
4. **The provider is a setting.** Any service with an OpenAI-compatible chat endpoint works. Groq's free tier
   is the first choice; see `OQ-29` before real patient data is used.

## Requirements

### Concern level and Suggested tab

| ID | Requirement | API |
|---|---|---|
| `FR-AIR-01` | Every patient in the portal has a concern level from the `FR-MED-06` counts over the last 90 days. **High:** 3 or more no-shows, or 5 or more no-shows and late cancellations combined. **Medium:** 2 no-shows, or 3 or more combined. **Low:** anything less. Reschedules do not count, because `BR-02` covers them. | `GET /accounts/review`, `/accounts/:id/timeline` |
| `FR-AIR-02` | A **Suggested** tab, with a count, lists patients whose `account_status` is `active`, whose level is Medium or High, and who have at least one no-show or late cancellation since their last review decision (any `ModerationAction`, including a dismissal). High comes first, then the newest incident. Search and paging work as in `FR-MED-04` and `FR-MED-05`. **All** does not include suggestions. | `GET /accounts/review?status=suggested` |
| `FR-AIR-03` | **Dismiss** removes a suggestion and records who did it, with optional notes. The patient is suggested again only after a new incident. | `PATCH /accounts/:id/dismiss-suggestion` |
| `FR-AIR-04` | **Flag account** on an active patient creates a pending `SuspensionRecord` (`triggered_by = staff`) and sets the account to `flagged`. The reason is required and starts filled in from the counts, for example "3 no-shows, 1 late cancellation in 90 days". The patient can still sign in and book, as with any flag. | `PATCH /accounts/:id/flag` |

### AI summary

| ID | Requirement | API |
|---|---|---|
| `FR-AIR-05` | **Summarise with AI** in the review panel, for suggested, flagged and suspended patients, shows 2–3 sentences and one suggested action, labelled "AI-generated. Check the timeline before deciding." The real counts and concern level, taken from the database, are shown beside it. | `POST /accounts/:id/ai-summary` |
| `FR-AIR-06` | The request contains **only**: account status, concern level, the three counts, the number of completed visits in 90 days, and a list of events, each with a type, days ago and (for a cancellation) minutes before the slot. It never contains a name, IC, phone, email, date of birth, any internal ID, demographic field (gender, nationality), service, doctor, exact date, cancellation or reschedule reason, flag reason or admin note. | same |
| `FR-AIR-07` | The reply must be JSON with `summary` (1–600 characters) and `suggested_action`, which must be valid for the account: suggested → `flag`, `dismiss`; flagged → `suspend`, `warn`, `clear_flag`; suspended → `reinstate`, `warn`, `keep_suspended`. Anything else is an error and is not saved. The summary is shown as plain text. | same |
| `FR-AIR-08` | The AI changes nothing. Its suggested action is text only: it presses, preselects and prefills nothing. | — |
| `FR-AIR-09` | A summary is saved, and shown again without a new AI call until the patient's events, concern level or account status change. | same, and `/timeline` |

### Agreement record, failures and access

| ID | Requirement | API |
|---|---|---|
| `FR-AIR-10` | When an admin acts while a summary is on screen, the action they took is saved on that summary, in the same transaction as the action. | all review actions |
| `FR-AIR-11` | The page shows how often admins agreed: "Admins followed 14 of 17 AI suggestions (82%)", or "No AI suggestions reviewed yet". | `GET /accounts/review` |
| `FR-AIR-12` | If the service is not set up, the button is hidden. If it fails, times out (15 seconds) or its limit is reached, the card says so and offers **Try again**. Every other part of the page keeps working. | same |
| `FR-AIR-13` | Every route is admin only (`BR-07`). Flag, dismiss and each new summary write an audit row (`BR-06`) without the summary text. | all |

## API contract

As built: `api/accounts.md`.

| Request | Success | Errors |
|---|---|---|
| `GET /accounts/review?status=suggested` | As `F-19`, plus `concern` (`low`, `medium`, `high`) on each item, `counts.suggested`, and `ai: { enabled, decided, followed }` | `400` |
| `GET /accounts/:id/timeline` | As `F-19`, plus `concern`, `suggested` and the reusable `ai_summary` or `null` | `404` |
| `POST /accounts/:id/ai-summary` (no body) | `200 { ai_summary: { summary_id, summary, suggested_action, created_at } }` | `404` unknown patient · `409` nothing to review · `429` limit reached · `502` failed or invalid reply · `503` not set up |
| `PATCH /accounts/:id/flag { reason, expected_status?, summary_id? }` | As the other actions, `action = flagged` | `400` no reason · `409` not active, or account changed |
| `PATCH /accounts/:id/dismiss-suggestion { admin_notes?, expected_status?, summary_id? }` | As the other actions, `action = suggestion_dismissed` | `409` not suggested, or account changed |

- The existing suspend, warn, reinstate and keep-suspended routes also accept an optional `summary_id`. One
  that belongs to another patient, is already decided or is out of date is ignored; it never blocks the action.
- Flag and dismiss use the same patient lock and `expected_status` check as `F-19` (`FR-MED-17`).
- The AI call runs outside any database transaction.

## Data model

As built: `data-model/moderation.md`.

- **New table `AiReviewSummary`:** `summary_id`, `patient_id`, `requested_by_staff_id`, `facts` (JSON, exactly
  what was sent), `facts_key` (a hash of the account status, level and event IDs, for `FR-AIR-09`), `summary`,
  `suggested_action`, `model`, `created_at`, `admin_action?`, `decided_by_staff_id?`, `decided_at?`. Agreement is
  `admin_action = suggested_action`, so it is not stored separately. Deleted with the patient.
- **`ModerationActionType`** gains `suggestion_dismissed`, so a dismissal appears in the timeline.
- Flagging writes no `ModerationAction`: the timeline already shows "Flagged by staff" from the
  `SuspensionRecord`. The audit row holds which admin did it.

## Settings

`AI_BASE_URL`, `AI_API_KEY` and `AI_MODEL`, on the API only. All three are needed, otherwise the AI summary is
off. The concern level and Suggested tab work without them. No new package: the call uses `fetch`.

## Acceptance criteria

1. **Given** an active patient with 2 no-shows, **then** they are Medium and in Suggested; with 3, High.
2. **Given** 1 no-show and 2 late cancellations, **then** Medium; 1 and 4, High; 1 and 1, Low and not suggested.
3. **Given** a dismissed patient, **then** they leave Suggested, and return after one more no-show.
4. **Given** a warned patient with no incident since the warning, **then** they are not suggested.
5. **Given** a suggested patient, **when** an admin flags them, **then** they move to Flagged, the timeline shows
   "Flagged by staff", and they can still book.
6. **Given** a patient whose reschedule reason and admin notes hold identifiable text, **when** a summary is
   requested, **then** the captured request contains none of it, nor any other field excluded by `FR-AIR-06`.
7. **Given** a summary exists and nothing changed, **when** the panel is opened again, **then** it is shown with
   no AI call. After a new no-show, the button is offered again.
8. **Given** the AI suggests `suspend` for an active patient, or replies with invalid JSON, **then** the API
   returns `502` and saves nothing.
9. **Given** the AI service is down, **then** the card says so and the admin can still flag, dismiss or review.
10. **Given** the AI suggested `warn` and the admin suspends, **then** the summary records `suspend` and the
    agreement figure counts it as not followed.

## Test plan

No automated test calls the real AI service; a local stub stands in for it.

| Level | What |
|---|---|
| Unit | concern level at every threshold; the `FR-AIR-06` allow-list; reply validation per account state |
| Integration | Suggested tab membership, order, count, search and paging; dismiss and reappear; flag; patient `403` |
| Integration | summary saved, reused and refreshed; `429`, `502`, `503`, timeout; decision and agreement recorded; concurrent `409` |
| Migration | the new table and enum value on a copy of existing data |
| Cypress | tab, concern level, flag, dismiss, summary card, AI off, AI failing, agreement line, mobile 390px |
| Manual | read 10 summaries of made-up patients from the real service for wrong facts or tone, and record the results |

## Known limits

- Agreement shows how often admins followed the AI, not whether the AI was right. Admins see the suggestion
  before deciding, which may influence them.
- The AI does not know why visits were missed. The panel's timeline and the admin's judgement cover that.
- The thresholds are starting values. Review them with the clinic once there is real data.

## Open questions

`OQ-29` — approval to use an outside AI service with real patients. It does not block building or a demo with
made-up patients. It blocks turning the AI summary on in production.

## Implementation status

Built in two parts.

- **Part 1 (built and tested 2026-12-29):** `FR-AIR-01`…`FR-AIR-04`, and `FR-AIR-13` for flag and dismiss. The
  contract is in `api/accounts.md`. Its migration only adds the `suggestion_dismissed` enum value. Tests:
  `moderation-signals.test.ts`, `mediation.integration.test.ts` and `f20-suggested-ui.cy.ts`.
- **Part 2 (built and tested 2026-12-30):** `FR-AIR-05`…`FR-AIR-12`, and `FR-AIR-13` for summaries, with the
  `AiReviewSummary` table in its own migration. Tests: `ai-summary.integration.test.ts`,
  `ai-summary.migration.test.ts` and `f20-ai-summary-ui.cy.ts`.
- **Still to do:** the manual check in the test plan, with a real service and made-up patients.

## Commit scope

`feat(F-20): AI-assisted account review with suggestions and summaries`
