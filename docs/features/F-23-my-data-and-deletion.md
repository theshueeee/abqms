---
id: F-23
title: My Data and Deletion
spec_status: complete
delivery_status: tested
blocked_by: []
parent: docs/SPEC.md
related: [api/auth.md, api/accounts.md, data-model/patient-staff.md, features/F-21-privacy-notice-and-consent.md, features/F-15-audit-logging.md]
rules: [BR-06, BR-07]
depends_on: [F-02, F-21]
last_verified: 2027-01-01
---

# F-23 — My Data and Deletion

## Purpose

Let patients see, correct, copy and delete their personal data, as sections 10, 12, 30, 34 and 38 of the Personal
Data Protection Act 2010 (Act 709) require.

## Requirements

| ID | Requirement | API / page |
|---|---|---|
| `FR-DATA-01` | A patient sees everything the clinic holds about them: profile, full ID number, next of kin, account status and its reason, and consent. They can print it or save it as a PDF. | `GET /patients/me`, `/patient/my-data` |
| `FR-DATA-02` | They can correct their name, phone, date of birth, home address and next of kin. Changing the email also needs their password and an address nobody else uses, and ends any password reset already sent. | `PATCH /patients/me` |
| `FR-DATA-03` | They can turn AI consent on or off. Turning it off deletes their AI summaries. | `PUT /patients/me/ai-consent` |
| `FR-DATA-04` | They can delete their account with their password. | `POST /patients/me/erase` |
| `FR-DATA-05` | An admin can find a patient and delete their data, for walk-in and suspended patients, who cannot sign in. | `POST /accounts/:id/erase`, `/staff/settings/privacy` |

The clinic handles the rest on request: correcting an ID number or registration details, and giving copies of staff
notes and AI summaries.

## Deletion

`apps/api/src/patients/erase.ts` does everything in one transaction:

1. Refuse with `409` while the patient is in today's queue.
2. Cancel their open visits, with the system reason "Patient data deleted".
3. Overwrite name, email, phone, date of birth and password, clear every other personal column, and set `erased_at`.
4. Delete next of kin, sessions, reset tokens, push subscriptions, login attempts, suspension records, moderation
   actions and AI summaries.
5. Clear ID numbers and override reasons on queue tickets, and the reasons on reschedules.
6. Clear the patient's IP addresses and registration number in the audit log. This is the one exception to
   `FR-AUDIT-08`; the rows stay.

Visits and tickets stay without an identity, so visit counts and analytics still work. A deleted patient is left out
of search, review lists, staff booking and walk-in matching, so the same person coming back is a new patient.
`account.erase` records the patient id only.

**When a personal column is added to `Patient`, clear it in `erase.ts`.** A test fails until that is done.

## Known limits

- Staff free text elsewhere, such as a time-off note that names a patient, is not searched.
- Database backups keep the old values until they expire.
- The AI agreement figure (`FR-AIR-11`) drops by the deleted patient's summaries.

## Test plan

- `my-data.integration.test.ts`: own data only, corrections, email rules, AI consent, and both deletion routes. It
  fills every table with a marked value and checks that none is left. It also runs a booking against a deletion.
- `f23-my-data-ui.cy.ts`: the two pages.

## Open questions

None.
