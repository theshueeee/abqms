---
id: TRACEABILITY
title: Traceability Matrix
status: active
parent: docs/SPEC.md
related: [requirements/open-questions.md, requirements/non-functional.md]
last_verified: 2026-12-23
---

# Traceability Matrix

The audit trail for the spec→build loop. When a feature is finished and its tests pass, update its
**Status** here in the same commit.

**Status vocabulary:** `open` → `specified` → `built` → `tested` → `shipped`
(`built` = code exists; `tested` = its Test plan passes; `shipped` = merged to `develop`/`main`)
**Legend:** ⚠ = blocked by an open question or pending decision.

## 1. Feature status board

| ID | Feature | spec | delivery | blocked by | FRs | Commit |
|---|---|---|---|---|---|---|
| `F-01` | Scaffold & Tooling | complete | shipped | — | 6 | `chore(F-01)` |
| `F-02` | Patient Auth & Account Recovery | complete | shipped | — | 10 | `feat(F-02)` |
| `F-03` | Staff Provisioning & RBAC | complete | shipped | — | 8 | `feat(F-03)` |
| `F-04` | Appointment Types & PM Booking | complete | shipped | — | 21 | `feat(F-04)` |
| `F-05` | Check-in & Late Handling | complete | shipped | — | 7 | `feat(F-05)` |
| `F-06` | Reschedule & Cancellation | complete | shipped | — | 9 | `feat(F-06)` |
| `F-07` | Walk-in Registration (OCR + Manual) | complete | shipped | — | 19 | `feat(F-07)` |
| `F-08` | Live Queue View (patient-facing) | complete | shipped | — | 9 | `feat(F-08)` |
| `F-09` | Master View & Call-Next | complete | shipped | — | 9 | `feat(F-09)` |
| `F-10` | Emergency Override | complete | shipped | — | 7 | `feat(F-10)` |
| `F-11` | Time-Block Management | complete | shipped | — | 10 | `feat(F-11)` |
| `F-12` | Flagging & Suspension Review | complete | shipped | — | 11 | `feat(F-12)` |
| `F-13` | Analytics Dashboard | complete | shipped | — | 11 | `feat(F-13)` |
| `F-14` | Notifications | complete | shipped | — | 15 | `feat(F-14)` |
| `F-15` | Audit Logging | complete | shipped | — | 8 | `feat(F-15)` |
| `F-16` | Follow-up Booking | complete | shipped | — | 8 | `feat(F-16)` |
| `F-17` | Doctor & Room Management (Admin Settings) | complete | shipped | — | 12 | `feat(F-17)` |
| `F-18` | Staff Schedule Calendar | complete | shipped | — | 22 | `feat(F-18)` |
| `F-19` | Suspension Mediation Portal | complete | shipped | — | 18 | `feat(F-19)` |
| `F-20` | AI-Assisted Account Review | complete | tested | — | 13 | `feat(F-20)` |
| `F-21` | Privacy Notice and Consent | complete | tested | — | 7 | `feat(F-21)` |
| `F-22` | Remove Unneeded Walk-in Fields | complete | tested | — | 1 | `feat(F-22)` |
| `F-23` | My Data and Deletion | complete | tested | — | 5 | `feat(F-23)` |
| `F-24` | Retention and Access Log | complete | tested | — | 3 | `feat(F-24)` |
| `F-25` | Simpler Account Review (overrides `FR-RESCH-03`, `FR-MOD-01/02/05/07`, `FR-MED-09` to `FR-MED-15`, `FR-AIR-03/04`, `FR-NOTIF-15`) | complete | tested | — | 6 | `feat(F-25)` |

**Suggested build order** (respecting dependencies):
`F-01` → `F-02`, `F-03` → `F-11` → `F-04` → `F-05`, `F-06` → `F-12` → `F-07` → `F-08`, `F-09` →
`F-10` → `F-16` → `F-14`, `F-15` → `F-13`.
`F-17` is complete: the admin Settings page (stage B) was brought forward and built before `F-09`.
`F-18` and `F-16` shipped 2026-12-21, ahead of `F-10`: `F-16` was built on top of `F-18` and reuses its
booking panel. Their confirmation notifications (`FR-SBOOK-07`, `FR-FUP-06`) arrived with `F-14` (2026-12-25).

## 2. Business-rule coverage

| ID | Rule | Implemented by | Status |
|---|---|---|---|
| `BR-01` | 15 patients/doctor/day | removed | removed by `OQ-15` |
| `BR-02` | <5 reschedules / rolling 30 days | `F-06`, `F-12` | implemented — counted from `RescheduleLog` (`OQ-03` decided 2026-11-22) |
| `BR-03` | Check-in window (30 minutes before to 15 after) | `F-05` | implemented — window semantics fixed in `features/F-05-checkin-and-late-handling.md` |
| `BR-04` | AM = walk-in, PM = booked | `F-04`, `F-07` | PM `[12:00,17:00)` scheduled-time window (`OQ-06`); request not clock-gated |
| `BR-05` | Override needs reason + audit | `F-10`, `F-13`, `F-15` | implemented — reason required, audited as `POST /queue/emergency-override` (`F-10`) |
| `BR-06` | Audit is silent and non-blocking | `F-15` | implemented — `recordAudit` on every mutating route and auth event; sink-failure resilience tested (`audit.integration.test.ts`); admin reader `/staff/audit` |
| `BR-07` | Server-side RBAC on every route | `F-03` | implemented — `requireAuth` guard on every route + 401/403 sweep tested |
| `BR-08` | Doctors are not system users | `F-03`, `F-16`, `F-17`, `F-18` | `OQ-02` decided 2026-12-15: separate `Doctor` table, built in `F-17` |

