---
id: F-22
title: Remove Unneeded Walk-in Fields
spec_status: complete
delivery_status: tested
blocked_by: []
parent: docs/SPEC.md
related: [api/walkin-queue.md, data-model/patient-staff.md, features/F-07-walkin-registration-ocr.md]
rules: []
depends_on: [F-07]
last_verified: 2027-01-01
---

# F-22 — Remove Unneeded Walk-in Fields

## Purpose

Keep only the personal data a dental visit needs, as section 6(3) of the Personal Data Protection Act 2010
requires. Some of the removed fields, such as religion, are sensitive personal data under section 4.

## Requirement

| ID | Requirement | API / page |
|---|---|---|
| `FR-WALKIN-21` | Race, religion, marital status, educational level, occupation status, occupation, OKU number, pensioner number, and the office address, postcode, city and state are not asked for, accepted or stored. A request that still sends them succeeds and they are ignored. | `POST /walkin/register`, `/staff/walk-ins` |

No other feature read these fields.

## Migration

`20270102000000_f22_remove_walkin_fields` **permanently deletes** the twelve columns and their values. Deploy the
API first and apply the migration after: an older API still reads the columns and would fail without them.

## Test plan

- `walkin-fields.migration.test.ts`: the columns go, and the rest of the patient and their next of kin stay.
- `walkin.integration.test.ts`: registration works, and removed fields in a request are not stored.
- `f07-walkin-ui.cy.ts`: the form no longer shows them.

## Open questions

None.
