---
id: FRONTEND-OVERVIEW
title: Frontend Overview
status: active
parent: docs/FRONTEND-BUILD-PLAN.md
last_verified: 2026-12-21
---

# Frontend Overview

## Design source

The visual source is the [DentaQueue Figma file](https://www.figma.com/design/4vzskzwnRHQKcnW11Tqubg/DentaQueue).
Frame names, node IDs, routes, and state variants are recorded only after interactive inspection in
Figma. The individual page files preserve the visual observations and the implementation mapping.

## Application baseline

| Area | Current implementation |
|---|---|
| Framework | Next.js App Router |
| Styling | TailwindCSS utility classes |
| Frontend location | `apps/web/src/app` |
| Entry route | `/` redirects to `/login`; there is no landing page |
| API boundary | Separate Express API; frontend must not import Prisma/backend code |
| Testing | TypeScript/build checks and Cypress |
| Responsive scope | Desktop and mobile for every implemented frame |

## Route and frame inventory

| Figma frame | Node link | Route | Role | Feature | Status |
|---|---|---|---|---|---|
| Patient Login & Registration | [6-2](https://www.figma.com/proto/4vzskzwnRHQKcnW11Tqubg/DentaQueue?node-id=6-2&scaling=min-zoom&content-scaling=fixed&page-id=0%3A1) | `/login` | Unauthenticated | F-02/F-03 | implemented; typecheck/build pass |
| Patient registration | — | `/register` | Unauthenticated | F-02 | implemented; API/Cypress coverage pass |
| Forgot password | — | `/forgot-password` | Unauthenticated | F-02 | implemented; API/Cypress coverage pass |
| Reset password | — | `/reset-password?token=...` | Unauthenticated | F-02 | implemented; API/Cypress coverage pass |
| Patient Dashboard | [6-51](https://www.figma.com/proto/4vzskzwnRHQKcnW11Tqubg/DentaQueue?node-id=6-51&scaling=min-zoom&content-scaling=fixed&page-id=0%3A1) | `/patient/dashboard` | Patient | F-02/F-03, F-04, F-05, F-06, F-08 | implemented; four quick actions, Policy Limits panel, upcoming appointments, check-in and Cypress pass |
| Patient Live Queue | screenshot reference | `/patient/queue` | Patient | F-08 | implemented; polling, all states, mobile and unmocked flow covered by Cypress (`pages/patient-live-queue.md`) |
| Patient Booking — Date/Time | [6-214](https://www.figma.com/proto/4vzskzwnRHQKcnW11Tqubg/DentaQueue?node-id=6-214&scaling=min-zoom&content-scaling=fixed&page-id=0%3A1) | `/patient/book` | Patient | F-04 | implemented; server-side service/doctor defaults + availability/booking Cypress pass |
| Patient Reschedule | — | `/patient/reschedule` | Patient | F-06 | implemented; shared slot picker, limit-exceeded state and Cypress pass |
| Patient Cancel | — | `/patient/cancel` | Patient | F-06 | implemented; reason select, actor contract and Cypress pass |
| Suspension Mediation Portal | screenshot reference | `/staff/compliance` | Admin | F-12, F-19 | F-19 portal implemented and tested; replaces the F-12 two-list page (`pages/staff-compliance.md`) |
| Walk-In Registration | screenshot reference | `/staff/walk-ins` | Admin | F-07 | implemented; OCR/manual, upload validation, AM-mode error, mobile, and queue confirmation covered by Cypress; web typecheck/build pass |
| Admin Settings — Doctors & Rooms | — | `/staff/settings` | Admin | F-17 | implemented; add/rename/delete, blocked-delete and error states, mobile and unmocked flow covered by Cypress (`pages/admin-settings.md`); no Figma frame |
| Admin Settings — Doctor Time Off | — | `/staff/settings/time-off` | Admin | F-11 | implemented; list/filter, add, remove, conflict, mobile and unmocked flow covered by Cypress (`pages/admin-time-off.md`); no Figma frame |
| Admin Settings — Services | — | `/staff/settings/services` | Admin | F-04 | implemented; add/edit/activate/deactivate, refusals, mobile and unmocked flow covered by Cypress (`pages/admin-services.md`); no Figma frame |
| Admin Settings — Admin Accounts | — | `/staff/settings/admins` | Admin | F-03 | implemented; list, add, deactivate, reactivate, refusals and unmocked flow covered by Cypress (`pages/admin-accounts.md`); no Figma frame |
| Patient Records | — | `/patient/records` | Patient | F-02 | implemented; upcoming, past, history, states and entry links covered by Cypress (`pages/patient-records.md`); no Figma frame |
| My Data | — | `/patient/my-data` | Patient | F-23 | implemented; view, print, corrections, AI consent, deletion and mobile covered by Cypress; no Figma frame |
| Admin Settings — Patient Privacy | — | `/staff/settings/privacy` | Admin | F-23, F-24 | implemented; search, inactive list and confirmed deletion covered by Cypress; no Figma frame |
| System Audit Logs | screenshot reference | `/staff/audit` | Admin | F-15 | implemented; table, badges, filters, pagination, details, empty/error, patient redirect and mobile covered by Cypress (`pages/staff-audit.md`) |
| Admin Analytics (Operations Overview) | screenshot reference | `/staff/reports` | Admin | F-13 | implemented; KPIs, date change, charts' tables, heatmap, overrides, empty/error, patient redirect, mobile, print and unmocked flow covered by Cypress (`pages/staff-analytics.md`) |
| Staff Queue (Master View) | — | `/staff/queue` | Admin | F-09 | implemented; grouping, call next, stale and empty presses, polling, errors, mobile and unmocked flow covered by Cypress (`pages/staff-queue.md`); no Figma frame |
| Staff Schedule (Afternoon Calendar) | screenshot reference | `/staff/schedule` | Admin | F-18, F-16 | implemented; follow-up tag and **Book follow-up** (`F-16`); grid, booking panel, blocking, details, past dates, errors, mobile and unmocked flow covered by Cypress (`pages/staff-schedule.md`) |
| Remaining prototype frames | — | — | — | — | pending inspection |

## Delivery rule

Every frame implementation must link to its page/frame specification, the owning feature
requirements, and the API contract it uses. A frame is not considered delivered when it is only a
static visual: its specified states, permissions, API behavior, accessibility, and responsive
layout must be implemented and tested.