## 3. Non-functional coverage

| ID | Requirement | Verified by | Status |
|---|---|---|---|
| `NFR-RT-01` | Live queue / Master View feel live | `F-08`, `F-09` | F-08: 5-second polling, 10-second budget (`NFR-RT-02`), endpoint and patient page built. F-09: same polling, `/staff/queue` built and tested |
| `NFR-AUTO-01` | Notifications fire automatically | `F-14` | tested (subscribed patients, `OQ-28`) |
| `NFR-AUD-01` | Audit logging silent, non-blocking | `F-15` (resilience test) | tested — booking returns `201` with the audit sink failing (`audit.integration.test.ts`) |
| `NFR-RBAC-01` | RBAC enforced server-side everywhere | `F-03` (guard sweep) | verified — `requireAuth` guard + 401/403 sweep tested |
| `NFR-UX-01` | Call-next is a single click | `F-09` | tested — `f09-master-view-ui.cy.ts` (one request per press) |
| `NFR-UX-02` | Browser-based, mobile-friendly, no install | all UI features | specified (iPhone notifications need Add to Home Screen, `OQ-28`) |
| `NFR-PERF-01…03`, `NFR-SEC-01…05`, `NFR-TEST-01`, `NFR-UX-03`, `NFR-OPS-01` | Not yet written | — | ⚠ undefined (`OQ-22`) |

## 4. Authentication checkpoint (2026-11-17)

- Validation passed: Prisma Client generation, API typecheck, API security and database-backed
  integration tests, Cypress API E2E tests, and the workspace build.
- F-02 and F-03 are now `tested`. F-02 is not `shipped` because the patient records route remains
  unspecified under `OQ-19`.
- 2026-12-21: the records route is built and `FR-AUTH-08` is tested.
- 2026-12-21: F-01–F-04, F-06, F-07, F-09, F-11, F-12 and F-17 are `shipped` (all merged to `main`).
  F-05 and F-08 stay `built` until their remaining tests pass.
- 2026-12-24: F-05, F-08 and F-13 are `shipped`. `FR-CHKIN-05` (check-in listed in Master View),
  `FR-QUEUE-01/02/03/06` (already covered by `queue-live.integration.test.ts`) and `FR-SCHED-09` (the
  30-second poll) are `tested`, and the unmocked `f15-audit-e2e.cy.ts` was added.
- `npm audit --omit=dev --audit-level=high` reports existing high/critical advisories in Next.js,
  PostCSS, Zod, and Prisma tooling. Automatic remediation requires breaking dependency upgrades,
  so those upgrades are deferred to a separate dependency-maintenance change.

## 5. Open-question and decision coverage

| ID | Affects | Status |
|---|---|---|
| `OQ-01` | `F-02` | decided |
| `OQ-02` | `F-03`, `F-04`, `F-07`, `F-09`, `F-11`, `F-16`, `F-17` | decided 2026-12-15 (built in `F-17`) |
| `OQ-03` | `F-06`, `F-12`, `F-13` | decided |
| `OQ-04` | `F-07` | decided |
| `OQ-05` | `F-09`, `F-17` | decided 2026-12-21: no capacity rule |
| `OQ-06` | `F-04`, `F-05`, `F-07` | decided |
| `OQ-07` | `F-11`, `F-15` | decided |
| `OQ-08` | `F-15`, `F-12`, `F-14` | decided 2026-12-21 |
| `OQ-09` | `F-06` | decided |
| `OQ-10` | `F-12`, `F-13`, `F-19`, `F-20` | decided; extended 2026-12-21 (`warned`) |
| `OQ-11` | `F-04`, `F-05`, `F-09` | decided |
| `OQ-12` | `F-02`, `F-14` | decided (F-02 2026-10-29; F-14 2026-12-25: no delivery table) |
| `OQ-13` | `F-08`, `F-09`, `F-10` | decided (F-10 override ordering 2026-12-21) |
| `OQ-14` | `F-05`, `F-07`, `F-13`, `F-14` | decided |
| `OQ-15` | `F-04`, `F-07`, `F-13`, `F-16` | decided (chain depth: 2026-12-21, `F-16`) |
| `OQ-16` | `F-07`, `F-08` | decided |
| `OQ-17` | `F-08`, `F-13` | decided (F-08 2026-12-13; F-13 2026-12-22) |
| `OQ-18` | `F-08`, `F-09` | decided (F-09: 2026-12-21) |
| `OQ-19` | `F-02`, `F-04`, `F-06`, `F-10`, all | decided for F-02, F-04, F-06, F-10, F-12; API conventions open |
| `OQ-20` | `F-07`, `F-14` | decided |
| `OQ-21` | `F-05`, `F-12`, `F-13`, `F-15` | decided; closed by `OQ-26` (2026-12-17) |
| `OQ-26` | `F-03`, `F-11`, `F-12`, `F-13`, `F-15`, `F-17` | decided 2026-12-17: two roles, Patient and Admin; tested |
| `OQ-22` | every feature | decided for F-02, audit retention (F-15, 2026-12-21) and the analytics query bound (F-13, 2026-12-22); open for remaining NFRs |
| `OQ-23` | `F-07`, `F-02` | decided |
| `OQ-24` | `F-05`, `F-09`, `F-13` | decided 2026-12-23: sweep to `no_show` when the window ends (`FR-CHKIN-07`) |
| `OQ-25` | `F-05`, `F-06` | decided 2026-11-22; reversed 2026-12-23 (a missed visit stays a no-show) |
| `OQ-27` | `F-03`, `F-08`, `F-09` | decided 2026-12-21: patient only |
| `OQ-28` | `F-14`, `F-02`, `F-03` | decided 2026-12-25: banner, iPhone home-screen exception, reset by email |
| `OQ-29` | `F-20` | open: needed before the AI summary is used with real patients |
| `D-01`…`D-06` | `F-01` (+ `F-07`, `F-14`) | decided (`D-06` 2026-12-23: Web Push; reset email 2026-12-25) |

