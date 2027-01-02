---
id: F-14
title: Notifications (Confirmation & Reminders)
spec_status: complete
delivery_status: shipped
blocked_by: []
parent: docs/SPEC.md
related: [data-model/audit-notification.md, requirements/non-functional.md, api/appointments.md, api/notifications.md, api/auth.md]
depends_on: [F-04]
last_verified: 2026-12-25
---

# F-14 — Notifications (Confirmation & Reminders)

> **Changed by `F-25` (2027-01-03):** the account warning notification is removed. See `features/F-25-simpler-account-review.md`.

## Purpose

Fire booking confirmations and next-day reminders automatically, with no manual staff trigger.

## Channels

**Web Push** (`D-06`, decided 2026-12-23) carries every patient message. The API sends standard browser
push messages with the open-source `web-push` library and a VAPID key pair the project generates itself.
There is no paid provider, account or per-message cost: the browser vendors' push services deliver the
message. The patient sees a system notification on their phone or desktop, even when the portal tab is
closed.

**Email** (`OQ-28`, decided 2026-12-25) carries **password-reset links only**, over SMTP with `nodemailer`
(for example a Gmail account and app password). It is used for nothing else.

- The VAPID private key and the SMTP password live only in API environment variables, never in the
  repo (`FR-SCAF-02`). The VAPID public key is served to the web app. Each channel turns itself off, with
  a warning in the server log, when its settings are missing, so development and tests need no secrets.
- The web app registers a service worker (`/sw.js`). When the patient allows notifications, the browser
  returns a push subscription, which the API stores against the patient.
- All sending goes through one channel-agnostic `NotificationService` (`apps/api/src/notifications/`)
  with one adapter per channel. Another channel (Telegram, WhatsApp) can be added later as a new
  adapter without changing callers.

## Decisions (2026-12-25, user)

- **Patients without a subscription** (`OQ-28`). The dashboard asks them to turn notifications on. A
  patient who never does, and a walk-in with no portal account, receive nothing; their visits still show
  on the dashboard. `NFR-AUTO-01` is met for subscribed patients.
- **iPhone and iPad** (`OQ-28`). Safari delivers web push only to a portal opened from the home screen,
  so there the banner first explains **Add to Home Screen**. Accepted as the one exception to
  `NFR-UX-02` ("no app install"). Android and desktop browsers need no install.
- **Password reset** (`OQ-28`). By email, as above. A new admin's first password is still shared in
  person by the admin who adds them (`F-03`); passwords are never emailed.
- **No delivery table** (`OQ-12`). `Appointment.reminder_sent_at` is claimed in one guarded update before
  a reminder is sent, so repeated or overlapping runs never send twice. Failures go to the server log.
  Nothing is retried beyond the job's next tick; a subscription the push service reports gone is deleted.
- **08:00 in clinic time** (`OQ-14`): `Asia/Kuala_Lumpur`, which is 00:00 UTC.

## In scope

- Asking the patient for permission, and storing and removing their push subscriptions.
- Booking confirmation on successful booking: patient, staff on the patient's behalf (`FR-SBOOK-07`) and
  follow-up (`FR-FUP-06`).
- The day-before reminder job.
- The account warning notification sent on **Issue Warning** (`F-19`, `FR-MED-12`).
- The password-reset email (`F-02`, `FR-AUTH-05`).
- Removing subscriptions the push service reports as expired.

## Out of scope

- Any channel other than Web Push and reset email. SMS remains an explicit non-goal.
- Notifications for reschedules, cancellations and queue calls.
- A delivery history screen, and retries.

## Requirements

