---
id: FRONTEND-ADMIN-ACCOUNTS
title: Admin Settings — Admin Accounts
status: active
parent: docs/frontend/_overview.md
related: [features/F-03-staff-provisioning-rbac.md, api/auth.md, frontend/pages/admin-settings.md]
last_verified: 2026-12-21
---

# Admin Settings — Admin Accounts

Built 2026-12-21 (`F-03`). There is no Figma frame; it follows the Settings layout in
`admin-settings.md`.

## Application mapping

- Route: `/staff/settings/admins`
- Role: Admin only; the Settings layout checks the session and the API stays authoritative (`BR-07`).
- Entry: Settings menu item "Admin accounts"

## Layout and components

- A list with name, email, phone and Active/Inactive. The signed-in admin is marked "You" and their
  Deactivate button is disabled.
- "Add admin" opens a dialog with name, email, phone and first password (12 or more characters). The
  password is cleared when the dialog closes and is never shown again.
- Deactivate asks for confirmation and says the person is signed out immediately. Reactivate is direct.

## States and behavior

- Loading, and load failure with `Try again`. The list always contains at least the signed-in admin.
- Refusals show in the open dialog, or above the list for Reactivate.
- Saving: a second click cannot submit twice.
- Success: the list reloads and a status message confirms the change. Session ended (`401`): `/login`.

## Integration

- `GET /api/auth/me`, `GET /api/auth/staff`, `POST /api/auth/staff/create`, `PATCH /api/auth/staff/:id`
- Contracts: `api/auth.md`.