## 6. Functional-requirement index

Statements live in the owning feature file; this index only tracks where each requirement lands and
whether it is done. `Status` follows the same vocabulary.

### `F-01` Scaffold & Tooling — `features/F-01-scaffold-and-tooling.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-SCAF-01` | repo layout (`D-02`) | build | tested |
| `FR-SCAF-02` | `.env` + example; no secrets | config test | tested |
| `FR-SCAF-03` | test runner | suite runs | tested |
| `FR-SCAF-04` | Prisma migration baseline | migration on empty DB | tested |
| `FR-SCAF-05` | `GET /api/health` | smoke | tested |
| `FR-SCAF-06` | README / setup docs | manual | tested |

### `F-02` Patient Auth — `features/F-02-patient-auth.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-AUTH-01` | `POST /auth/signup` | integration signup→login | tested |
| `FR-AUTH-02` | `POST /auth/login` | integration | tested |
| `FR-AUTH-03` | `POST /auth/login` | role resolved server-side | tested |
| `FR-AUTH-04` | `password_hash` | hashing round-trip unit | tested |
| `FR-AUTH-05` | `POST /auth/forgot-password` | token lifecycle unit | tested |
| `FR-AUTH-06` | `POST /auth/reset-password` | reuse/expiry negatives | tested |
| `FR-AUTH-07` | `POST /auth/login` | rate-limit integration | tested |
| `FR-AUTH-08` | `GET /patients/me/records`, `/patient/records` | `patient-records.integration.test.ts`, `f02-records-ui.cy.ts` | tested |
| `FR-AUTH-09` | all patient routes | suspended-login negative | tested |
| `FR-AUTH-10` | `POST /auth/reset-password` | sessions ended for patient and admin (`auth.integration.test.ts`) | tested |

### `F-03` Staff Provisioning & RBAC — `features/F-03-staff-provisioning-rbac.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-STAFF-01` | `POST /auth/staff/create` | patient-refused integration | tested |
| `FR-STAFF-02` | `Staff.provisioned_by` | integration | tested |
| `FR-STAFF-03` | role validation | invalid-role negative | tested |
| `FR-STAFF-04` | duplicate email | negative | tested |
| `FR-STAFF-05` | `POST /auth/login` | inactive-staff negative | tested |
| `FR-STAFF-06` | all routes | 401/403 guard sweep | tested |
| `FR-STAFF-07` | central guard | route inventory sweep | tested |
| `FR-STAFF-08` | audit hook | integration | tested |
| `FR-STAFF-09` | `GET /auth/staff` | `admin-accounts.integration.test.ts`, `f03-admins-ui.cy.ts` | tested |
| `FR-STAFF-10` | `PATCH /auth/staff/:id` | integration, `f03-admins-e2e.cy.ts` | tested |
| `FR-STAFF-11` | same | self, last-admin and concurrent negatives | tested |
| `FR-STAFF-12` | same | revoked-session integration | tested |
| `FR-STAFF-13` | `POST /auth/staff/create`, `POST /auth/signup` | patient-email and admin-email negatives | tested |

### `F-04` Appointment Types & PM Booking — `features/F-04-appointment-types-and-booking.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-BOOK-01` | `POST /appointments` | integration | tested |
| `FR-BOOK-02` | `POST /appointments` | double-book negative | tested |
| `FR-BOOK-03` | `POST /appointments` | removed cap | decided |
| `FR-BOOK-04` | `POST /appointments` | PM window/future-slot validation | tested |
| `FR-BOOK-05` | `POST /appointments` | time-block exclusion | tested |
| `FR-BOOK-06` | → `F-14` | one confirmation per booking (`notifications.integration.test.ts`) | tested |
| `FR-BOOK-07` | `GET /appointments` | ownership integration + dashboard upcoming and patient-role-guard Cypress | tested |
| `FR-BOOK-08` | `POST /appointments` | suspended negative | tested |
| `FR-BOOK-09` | `GET /appointments/availability` | slot generation + defaults integration + F-04 Cypress | tested |
| `FR-BOOK-10` | `GET /appointments/availability`, `POST /appointments` | `scheduled_datetime`-only integration + service choice Cypress | tested |
| `FR-BOOK-11` | `GET /appointments/availability` | elapsed-slot mock-clock integration | tested |
| `FR-BOOK-13` | `GET /appointments/availability?appointment_id=` | own service, deactivated service and ownership integration + F-06 Cypress | tested |
| `FR-SVC-01` | `GET /appointment-types/all` | integration + Cypress | tested |
| `FR-SVC-02` | `POST /appointment-types` | integration + Cypress (mocked and unmocked) | tested |
| `FR-SVC-03` | `PATCH /appointment-types/:id` | integration + Cypress | tested |
| `FR-SVC-04` | `PATCH /appointment-types/:id` | integration + unmocked Cypress walk-in form | tested |
| `FR-SVC-05` | `POST`, `PATCH` | validation, case and parallel-create integration | tested |
| `FR-SVC-06` | `POST`, `PATCH` | validation integration | tested |
| `FR-SVC-07` | `PATCH` | appointment and ticket integration | tested |
| `FR-SVC-08` | `PATCH` | parallel deactivation integration | tested |
| `FR-SVC-09` | service routes | 401/403 integration | tested |
| `FR-SVC-10` | audit hook | audit-failure resilience | tested |