| ID | Requirement | API |
|---|---|---|
| `FR-NOTIF-01` | A successful booking sends exactly one confirmation notification (`NFR-AUTO-01`) | `POST /appointments`, `POST /appointments/:id/follow-up` |
| `FR-NOTIF-02` | A job runs every minute in the API process. From 08:00 clinic time it reminds every `confirmed` or `pending` visit on the **next** clinic day that has not been reminded yet, so a run missed while the server was down is caught up later that day | reminder job |
| `FR-NOTIF-03` | No staff action is required to trigger either message (`NFR-AUTO-01`) | — |
| `FR-NOTIF-04` | Sends are idempotent: a repeated or overlapping run never reminds the same visit twice (`reminder_sent_at`) | reminder job |
| `FR-NOTIF-05` | A failed send is written to the server log, with the patient and message tag but never the push endpoint or a reset token (`OQ-12`) | `NotificationService` |
| `FR-NOTIF-06` | Push-service and SMTP failures never fail or delay the originating request: sends run after commit, without being awaited | all callers |
| `FR-NOTIF-07` | Cancelled, no-show, checked-in and completed visits get no reminder. Rescheduling clears `reminder_sent_at`, so the visit is reminded for its new day and never for the old one | reminder job, `PATCH /appointments/:id/reschedule` |
| `FR-NOTIF-08` | Visit messages include the slot time in clinic time, the doctor and the appointment type | templates |
| `FR-NOTIF-09` | A signed-in patient can save and remove push subscriptions for their own devices. A patient may have several | `POST`/`DELETE /notifications/subscriptions` |
| `FR-NOTIF-10` | A subscription the push service reports as gone (`404`/`410`) is deleted and not retried | push adapter |
| `FR-NOTIF-11` | A message is sent to every saved subscription of the patient; callers never depend on the channel | `NotificationService` |
| `FR-NOTIF-12` | The patient dashboard shows a banner on a device that is not subscribed, offering **Turn on notifications**. Closing it hides it for the browser session; the bell in the header opens it again, and there an on device can be turned off. A device with notifications blocked is told how to allow them | web |
| `FR-NOTIF-13` | On an iPhone or iPad outside the home-screen web app, the banner explains **Add to Home Screen** instead. The portal has a web app manifest and home-screen icon | web |
| `FR-NOTIF-14` | Forgot-password emails a single-use reset link (`/reset-password?token=…`) to a known account. The response is the same `202` whether or not the account exists, and an SMTP failure does not change it | `POST /auth/forgot-password` |
| `FR-NOTIF-15` | **Issue Warning** sends one warning notification after the warning commits, with fixed text that never includes the admin's notes (`FR-MED-12`) | `PATCH /accounts/:id/warn` |

## Acceptance criteria

1. **Given** a successful booking, **when** the transaction commits, **then** exactly one confirmation
   send is attempted to each of the patient's devices and the booking response is not held up by the push
   service.
2. **Given** the push service returns an error, **when** the booking completes, **then** the booking
   still succeeds and the failure is logged.
3. **Given** an appointment tomorrow at 14:00 and the job running at 08:00 today, **when** the job
   completes, **then** a reminder was attempted for that appointment, and not for visits today or the day
   after tomorrow.
4. **Given** the job running twice, or twice at once, **when** both runs complete, **then** the patient
   received one reminder, not two.
5. **Given** a reminded appointment rescheduled to a later date, **when** the job runs on the following
   days, **then** nothing is sent for the old slot and one reminder is sent the day before the new one.
6. **Given** a saved subscription that the push service answers with `410`, **when** a send is
   attempted, **then** the subscription is deleted and the next send does not use it.
7. **Given** the server was down at 08:00, **when** it is back at 23:30, **then** tomorrow's reminders are
   sent.
8. **Given** a known email, **when** forgot-password is requested, **then** one email with a working
   reset link is sent; an unknown email gets the same response and no email.
9. **Given** an iPhone in Safari, **when** the patient opens the dashboard, **then** the banner explains
   Add to Home Screen and offers no Turn on button.

## Test plan

| Level | What | File |
|---|---|---|
| Integration | subscription routes: save, update, remove own only, patient-only, https endpoint | `notifications.integration.test.ts` |
| Integration | booking, staff booking → one send per device; content; failing adapter still `201`; refused booking sends nothing | same |
| Integration | `410` removes the subscription; warning without notes; reset email with a working token; SMTP failure still `202` | same |
| Integration | reminder job: 08:00 boundary, next day only, repeat and concurrent runs, statuses, catch-up, reschedule, failure | `reminder-job.integration.test.ts` |
| Migration | a visit booked before F-14 is not reminded; endpoint unique; subscriptions go with the patient | `notifications.migration.test.ts` |
| Access | the three new routes are in the access table | `access-control.integration.test.ts` |
| UI (mocked) | banner states, subscribe call and key, denied, iPhone guide, home-screen iPhone, on device, bell, turn off, dismiss, server off, phone width | `cypress/e2e/f14-notifications-ui.cy.ts` |
| Manual | a real push from a booking in Chrome; a real reset email through SMTP | — |

## Delivery notes (2026-12-25)

- Confirmations and the warning are sent after the request's own work commits, not queued in its
  transaction: with no delivery table (`OQ-12`) there is nothing to queue into. A crash between commit and
  send loses that one message.
- A reminder is claimed before it is sent. If the push service fails after the claim, that reminder is
  logged and not retried.
- A visit booked after 08:00 for the next day gets its confirmation and, within a minute, its reminder.
- A browser endpoint saved by one patient moves to another patient who signs in and turns notifications on
  in the same browser.
- Without `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` the public-key route answers `null` and the banner stays
  hidden. The reminder job then claims nothing, so a key pair added later the same day still reminds
  tomorrow's visits. Without `SMTP_HOST`/`MAIL_FROM` the reset email is not sent and the failure is logged.

## Open questions

None. `OQ-12`, `OQ-14` and `OQ-28` are decided.

## Commit scope

`feat(F-14): automatic booking confirmation and reminder push notifications`
