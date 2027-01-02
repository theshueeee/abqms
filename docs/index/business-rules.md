---
id: IDX-BR
title: Business Rules
status: active
parent: docs/SPEC.md
related: [index/roles-and-rbac.md, index/glossary.md, requirements/non-functional.md]
last_verified: 2026-11-21
---

# Business Rules

Cross-feature rules. Features **cite** these by ID and never restate them — if a rule changes here,
every citing feature is affected by design.

| ID | Rule | Status | Notes |
|---|---|---|---|
| `BR-01` | Hard cap of **15 patients per doctor per day**. | Removed | Removed for F-04 and future scheduling decisions by `OQ-15`; no cap field or enforcement is implemented. |
| `BR-02` | A patient may reschedule only while **fewer than 5 reschedules within a rolling 30-day window**; the next one is refused. It no longer flags the account (`F-25`). | Active | Evaluated from `RescheduleLog` over a rolling 30-day window — `OQ-03` decided 2026-11-22. |
| `BR-03` | A booked patient must **check in from 30 minutes before to 15 minutes after** the scheduled slot time (early opening added 2026-12-29, widened from 15 to 30 minutes 2027-01-03). Late/no check-in → the visit is a **no-show** and stays one; the patient is prompted to book a new time. (Until 2026-12-23, declining the reschedule cancelled the visit; `OQ-25` reversed.) | Active | Timezone resolved by `OQ-14`; check-in actor resolved by `OQ-21`. Window semantics (boundary, early check-in, late transition) are fixed in `features/F-05-checkin-and-late-handling.md`. No check-in at all → `no_show` when the window ends (`OQ-24`). |
| `BR-04` | **Dual mode:** AM serves walk-ins only (live QMS); PM serves pre-scheduled appointments only. | Active | `Asia/Kuala_Lumpur`, PM `[12:00,17:00)` — `OQ-06`. The window constrains the scheduled time; it does not gate when a booking request is submitted. |
| `BR-05` | An **emergency override requires a mandatory reason** (quick-select: Medical Emergency / Doctor Referral / Admin Priority, or free text) and is **logged for abuse monitoring**. | Active | Quick-select values are a closed list; adding values is a spec change. |
| `BR-06` | **Audit logging is silent and background** — it must not block a request or surface in the UI. | Active | See `NFR-AUD-01`; implementation is `F-15`. |
| `BR-07` | **RBAC is enforced server-side on every route**, not merely hidden client-side. | Active | See `NFR-RBAC-01`; implementation is `F-03`. |
| `BR-08` | **Doctors are not system users.** Every scheduling/queue/scheduling action is performed by an admin on their behalf. | Active | The doctor resource is a separate non-login `Doctor` table (`OQ-02` decided 2026-12-15; built in `F-17`). |

## Prompting/derived behaviours owned by rules

- `BR-02` is evaluated inside reschedule (`F-06`).
- `BR-03` breach → `no_show` status + reschedule prompt (`F-05`).
- `BR-05` override → queue reordering with impact preview (`F-10`).