Appointment responses never contain the patient's `password_hash` (list, book, check-in, reschedule
and cancel refusals): `appointments.integration.test.ts`, `reschedule-cancel.integration.test.ts`.

### `F-05` Check-in & Late Handling — `features/F-05-checkin-and-late-handling.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-CHKIN-01` | `POST /appointments/:id/checkin`, dashboard `Check in` | window boundary unit, `f05-checkin-ui.cy.ts`, `f05-checkin-e2e.cy.ts` | tested |
| `FR-CHKIN-02` | same | late → `no_show` integration, `f05-checkin-ui.cy.ts` | tested |
| `FR-CHKIN-03` | `PATCH …/cancel` refuses `no_show`; dashboard missed prompt | `reschedule-cancel.integration.test.ts`, `no-show-sweep.integration.test.ts`, `f05-checkin-ui.cy.ts` | tested |
| `FR-CHKIN-04` | same | terminal-state negative | tested |
| `FR-CHKIN-05` | → `F-09` | `queue-master.integration.test.ts` (a patient check-in is listed in Master View, at the back of the queue) | tested |
| `FR-CHKIN-06` | same | non-owner negative | tested |
| `FR-CHKIN-07` | no-show sweep (`apps/api/src/appointments/no-show-sweep.ts`) | `no-show-sweep.integration.test.ts` | tested |

### `F-06` Reschedule & Cancellation — `features/F-06-reschedule-and-cancel.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-RESCH-01` | `PATCH /appointments/:id/reschedule` | rolling-window unit + breach integration | tested |
| `FR-RESCH-02` | `RescheduleLog` | integration | tested |
| `FR-RESCH-03` | → `F-12` | breach → flag integration | tested |
| `FR-RESCH-04` | `PATCH …/cancel` | missing-reason negative | tested |
| `FR-RESCH-05` | `cancelled_by_*` | actor-exclusivity unit | tested |
| `FR-RESCH-06` | `PATCH …/reschedule` | new-slot validity | tested |
| `FR-RESCH-07` | `PATCH …/cancel` | double-cancel and checked-in negatives | tested |
| `FR-RESCH-08` | both | ownership negative | tested |
| `FR-RESCH-09` | `GET /appointments/policy-limits` | allowance read-model integration | tested |

### `F-07` Walk-in Registration — `features/F-07-walkin-registration-ocr.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-WALKIN-01` | `POST /walkin/ocr` | `walkin-ocr.test.ts`, `walkin.integration.test.ts`, `f07-walkin-e2e.cy.ts` | tested |
| `FR-WALKIN-02` | `POST /walkin/register` | `walkin.integration.test.ts` (manual guest path) | tested |
| `FR-WALKIN-03` | `last_known_id_*` | `walkin.integration.test.ts` (with and without dashes) | tested |
| `FR-WALKIN-04` | appointment + ticket | `walkin.integration.test.ts` (failed ticket insert) | tested |
| `FR-WALKIN-05` | `queue_number` | `walkin.integration.test.ts` (parallel, per doctor, per day) | tested |
| `FR-WALKIN-06` | guest registration | `walkin.integration.test.ts` (guest without an account) | tested |
| `FR-WALKIN-07` | `checkin_method` | `walkin.integration.test.ts` (OCR and manual) | tested |
| `FR-WALKIN-08` | mode gate | `walkin.integration.test.ts` (PM boundary refused) | tested |
| `FR-WALKIN-09` | cap interaction | no cap applies (`OQ-15`) | decided |
| `FR-WALKIN-10` | → `F-09` | `f09-master-view-e2e.cy.ts` (walk-ins listed and called) | tested |
| `FR-WALKIN-11` | expanded patient/next-of-kin profile | `walkin.integration.test.ts` | tested |
| `FR-WALKIN-12` | Auto RN/manual Registration No | `walkin.integration.test.ts` | tested |
| `FR-WALKIN-13` | parent-ID flag and matching | `walkin.integration.test.ts` | tested |
| `FR-WALKIN-14` | `/staff/walk-ins` expanded form and responsive behavior | `f07-walkin-ui.cy.ts` | tested |
| `FR-WALKIN-15` | `POST /walkin/register` requires active `doctor_id` + `room_id` (`F-17`) | `clinic-resources.integration.test.ts` | tested |
| `FR-WALKIN-16` | `/staff/walk-ins` doctor and room selectors (`F-17`) | `f07-walkin-ui.cy.ts` | tested |
| `FR-WALKIN-17` | `POST /walkin/register` account linking | `walkin.integration.test.ts` | tested |
| `FR-WALKIN-18` | admin-only walk-in routes | `walkin.integration.test.ts`, `f07-walkin-e2e.cy.ts` | tested |
| `FR-WALKIN-19` | refused while the doctor is away (`F-11`) | `walkin.integration.test.ts`, `f11-time-off-ui.cy.ts`, `f11-time-off-e2e.cy.ts` | tested |
| `FR-WALKIN-20` | refused for an admin's e-mail | `walkin.integration.test.ts` | tested |
| `FR-WALKIN-22` | OCR of phone photos, at any angle | `walkin-ocr.test.ts` | tested |
| `FR-WALKIN-23` | name, birth date, gender, nationality and address from a scan | `walkin-ocr.test.ts`, `walkin.integration.test.ts`, `f07-walkin-ui.cy.ts` | tested |
| `FR-WALKIN-24` | camera photo of a card, with a blur warning | `f07-walkin-ui.cy.ts` | tested |
| `FR-WALKIN-25` | year of study, 1 to 6 | `walkin.integration.test.ts`, `f07-walkin-ui.cy.ts` | tested |
| `FR-WALKIN-26` | clear message for rejected details | `f07-walkin-ui.cy.ts` | tested |

