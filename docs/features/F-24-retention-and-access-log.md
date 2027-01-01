---
id: F-24
title: Retention and Access Log
spec_status: complete
delivery_status: tested
blocked_by: []
parent: docs/SPEC.md
related: [features/F-23-my-data-and-deletion.md, features/F-15-audit-logging.md, api/auth.md, api/audit.md]
rules: [BR-06, BR-07]
depends_on: [F-15, F-23]
last_verified: 2027-01-01
---

# F-24 — Retention and Access Log

## Purpose

Keep personal data no longer than needed, and record who looked at it, as sections 9, 10 and 44 of the Personal Data
Protection Act 2010 (Act 709) and items 4 and 6 of the 2015 Standard require.

## Requirements

| ID | Requirement | API / job |
|---|---|---|
| `FR-RET-01` | Admins see patients who registered over 24 months ago and have had no visit and no sign-in in the last 24 months, the longest inactive first. They can delete each one (`FR-DATA-05`). **No patient is deleted automatically.** | `GET /patients/inactive`, `/staff/settings/privacy` |
| `FR-RET-02` | Every hour the API deletes ended sessions, used or expired reset tokens, and login attempts older than 24 hours. It clears IP addresses from audit rows older than 24 months; the rows stay. | `startCleanup` |
| `FR-RET-03` | A staff patient search, or opening the inactive list, writes `patient.search` with the ids shown and never the search text. Opening a patient's timeline writes `patient.view`. | `/patients/search`, `/patients/inactive`, `/accounts/:id/timeline` |

## Design

- The rule is in `apps/api/src/retention/inactive.ts` and the job in `cleanup.ts`. The job starts with the API, like
  the no-show sweep: a run never overlaps the last one, and a failed run is logged and tried again an hour later.
- A visit counts by its scheduled time, whatever its status. A sign-in is an `auth.login` audit row, so the audit log
  must not be purged.
- The list shows at most 50 patients, with the total. It gets shorter as they are deleted.

## Known limits

- Queue, schedule and review-list screens refresh every few seconds, so looking at them is not logged.
- The clinic must still decide how long the law requires dental records to be kept before it deletes anyone.

## Test plan

- `retention.integration.test.ts` (runs on its own): both sides of the 24-month limit, what the cleanup keeps and
  removes, the job's timer, and the access log.
- `f24-retention-ui.cy.ts`: the list, deleting from it, and its empty and error states.

## Open questions

None.
