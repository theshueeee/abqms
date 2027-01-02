---
id: F-25
title: Simpler Account Review
spec_status: complete
delivery_status: tested
blocked_by: []
parent: docs/SPEC.md
related: [api/accounts.md, data-model/moderation.md, frontend/pages/staff-compliance.md, features/F-12-flagging-and-suspension.md, features/F-19-suspension-mediation-portal.md, features/F-20-ai-assisted-account-review.md]
rules: [BR-02, BR-06, BR-07]
depends_on: [F-19, F-20]
last_verified: 2027-01-03
---

# F-25 — Simpler Account Review

## Purpose

One path through account review: the rules **suggest** an account, and an admin can **suspend** it and later
**unsuspend** it. Where this page and `F-06`, `F-12`, `F-13`, `F-14`, `F-19` or `F-20` disagree, this page wins.

## Removed

- Flagging, both by an admin and automatically on a `BR-02` breach.
- Issue Warning and its patient notification, Keep Suspended, Clear flag and Dismiss.
- Mediation notes, including old notes in the timeline. They stay in the database.
- The All, Flagged and Warned tabs, and `GET /accounts/flagged`.

## Requirements

| ID | Requirement |
|---|---|
| `FR-REV-01` | The page has two tabs, **Suggested** (the default) and **Suspended**. The Suggested rule is `FR-AIR-01` and `FR-AIR-02`, unchanged. |
| `FR-REV-02` | **Suspend Account** works only on a suggested account, after a confirmation. The saved reason is the counts, for example "3 no-shows, 1 late cancellation in 90 days". |
| `FR-REV-03` | **Unsuspend Account** works only on a suspended account. The patient is suggested again only after a new incident. |
| `FR-REV-04` | A 6th reschedule in 30 days is still refused (`BR-02`), but the account does not change. |
| `FR-REV-05` | The AI summary may suggest `suspend` or `dismiss` ("No action needed") for a suggested account, and `reinstate` or `keep_suspended` for a suspended one. |
| `FR-REV-06` | The dashboard tile counts suggested accounts instead of flagged ones. |

## Existing data

No migration. Old flags, warnings and reviews stay in the timeline. An account still marked `flagged` counts as
active, and suspending it closes the old flag.

## Known limits

- A suggested account the admin decides to leave alone stays in Suggested until its incidents are over 90 days old.
- The AI agreement figure counts only accounts an admin acted on, so leaving an account alone after "No action
  needed" is not counted as agreement.
- Patients with many reschedules are limited by `BR-02` but are never suggested for that alone.

## Tests

`accounts`, `mediation`, `ai-summary`, `analytics`, `reschedule-cancel` and `moderation-signals` API tests;
`f19-mediation-ui`, `f19-mediation-e2e`, `f20-suggested-ui` and `f20-ai-summary-ui` in Cypress.