### `F-08` Live Queue View — `features/F-08-queue-live-view.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-QUEUE-01` | `GET /queue/live/:doctor_id` | `queue-live.integration.test.ts` (401/403/404/400 + own ticket) | tested |
| `FR-QUEUE-02` | distance-to-turn | `queue-live.integration.test.ts` (ties, override bump, 0 ahead) | tested |
| `FR-QUEUE-03` | ETA (sum of durations ahead, `OQ-17`) | `queue-live.integration.test.ts` (0 / N ahead) | tested |
| `FR-QUEUE-04` | 5-second client polling (`OQ-18`) | `f08-live-queue-ui.cy.ts`, `f08-live-queue-e2e.cy.ts` | tested |
| `FR-QUEUE-05` | response scoping | `queue-live.integration.test.ts` (PII-inspection) | tested |
| `FR-QUEUE-06` | doctor + day scoping | `queue-live.integration.test.ts` (other doctor / other day) | tested |
| `FR-QUEUE-07` | override reflection | `queue-live.integration.test.ts`, `f08-live-queue-e2e.cy.ts` (real override) | tested |
| `FR-QUEUE-08` | room on the ticket | `queue-live.integration.test.ts`, `f08-live-queue-ui.cy.ts`, `f08-live-queue-e2e.cy.ts` | tested |
| `FR-QUEUE-09` | `now_serving`, `up_next` | `queue-live.integration.test.ts`, `f08-live-queue-ui.cy.ts` | tested |

### `F-09` Master View & Call-Next — `features/F-09-master-view-call-next.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-MASTER-01` | `GET /queue/master-view`, `/staff/queue` | `queue-master.integration.test.ts`, `f09-master-view-ui.cy.ts` | tested |
| `FR-MASTER-02` | `POST /queue/call-next` | `queue-master.integration.test.ts`, `f09-master-view-e2e.cy.ts` | tested |
| `FR-MASTER-03` | status sync (`OQ-11`) | `queue-master.integration.test.ts` (ticket and appointment statuses) | tested |
| `FR-MASTER-04` | 5-second polling (`OQ-18`) | `queue-master.integration.test.ts` (live queue follows), `f09-master-view-ui.cy.ts` (refresh) | tested |
| `FR-MASTER-05` | removed (`OQ-05`: no capacity rule) | — | removed |
| `FR-MASTER-06` | doctor-day lock + `expected_current_ticket_id` | `queue-master.integration.test.ts` (stale press, three parallel presses) | tested |
| `FR-MASTER-07` | empty queue | `queue-master.integration.test.ts` (no-op) | tested |
| `FR-MASTER-08` | both routes, admin only | `queue-master.integration.test.ts`, `access-control.integration.test.ts` | tested |
| `FR-MASTER-09` | audit `POST /queue/call-next` | `queue-master.integration.test.ts` | tested |
| `FR-MASTER-10` | names per ticket (`F-17`) | `queue-master.integration.test.ts` (deleted doctor and room) | tested |

### `F-10` Emergency Override — `features/F-10-emergency-override.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-OVR-01` | `POST /queue/emergency-override` | `queue-override.integration.test.ts` (blank reason), `f10-override-ui.cy.ts` | tested |
| `FR-OVR-02` | reorder behind earlier emergencies | `queue-override.integration.test.ts`, `f10-override-e2e.cy.ts` | tested |
| `FR-OVR-03` | `GET /queue/emergency-override/preview` | side-effect-free + stale `409` integration, `f10-override-ui.cy.ts` | tested |
| `FR-OVR-04` | override fields | `queue-override.integration.test.ts` | tested |
| `FR-OVR-05` | audit row; `F-15`, `F-13` read it | `queue-override.integration.test.ts` (audit), `analytics.integration.test.ts` (overrides) | tested |
| `FR-OVR-06` | doctor/day scope | `queue-override.integration.test.ts` (other day `404`) | tested |
| `FR-OVR-07` | role guard | `queue-override.integration.test.ts`, `access-control.integration.test.ts` | tested |

### `F-11` Time-Block Management — `features/F-11-timeblock-management.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-TB-01` | `POST /timeblocks` | integration | tested |
| `FR-TB-02` | overlap validation | boundary unit | tested |
| `FR-TB-03` | → `F-04` | availability integration | tested |
| `FR-TB-04` | free-text reason | unit | tested |
| `FR-TB-05` | `GET /timeblocks` | filter integration | tested |
| `FR-TB-06` | `DELETE /timeblocks/:id` | release integration + audit | tested |
| `FR-TB-07` | role guard | patient-refused negative | tested |
| `FR-TB-08` | `POST /walkin/register` refusal | `walkin.integration.test.ts`, `f11-time-off-e2e.cy.ts` | tested |
| `FR-TB-09` | `GET /timeblocks` patient fields | `timeblocks.integration.test.ts` | tested |
| `FR-TB-10` | `/staff/settings/time-off` | `f11-time-off-ui.cy.ts`, `f11-time-off-e2e.cy.ts` | tested |

