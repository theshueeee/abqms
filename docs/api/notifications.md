---
id: API-NOTIFICATIONS
title: API — Notifications
status: active
parent: docs/SPEC.md
related: [api/_conventions.md, data-model/audit-notification.md, features/F-14-notifications.md]
last_verified: 2026-12-25
---

# API — Notifications

Owns: the VAPID public key and patients' Web Push subscriptions (`F-14`, `D-06`). Messages themselves are
sent by the server only, through `NotificationService`; no route sends one.

| Method | Path | Access | Purpose | Feature |
|---|---|---|---|---|
| `GET` | `/notifications/vapid-public-key` | public | The key the browser subscribes with | `F-14` |
| `POST` | `/notifications/subscriptions` | **patient only** | Save this device's push subscription | `F-14` |
| `DELETE` | `/notifications/subscriptions` | **patient only** | Remove this device's push subscription | `F-14` |

## `GET /notifications/vapid-public-key`

`200 { "public_key": "<base64url>" }`, or `{ "public_key": null }` when the server has no VAPID key pair.
The web app then offers no notifications.

## `POST /notifications/subscriptions`

The body is the browser's `PushSubscription.toJSON()`; other fields such as `expirationTime` are ignored.

```json
{ "endpoint": "https://fcm.googleapis.com/fcm/send/…", "keys": { "p256dh": "…", "auth": "…" } }
```

- `endpoint` must be an `https` URL (at most 2048 characters); both keys are required.
- Upserts by `endpoint`: saving the same browser again updates its keys. An endpoint saved earlier by
  another patient now belongs to the signed-in patient (one browser, whoever is signed in).
- `201 { "subscribed": true }` · `400` invalid body · `401` signed out · `403` staff.

## `DELETE /notifications/subscriptions`

Body `{ "endpoint": "…" }`. Deletes that endpoint if it is the signed-in patient's; another patient's
endpoint is left alone with the same answer. `204` · `400` · `401` · `403` staff.

## Messages sent

| Message | When | Channel | Requirement |
|---|---|---|---|
| Booking confirmed | after a successful `POST /appointments` or `POST /appointments/:id/follow-up` | push | `FR-NOTIF-01` |
| Your appointment is tomorrow | from 08:00 clinic time on the day before | push | `FR-NOTIF-02` |
| Your account has a warning | after `PATCH /accounts/:id/warn` | push | `FR-NOTIF-15` |
| Reset your password | after `POST /auth/forgot-password` for a known account | email | `FR-NOTIF-14` |

A push message is JSON `{ title, body, url, tag }`; the service worker shows it and opens `url` when tapped.
