---
id: F-21
title: Privacy Notice and Consent
spec_status: complete
delivery_status: tested
blocked_by: []
parent: docs/SPEC.md
related: [api/auth.md, api/walkin-queue.md, api/accounts.md, data-model/patient-staff.md, features/F-20-ai-assisted-account-review.md]
rules: [BR-06, BR-07]
depends_on: [F-02, F-07, F-20]
last_verified: 2027-01-01
---

# F-21 — Privacy Notice and Consent

## Purpose

Tell patients how their data is used and record that they agreed, as the Personal Data Protection Act 2010
(Act 709) sections 6, 7, 38, 40 and 129 and the 2013 Regulations, regulation 3, require.

## Requirements

| ID | Requirement | API / page |
|---|---|---|
| `FR-PRIV-01` | A public notice in English says what is collected, why, its source, who receives it (including services outside Malaysia), which fields are required, how long it is kept, the patient's rights, a contact, and that AI only suggests while an admin decides. | `/privacy` |
| `FR-PRIV-02` | Signup needs consent to the notice in force, including for dental visit data. The API refuses it otherwise. | `POST /auth/signup` |
| `FR-PRIV-03` | Consent to AI summaries is a separate, optional tick and is never ticked in advance. | signup, walk-in, consent screen |
| `FR-PRIV-04` | A patient under 18 on the clinic calendar needs a parent or guardian's name. The API checks this from the date of birth. No guardian is stored for an adult. | same |
| `FR-PRIV-05` | At a walk-in, staff confirm the patient was shown the notice and agreed. The latest answer replaces an earlier one. | `POST /walkin/register` |
| `FR-PRIV-06` | A patient with no consent, consent to an older notice, or a missing guardian is asked once before the portal opens. | `GET /auth/me`, `POST /patients/me/consent` |
| `FR-PRIV-07` | Without AI consent nothing is sent to the AI and no summary is shown. Saved summaries are deleted when the consent is replaced without it. Every other review action still works. | `POST /accounts/:id/ai-summary`, `/timeline` |

## Design

- Four nullable columns on `Patient` (`data-model/patient-staff.md`). The current consent lives there; earlier
  answers are in the audit log (`auth.signup`, `walkin.register`, `privacy.consent`), without the guardian's name.
- The rules are in `apps/api/src/privacy/consent.ts`. The notice version is in that file and in
  `apps/web/src/lib/privacy.ts`. **Change both when the notice text changes**, and every patient is asked again.
- The AI check runs before sending and again under the moderation lock before saving, so a consent withdrawn
  during the AI call is respected.

## Known limits

- The prompt to existing patients is enforced in the portal, not on every API route.
- A guardian's identity is not verified.
- The contact details in the notice are demo placeholders. A clinic must replace them.
- The notice is in English only since 2027-01-02. PDPA s.7(3) also requires Malay, so a clinic must add a
  checked Malay version before real use.

## Test plan

- `privacy.integration.test.ts`: refusals, the under-18 rule, the stored columns, the audit rows and re-consent.
- `ai-summary.integration.test.ts`: the AI receives no request without consent, including when it is withdrawn
  mid-request.
- `f21-privacy-ui.cy.ts`: the notice, signup, consent screen and AI card. `f07-walkin-ui.cy.ts`: the walk-in form.

## Open questions

None for this feature. `OQ-29` still covers the AI service and real patients.