### `F-12` Flagging & Suspension — `features/F-12-flagging-and-suspension.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-MOD-01` | → `F-06` | `BR-02` breach integration | tested |
| `FR-MOD-02` | `GET /accounts/flagged` | queue listing integration | tested |
| `FR-MOD-03` | `PATCH /accounts/:id/suspend` | integration | tested |
| `FR-MOD-04` | `PATCH /accounts/:id/reinstate` | integration | tested |
| `FR-MOD-05` | `admin_notes` | integration | tested |
| `FR-MOD-06` | all patient write routes | suspended-blocked sweep | tested |
| `FR-MOD-07` | suspend | manual-flag integration | tested |
| `FR-MOD-08` | audit hook | integration | tested |
| `FR-MOD-09` | → `F-13` (`FR-AN-07`) | `analytics.integration.test.ts` (overrides) | tested |
| `FR-MOD-10` | `GET /accounts/suspended` | suspended listing integration | tested |
| `FR-MOD-11` | `GET /auth/me` | role-gating integration | tested |

### `F-13` Analytics Dashboard — `features/F-13-analytics.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-AN-01` | `GET /analytics/dashboard` daily volume | `analytics.integration.test.ts` | tested |
| `FR-AN-02` | no-show rate vs 5% target | `analytics.integration.test.ts`, `analytics-metrics.test.ts` | tested |
| `FR-AN-03` | peak hours (weekday × 08–16) | `analytics-metrics.test.ts`, `analytics.integration.test.ts` (07:59/08:00/16:59/17:00) | tested |
| `FR-AN-04` | `date` anchor, week and window | `analytics.integration.test.ts` (boundaries, default date, `400`) | tested |
| `FR-AN-05` | aggregate-only payload | `analytics.integration.test.ts` (PII scan) | tested |
| `FR-AN-06` | visits by doctor | `analytics.integration.test.ts` | tested |
| `FR-AN-07` | override counts per staff | `analytics.integration.test.ts` | tested |
| `FR-AN-08` | role guard | `analytics.integration.test.ts`, access-control sweep | tested |
| `FR-AN-09` | walk-in baseline, avg wait, flagged count | `analytics.integration.test.ts`, `analytics-metrics.test.ts` | tested |
| `FR-AN-10` | weekly cancellations and reschedules | `analytics.integration.test.ts` | tested |
| `FR-AN-11` | `/staff/reports` page and print | `f13-analytics-ui.cy.ts` (13), `f13-analytics-e2e.cy.ts` | tested |

### `F-14` Notifications — `features/F-14-notifications.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-NOTIF-01` | `POST /appointments`, follow-up | one send per device (`notifications.integration.test.ts`) | tested |
| `FR-NOTIF-02` | reminder job | 08:00 boundary, next day only, catch-up (`reminder-job.integration.test.ts`) | tested |
| `FR-NOTIF-03` | — | no route sends a message (`access-control.integration.test.ts`) | tested |
| `FR-NOTIF-04` | `reminder_sent_at` | repeat and concurrent runs (`reminder-job.integration.test.ts`) | tested |
| `FR-NOTIF-05` | server log | failing adapter is logged (`notifications.integration.test.ts`) | tested |
| `FR-NOTIF-06` | after-commit `dispatch` | throwing push adapter, booking `201` (`notifications.integration.test.ts`) | tested |
| `FR-NOTIF-07` | stale reminders | statuses and reschedule (`reminder-job.integration.test.ts`) | tested |
| `FR-NOTIF-08` | templates | payload assertion (`notifications.integration.test.ts`, `reminder-job.integration.test.ts`) | tested |
| `FR-NOTIF-09` | `POST`/`DELETE /notifications/subscriptions` | save, update, own-only remove (`notifications.integration.test.ts`) | tested |
| `FR-NOTIF-10` | push adapter | `410` removal (`notifications.integration.test.ts`) | tested |
| `FR-NOTIF-11` | `NotificationService` | fan-out to every subscription (`notifications.integration.test.ts`) | tested |
| `FR-NOTIF-12` | dashboard banner and bell | `f14-notifications-ui.cy.ts` | tested |
| `FR-NOTIF-13` | iPhone guide, manifest | `f14-notifications-ui.cy.ts` | tested |
| `FR-NOTIF-14` | reset email | working link, unknown email, SMTP failure (`notifications.integration.test.ts`) | tested |
| `FR-NOTIF-15` | warning notification | one send, no notes (`notifications.integration.test.ts`) | tested |

### `F-15` Audit Logging — `features/F-15-audit-logging.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-AUDIT-01` | `recordAudit` on all mutating routes and auth events | per-route audit assertions in each feature's integration test; `audit.integration.test.ts` (auth, one row each) | tested |
| `FR-AUDIT-02` | silent write | `audit.integration.test.ts` (booking with failing sink), `admin-accounts.integration.test.ts` | tested |
| `FR-AUDIT-03` | `event` namespace (`AUDIT_EVENTS`) | `audit.integration.test.ts`, `reschedule-cancel.integration.test.ts` (`account.system_flag`), `audit.migration.test.ts` | tested |
| `FR-AUDIT-04` | `actor_type` | `audit.integration.test.ts` (patient login vs staff login, system) | tested |
| `FR-AUDIT-05` | `details` redaction | `audit.integration.test.ts` (redactor unit, no password/token after signup and reset) | tested |
| `FR-AUDIT-06` | `GET /audit-logs` admin only | `audit.integration.test.ts` (`401`, `403`), `access-control.integration.test.ts`, `f15-audit-ui.cy.ts`, `f15-audit-e2e.cy.ts` | tested |
| `FR-AUDIT-07` | filters, pagination | `audit.integration.test.ts`, `f15-audit-ui.cy.ts`, `f15-audit-e2e.cy.ts` (real role and module filters) | tested |
| `FR-AUDIT-08` | no write/update/delete route | `audit.integration.test.ts` (`POST`/`PATCH`/`DELETE` are `404`) | tested |

