---
id: F-14
title: Notifications (Confirmation & Reminders)
spec_status: blocked
delivery_status: open
blocked_by: [OQ-12, OQ-14, OQ-28]
parent: docs/SPEC.md
related: [data-model/audit-notification.md, requirements/non-functional.md, api/appointments.md]
depends_on: [F-04]
last_verified: 2026-12-23
---

# F-14 — Notifications (Confirmation & Reminders)

## Purpose

Fire booking confirmations and next-day reminders automatically, with no manual staff trigger.

## Channel

**Web Push** (`D-06`, decided 2026-12-23). The API sends standard browser push messages with the
open-source `web-push` library and a VAPID key pair the project generates itself. There is no paid
provider, account or per-message cost: the browser vendors' push services deliver the message. The
patient sees a system notification on their phone or desktop, even when the portal tab is closed.

- The VAPID private key lives only in API environment variables, never in the repo (`FR-SCAF-02`).
  The public key is served to the web app.
- The web app registers a service worker. When the patient allows notifications, the browser returns
  a push subscription, which the API stores against the patient.
- All sending goes through one channel-agnostic `NotificationService` with one adapter per channel.
  Web Push is the only adapter built in `F-14`. Another channel (email, Telegram, WhatsApp) can be
  added later as a new adapter without changing callers.

## In scope

- Asking the patient for permission, and storing and removing their push subscriptions.
- Booking confirmation on successful booking (patient or staff on the patient's behalf).
- The daily 08:00 reminder job for next-day appointments.
- The account warning notification queued by `F-19` (`FR-MED-12`).
- Delivery tracking, and removing subscriptions the push service reports as expired.

## Out of scope

- Any channel other than Web Push. SMS remains an explicit non-goal. Email is not built in `F-14`.
- Password-reset and first-password delivery (`OQ-28`).

## Blockers

- `OQ-12` — there is **no delivery/log table**, so a failed or duplicated send cannot be detected. Retry
  policy is also undefined.
- `OQ-14` — "08:00" has no timezone, so the cron boundary is untestable.
- `OQ-28` — patients without a push subscription, iPhone's home-screen requirement versus "no install"
  (`NFR-UX-02`), and messages that cannot go by push.

## Requirements

| ID | Requirement | API |
|---|---|---|
| `FR-NOTIF-01` | A successful booking enqueues exactly one confirmation notification (`NFR-AUTO-01`) | `POST /appointments` |
| `FR-NOTIF-02` | A scheduled job runs daily at 08:00 and sends reminders for **next-day** appointments | cron |
| `FR-NOTIF-03` | No staff action is required to trigger either message (`NFR-AUTO-01`) | — |
| `FR-NOTIF-04` | Sends are idempotent: a retried job must not duplicate a reminder for the same appointment | cron |
| `FR-NOTIF-05` | Each send attempt is recorded with status (sent/failed) so failures are observable | per `OQ-12` |
| `FR-NOTIF-06` | Push-service failures never fail the originating booking request | `POST /appointments` |
| `FR-NOTIF-07` | Cancelled or rescheduled appointments do not receive a stale reminder for the old time | cron |
| `FR-NOTIF-08` | Notification content includes the slot time, doctor resource and appointment type | — |
| `FR-NOTIF-09` | A signed-in patient can save and remove push subscriptions for their own devices. A patient may have several | subscription routes (to be specified in `api/`) |
| `FR-NOTIF-10` | A subscription the push service reports as gone (`404`/`410`) is deleted and not retried | — |
| `FR-NOTIF-11` | A message is sent to every saved subscription of the patient; callers never depend on the channel | `NotificationService` |

## Acceptance criteria

1. **Given** a successful booking, **when** the transaction commits, **then** exactly one confirmation
   send is attempted and the booking response is not blocked by the push service.
2. **Given** the push service returns an error, **when** the booking completes, **then** the booking
   still succeeds and the failure is recorded.
3. **Given** an appointment tomorrow at 09:00 and the job running at 08:00 today, **when** the job
   completes, **then** a reminder was attempted for that appointment only.
4. **Given** the job running twice for the same date, **when** both runs complete, **then** the patient
   received one reminder, not two.
5. **Given** an appointment rescheduled to a later date, **when** the job runs the day before the original
   date, **then** no reminder is sent for the stale slot.
6. **Given** a saved subscription that the push service answers with `410`, **when** a send is
   attempted, **then** the subscription is deleted and the next send does not use it.

## Test plan

| Level | What | Fixtures |
|---|---|---|
| Unit | recipient/selection query for "next-day appointments" (mock clock) | `appointments-next-day` |
| Unit | idempotency key behaviour on repeated invocation | `appointments-next-day` |
| Integration | booking → one send attempt, push adapter stubbed to fail/succeed | `push-stub` |
| Integration | job run is safe to repeat | `push-stub` |
| Integration | expired subscription (`410`) is removed | `push-stub` |
| Negative | no notification sent for cancelled/rescheduled-away appointments | `appointments-cancelled` |

## Open questions

`OQ-12` · `OQ-14` · `OQ-28`.

## Commit scope

`feat(F-14): automatic booking confirmation and reminder push notifications`