### `F-16` Follow-up Booking — `features/F-16-followup-booking.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-FUP-01` | `POST /appointments/:id/follow-up` admin only | `followup.integration.test.ts` (patient `403`), `access-control.integration.test.ts` | tested |
| `FR-FUP-02` | parent linkage, patient, channel, status | `followup.integration.test.ts` | tested |
| `FR-FUP-03` | completed-parent rule, unknown/malformed id | `followup.integration.test.ts` | tested |
| `FR-FUP-04` | `F-04` slot rules; no cap (`OQ-15`) | `followup.integration.test.ts` (taken, blocked, past, grid, PM, suspended, removed doctor) | tested |
| `FR-FUP-05` | links in schedule, Master View, patient records | `followup.integration.test.ts`; `f16-followup-ui.cy.ts` | tested |
| `FR-FUP-06` | → `F-14` | same helper as `POST /appointments` (`sendBookingConfirmation`) | tested |
| `FR-FUP-07` | unlimited depth, several per visit | `followup.integration.test.ts` (depth 2, two from one visit) | tested |
| `FR-FUP-08` | audit details | `followup.integration.test.ts` | tested |
| `FR-FUP-UI-01`…`05` | Schedule, Queue, Records | `f16-followup-ui.cy.ts`; `f16-followup-e2e.cy.ts` | tested |

### `F-17` Doctor & Room Management — `features/F-17-doctor-room-management.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-CLIN-01` | `POST /doctors` | admin create integration | tested |
| `FR-CLIN-02` | `PATCH /doctors/:id` | rename integration | tested |
| `FR-CLIN-03` | `DELETE /doctors/:id` | soft-delete + history integration | tested |
| `FR-CLIN-04` | `POST /rooms` | admin create integration | tested |
| `FR-CLIN-05` | `PATCH /rooms/:id` | rename integration | tested |
| `FR-CLIN-06` | `DELETE /rooms/:id` | soft-delete + history integration | tested |
| `FR-CLIN-07` | name validation and uniqueness | duplicate / trimming negatives | tested |
| `FR-CLIN-08` | blocked deletion (`409` with counts) | active-ticket / upcoming-appointment integration | tested |
| `FR-CLIN-09` | `GET /doctors`, `GET /rooms`; admin-only writes | role-guard sweep | tested |
| `FR-CLIN-10` | delete vs walk-in registration | concurrency test | tested |
| `FR-CLIN-11` | audit hook | audit-failure resilience | tested |
| `FR-CLIN-12` | `/staff/settings` (stage B) | `f17-settings-ui.cy.ts`, `f17-settings-e2e.cy.ts` | tested |

### `F-18` Staff Schedule Calendar — `features/F-18-staff-schedule-calendar.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-SCHED-01` | `/staff/schedule`, `GET /appointments/schedule` role guard | `schedule.integration.test.ts` (patient `403`), `access-control.integration.test.ts`; `f18-schedule-ui.cy.ts` redirect | tested |
| `FR-SCHED-02` | date navigation, `?date=` | `f18-schedule-ui.cy.ts` | tested |
| `FR-SCHED-03` | doctor rows, PM columns | `schedule.integration.test.ts` (sorting, deleted doctors); `f18-schedule-ui.cy.ts` | tested |
| `FR-SCHED-04` | appointment cards | `schedule.integration.test.ts` (cancelled out, end time); `f18-schedule-ui.cy.ts` placement | tested |
| `FR-SCHED-05` | block bars | `schedule.integration.test.ts` (PM overlap); `f18-schedule-ui.cy.ts` | tested |
| `FR-SCHED-06` | derived Away/Available | `schedule.integration.test.ts` (mock clock boundaries); `f18-schedule-ui.cy.ts` | tested |
| `FR-SCHED-07` | Morning Queue View link | `f18-schedule-ui.cy.ts` | tested |
| `FR-SCHED-08` | past/elapsed read-only | `f18-schedule-ui.cy.ts` | tested |
| `FR-SCHED-09` | refresh and 30-second polling | `f18-schedule-ui.cy.ts` (refresh after actions, reload on focus, 30-second poll that stops while the tab is hidden) | tested |
| `FR-SBOOK-01` | booking panel entry points | `f18-schedule-ui.cy.ts` | tested |
| `FR-SBOOK-02` | `GET /patients/search` | `schedule.integration.test.ts` (fields, length, limit, masked ID) | tested |
| `FR-SBOOK-03` | suspended not selectable | `schedule.integration.test.ts`; `f18-schedule-ui.cy.ts` | tested |
| `FR-SBOOK-04` | service/doctor/slot selection | `f18-schedule-ui.cy.ts` | tested |
| `FR-SBOOK-05` | service clash disables confirm | `f18-schedule-ui.cy.ts` | tested |
| `FR-SBOOK-06` | staff `POST /appointments` with `patient_id` | `schedule.integration.test.ts` (success, missing `patient_id`, suspended) | tested |
| `FR-SBOOK-07` | confirmation notification | staff booking confirms to the patient (`notifications.integration.test.ts`) | tested |
| `FR-SBOOK-08` | audit `on_behalf` | `schedule.integration.test.ts` | tested |
| `FR-SBOOK-09` | `409` keeps the form | `f18-schedule-ui.cy.ts` | tested |
| `FR-SBLK-01` | Block Time / cell → `F-11` dialog | `f18-schedule-ui.cy.ts`; `f18-schedule-e2e.cy.ts` | tested |
| `FR-SBLK-02` | `F-11` conflict rules | shared `TimeOffDialog`; `f11-time-off-ui.cy.ts` (`409` shown) | tested |
| `FR-SBLK-03` | block details and Remove | `f18-schedule-ui.cy.ts` | tested |
| `FR-SBLK-04` | appointment details | `f18-schedule-ui.cy.ts` | tested |


### `F-19` Suspension Mediation Portal — `features/F-19-suspension-mediation-portal.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-MED-01` | role guard on every route | patient `403` integration; Cypress redirect | tested |
| `FR-MED-02` | tabs and counts | review integration | tested |
| `FR-MED-03` | row fields incl. IC | review integration; Cypress | tested |
| `FR-MED-04` | search name/IC | review integration | tested |
| `FR-MED-05` | pagination | review integration; Cypress | tested |
| `FR-MED-06` | 90-day signals | review integration; late-cancel unit | tested |
| `FR-MED-07` | panel header | timeline integration; Cypress | tested |
| `FR-MED-08` | incident timeline | timeline integration | tested |
| `FR-MED-09` | notes rules | action integration (`400`); Cypress validation | tested |
| `FR-MED-10` | status-dependent actions | Cypress | tested |
| `FR-MED-11` | `PATCH /accounts/:id/warn` | action integration | tested |
| `FR-MED-12` | warning notification → `F-14` | one send, no notes (`notifications.integration.test.ts`) | tested |
| `FR-MED-13` | `PATCH /accounts/:id/keep-suspended` | action integration | tested |
| `FR-MED-14` | clear flag via reinstate | action integration | tested |
| `FR-MED-15` | reinstate notes; suspend unchanged | action integration | tested |
| `FR-MED-16` | `ModerationAction` + audit | action integration | tested |
| `FR-MED-17` | concurrent `409` | concurrency integration | tested |
| `FR-MED-18` | `cancelled_at` on cancel | cancel integration | tested |


### `F-20` AI-Assisted Account Review — `features/F-20-ai-assisted-account-review.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-AIR-01` | concern level | unit thresholds | tested |
| `FR-AIR-02` | `GET /accounts/review?status=suggested` | suggested integration; Cypress | tested |
| `FR-AIR-03` | `PATCH /accounts/:id/dismiss-suggestion` | action integration; Cypress | tested |
| `FR-AIR-04` | `PATCH /accounts/:id/flag` | action integration; Cypress | tested |
| `FR-AIR-05` | `POST /accounts/:id/ai-summary` | summary integration; Cypress | tested |
| `FR-AIR-06` | allow-listed facts only | unit; captured-request integration | tested |
| `FR-AIR-07` | reply validation | unit; `502` integration | tested |
| `FR-AIR-08` | AI changes nothing | integration; Cypress | tested |
| `FR-AIR-09` | summary reuse | summary integration | tested |
| `FR-AIR-10` | decision saved on the summary | action integration | tested |
| `FR-AIR-11` | agreement figure | review integration; Cypress | tested |
| `FR-AIR-12` | AI off or failing | `429`/`502`/`503` integration; Cypress | tested |
| `FR-AIR-13` | role guard; audit | patient `403` and audit integration | tested |

### `F-21` Privacy Notice and Consent — `features/F-21-privacy-notice-and-consent.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-PRIV-01` | `/privacy` | Cypress | tested |
| `FR-PRIV-02` | `POST /auth/signup` | privacy integration; Cypress | tested |
| `FR-PRIV-03` | separate AI tick | privacy integration; Cypress | tested |
| `FR-PRIV-04` | guardian under 18 | privacy integration; Cypress | tested |
| `FR-PRIV-05` | `POST /walkin/register` | privacy integration; Cypress | tested |
| `FR-PRIV-06` | `POST /patients/me/consent` | privacy integration; Cypress | tested |
| `FR-PRIV-07` | AI consent gate | AI summary integration; Cypress | tested |

### `F-22` Remove Unneeded Walk-in Fields — `features/F-22-remove-walkin-fields.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-WALKIN-21` | 12 columns, form fields and request fields removed | migration; walk-in integration; Cypress | tested |

### `F-23` My Data and Deletion — `features/F-23-my-data-and-deletion.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-DATA-01` | `GET /patients/me`, `/patient/my-data` | `my-data.integration.test.ts`, `f23-my-data-ui.cy.ts` | tested |
| `FR-DATA-02` | `PATCH /patients/me` | same | tested |
| `FR-DATA-03` | `PUT /patients/me/ai-consent` | same | tested |
| `FR-DATA-04` | `POST /patients/me/erase` | same | tested |
| `FR-DATA-05` | `POST /accounts/:id/erase`, `/staff/settings/privacy` | same | tested |

### `F-24` Retention and Access Log — `features/F-24-retention-and-access-log.md`

| ID | API / artifact | Test | Status |
|---|---|---|---|
| `FR-RET-01` | `GET /patients/inactive`, `/staff/settings/privacy` | `retention.integration.test.ts`, `f24-retention-ui.cy.ts` | tested |
| `FR-RET-02` | hourly cleanup job | `retention.integration.test.ts` | tested |
| `FR-RET-03` | `patient.search`, `patient.view` | `retention.integration.test.ts` | tested |

---

## 7. How to update this file

1. **Pick a feature** from the board (`§1`). Build only what it specifies.
2. **Resolve its blockers first**, or record explicitly that the feature is proceeding with the
   blocker's documented assumption.
3. When code is merged, set the feature row and each implemented `FR-*` row to `built`.
4. When its Test plan passes, set them to `tested` — and only then commit, with the message pattern
   shown in the Commit column.
5. Once merged to `develop`/`main`, mark `shipped`.
6. If a decision changes a requirement, follow the propagation checklist in `.clinerules` and update
   every affected row here.

## 8. Code documentation

| Artifact | Scope | Status |
|---|---|---|
| All files under `apps/api` | Line-by-line explanatory comments | documented |
