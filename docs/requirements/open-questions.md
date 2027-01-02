---
id: REQ-OQ
title: Open Questions & Pending Decisions
status: active
parent: docs/SPEC.md
related: [index/business-rules.md, requirements/non-functional.md, traceability.md]
last_verified: 2026-12-23
---

# Open Questions & Pending Decisions

Everything the original spec left contradictory, missing or unmeasurable — captured rather than
guessed. Each entry says what is wrong, where it lives, which features it affects, and what decision
closes it.

**Status values:** `open` (needs a decision) · `decided` (answered — record the answer inline and date
it).

`OQ-NN` = domain/product question. `D-NN` = engineering/stack decision.

---

## OQ-01 — No unique IC / Matric No. login identifier

**Status: decided 2026-10-29.** Patient authentication uses the unique email address plus password.
IC/Matric values remain OCR-reused identity data and are not login credentials.

**Problem:** Login is specified as *IC or Matric No. + password*, but `Patient` has only `email`
(unique) plus non-unique `last_known_id_type` / `last_known_id_number`. There is no column to
authenticate against.
**Affects:** `F-02` (`FR-AUTH-02` blocks) · `data-model/patient-staff.md`
**Decision needed:** closed by restricting login to email.

## OQ-02 — Doctors cannot exist in the staff model

**Problem:** `Appointment.doctor_staff_id` is a FK to `Staff`, but `Staff.role` is only
`dental_assistant | admin` and `BR-08` says doctors never use the system. No row can represent a
doctor.
**Affects:** `F-03`, `F-04`, `F-07`, `F-09`, `F-11`, `F-16` — every booking and queue feature
**Decision needed:** (a) add a non-login `doctor` value to the enum, (b) split out a `Doctor` entity, or
(c) introduce a doctor-resource table that assistants manage.

**Working assumption (2026-11-21):** F-04 seeds a placeholder staff-linked doctor resource
(`20000000-0000-4000-8000-000000000001`, `General Clinic Doctor`) whose password hash matches no
known password. It cannot sign in and exists only so default bookings have a valid FK. Revisit this
row when the question is decided.

**Status: decided 2026-12-15.** Option (b): a separate `Doctor` table with no login, managed by
admins (add, edit, soft-delete). `Staff.role` gains no doctor value and `BR-08` stands.
Appointments, queue tickets and time-blocks reference `Doctor` (`doctor_id`); the placeholder
above was migrated to a `Doctor` row with the same id. Built in `F-17` stage A, which
replaces the working assumption above. See `data-model/clinic-resources.md`.

## OQ-03 — Two competing reschedule-limit mechanisms

**Problem:** `Patient.reschedule_credits` (decremented, resets on a rolling window) and
`Appointment.reschedule_count` both attempt to model `BR-02`. `RescheduleLog` could support either.
**Affects:** `F-06` (`FR-RESCH-01` unit tests) · `F-12` · `F-13`
**Decision needed:** pick one authoritative store, and define the exact window boundary (rolling 30
days from now, inclusive/exclusive) and the reset semantics.

**Status: decided 2026-11-22.** `RescheduleLog` is the authoritative store for `BR-02`. Budget =
`RescheduleLog` rows for the patient with `rescheduled_at > now − 30 days` (rolling, exclusive lower
bound, evaluated in UTC instants). `Patient.reschedule_credits` and `Appointment.reschedule_count`
are retired and dropped in the same migration. `BR-02` stands unchanged: the 5th reschedule
succeeds, the 6th inside the window is refused. No semester concept exists.

## OQ-04 — Unregistered walk-ins are unrepresentable

**Problem:** `QueueTicket.appointment_id` is a non-null 1:1 and `patient_id` → `Patient` is required,
but the spec allows a walk-in with no account, and keeps identity in `Appointment.walkin_*` and
`QueueTicket.ocr_*` (duplicated).
**Affects:** `F-07` (`FR-WALKIN-06` blocks)
**Decision needed:** either make those FKs nullable with `walkin_*` as the source of truth, or create a
guest `Patient` record at registration; then deduplicate the identity fields.

**Status: decided 2026-12-12.** Create an active guest `Patient` row for an unregistered walk-in.
The row uses a synthetic non-login email and a random password hash; staff/returning identity matching
uses `last_known_id_type` and `last_known_id_number`. `QueueTicket.patient_id` remains required,
and the walk-in registration transaction creates or reuses the patient, appointment, and ticket
together.

**Extended 2026-12-20.** A walk-in whose ID is not on record is linked to an existing portal account when
the email and date of birth both match (`FR-WALKIN-17`). Walk-in routes are admin only, because
registration updates the matched patient's profile.

## OQ-05 — Room capacity has no entity and no route

**Problem:** "Check room capacity (pause if full)" is a workflow step, but no room/capacity entity,
column or endpoint exists.
**Affects:** `F-09` (`FR-MASTER-05`) · `data-model/audit-notification.md` (proposed `Room`)
**Decision needed:** model rooms/capacity, or replace the rule with a manual pause toggle (and state who
may toggle it).

**Status: narrowed 2026-12-15.** A `Room` entity (name, active, soft delete) is now specified in
`F-17`, admin-managed and chosen at walk-in registration. What stays open is the capacity rule only:
whether a room can be "full", what that means, and how `F-09` pauses calls. `F-09` stays blocked on it.

**Status: decided 2026-12-21.** There is no capacity rule: a room is never "full" and call-next never
pauses for one. `FR-MASTER-05` is removed from `F-09`.

## OQ-06 — AM/PM dual-mode boundaries are undefined

**Problem:** `BR-04` gates the entire product (walk-in vs booking) but no clock boundary, holiday rule or
override mechanism is specified, and no clinic-hours configuration exists.
**Affects:** `F-04` (`FR-BOOK-04`), `F-07` (`FR-WALKIN-08`), `F-05`
**Status: decided 2026-11-20.** The operating timezone is `Asia/Kuala_Lumpur` (UTC+8). PM begins
at 12:00 local time and ends at 17:00 local time; `[12:00,17:00)` is the PM booking window. AM is
before 12:00 and walk-in/queue mode applies. The PM window is also the upper boundary for F-04
availability and booking. Holiday and override behavior remains with the respective later features.

## OQ-07 — Time-block deletion destroys its own record

**Problem:** `TimeBlock` has no soft-delete/active flag, yet `DELETE /timeblocks/:id` exists. A hard
delete removes the explanation for a calendar that is now open.
**Affects:** `F-11` (`FR-TB-06`) · `F-15`
**Status: decided 2026-11-20.** Use `deleted_at` soft deletion. Admins release blocks
through a confirmation step; released blocks are excluded from normal time-block results but remain
represented for audit history.

**Rules:** Time ranges use half-open intervals `[start_datetime, end_datetime)`, so a block ending
at 15:00 may coexist with an appointment starting at 15:00. A time block cannot overlap an
appointment whose status is `confirmed`, and an appointment cannot transition to `confirmed` if it
overlaps an active time block. These checks use the same doctor-day transaction lock so block
creation and appointment confirmation cannot race.
The appointment status model is unchanged. Release does not cancel or alter appointments.

**Decision:** `DELETE /timeblocks/:id` releases the block, records an audit event, and returns
`404` when the block is missing or already released. Audit failure remains non-blocking under
`BR-06`.

## OQ-08 — Audit log cannot express non-HTTP events

**Problem:** `AuditLog.action` is `Enum(POST, PATCH, DELETE, GET)` and `user_id` is a bare `String` with
no actor type. `LOGIN`, `PASSWORD_RESET`, `CRON_REMINDER_SENT`, `SYSTEM_FLAG` and `EMERGENCY_OVERRIDE`
cannot be recorded faithfully, and the filter set is undefined.
**Affects:** `F-15` (`FR-AUDIT-03`, `FR-AUDIT-04`, `FR-AUDIT-07`) · `F-12` · `F-14`
**Decision needed:** define an action namespace (or add an `event_type` column), add an actor-type
discriminator, and specify filters and retention.

**Status: decided 2026-12-21 (`F-15`).** `AuditLog` gains an `event` column (dotted semantic names
such as `auth.login`, `account.system_flag` and `queue.emergency_override`), an `actor_type` enum
(`patient`, `staff`, `system`; `user_id` is null for `system`) and `ip_address`. `action` and `resource`
keep the HTTP verb and path. Existing rows are backfilled. The admin filters are date, role, module,
event and actor. Only successful auth events are audited. The reminder cron event
(`notification.reminder_sent`) is reserved for `F-14`. Full namespace: `features/F-15-audit-logging.md`.

## OQ-09 — Cancellation reason is required by the API but nullable in the model

**Problem:** `PATCH /appointments/:id/cancel` requires `cancellation_reason_id`, but the column is
nullable so nothing enforces it; actor exclusivity between `cancelled_by_patient_id` and
`cancelled_by_staff_id` is likewise unenforced.
**Affects:** `F-06` (`FR-RESCH-04`, `FR-RESCH-05`)
**Decision needed:** make the column non-null (or add a check constraint) and enforce exactly one actor
at the database level too.

**Status: decided 2026-11-22.** Columns stay nullable (non-cancelled rows need null). Two PostgreSQL
`CHECK` constraints enforce the contract: `cancellation_reason_id` required and exactly one of
`cancelled_by_patient_id` / `cancelled_by_staff_id` set when `status = 'cancelled'`.

## OQ-10 — Account-status ↔ suspension-outcome mapping, and two untriggered signals

**Problem:** `Patient.account_status` (`active`/`suspended`/`flagged`) and `SuspensionRecord.outcome`
(`pending`/`suspended`/`reinstated`) have no written mapping. Only the reschedule signal has a numeric
trigger — "suspicious cancellations" and "emergency-override abuse" have no thresholds at all.
**Affects:** `F-12` (`FR-MOD-01`…`04`) · `F-13` (`FR-AN-07`)
**Status: decided 2026-11-22.** The mapping is `pending ⇒ flagged`, `suspended ⇒ suspended`,
`reinstated ⇒ active`, enforced by `apps/api/src/moderation/mapping.ts` (`mapStatusFromOutcome`).
"Suspicious cancellations" and "emergency-override abuse" are **manual-review-only**: an admin raises a
staff flag (`triggered_by = staff`); no numeric threshold is introduced. The reschedule signal (`BR-02`)
remains the only automatic trigger.

**Status: decided (narrow slice) 2026-11-22.** A system `BR-02` breach from `F-06` writes
`SuspensionRecord(triggered_by = system, outcome = pending)` and sets
`Patient.account_status = flagged`. Suspension/reinstatement review and the other two signals stay
with `F-12`.

**Extended 2026-12-21 (`F-19`).** `SuspensionRecord.outcome` gains `warned`, mapped `warned ⇒ active`.
Late cancellations (fewer than 24 hours before the slot) and no-shows are shown to reviewers as
signals but still never flag automatically.

## OQ-11 — The two status machines are unlinked

**Problem:** Two parallel enums describe overlapping state (`Appointment.status` vs
`QueueTicket.queue_status`) with no constraint or written contract keeping them in sync, and the
`pending` → `confirmed` trigger is undefined.
**Affects:** `F-04`, `F-05`, `F-09` (`FR-MASTER-03`) · `data-model/queue.md`
**Decision needed:** name the authoritative machine and the projection rule onto the other.
**Status: decided 2026-11-20.** `Appointment.status` is authoritative. A successful online booking
created by F-04 is stored as `confirmed`; `pending` remains reserved for workflows that explicitly
introduce it. `QueueTicket.queue_status` is created and projected only after check-in/queue actions
and must mirror its corresponding appointment transition. The mappings are waiting/called/in-progress
after `checked_in`, completed after `completed`, and no-show after `no_show`.

## OQ-12 — Missing tables for reset tokens, sessions and email delivery

**Status: decided 2026-10-29 for F-02.** Add database-backed `Session` and
`PasswordResetToken` records. Sessions use opaque hashed tokens in secure HTTP-only cookies;
reset tokens are opaque, hashed, single-use, and expiring. Notification delivery remains deferred
to `F-14`.

**Problem:** Forgot/reset password is specified but there is no token table; session strategy is
undecided with no store; notifications have no delivery log, so failures and duplicates are invisible
and retry is undefined.
**Affects:** `F-02` (`FR-AUTH-05`), `F-14` (`FR-NOTIF-05`)
**Decision needed:** closed for authentication; `NotificationLog` remains an `F-14` decision.

**Status: decided 2026-12-25 for F-14 (user).** No `NotificationLog` table. A nullable
`Appointment.reminder_sent_at` is claimed by one guarded update before a reminder is sent, so a repeated or
overlapping job run never sends twice (`FR-NOTIF-04`). Failed sends are written to the server log
(`FR-NOTIF-05`). Nothing is retried beyond the reminder job's next tick, and a subscription the push service
reports as gone is deleted (`FR-NOTIF-10`). OQ-12 is closed.

## OQ-13 — Queue ordering has no tie-break and no concurrency guard

**Problem:** `original_position` / `current_position` are plain ints. Nothing defines the order when two
tickets share an issue timestamp, and nothing prevents two staff members calling next — or an override
racing a call-next — from producing duplicate or skipped positions.
**Affects:** `F-08` (distance-to-turn), `F-09` (`FR-MASTER-06`), `F-10` (`FR-OVR-02`)
**Status: partially decided 2026-12-13.** F-08 live reads order active tickets by
`current_position`, then `created_at`, then `ticket_id`. Mutation ordering and concurrency safety
for call-next and emergency overrides remain open.

**Status: decided 2026-12-21 for call-next.** Call-next picks the first `waiting` or `called` ticket in
the same order. It runs in one transaction under the doctor-day advisory lock that booking, check-in and
walk-in registration also take, and the request names the ticket the caller sees in consultation
(`expected_current_ticket_id`). If that is no longer the in-progress ticket the request returns `409` and
changes nothing, so simultaneous presses advance exactly one ticket. Positions are not rewritten.
Emergency overrides (`F-10`) must take the same lock; their ordering rule stays with `F-10`.

**Status: decided 2026-12-21 for emergency overrides.** An override moves a `waiting` or `called` ticket
ahead of every ordinary waiting ticket and behind emergencies already waiting. It runs under the same
doctor-day lock and renumbers the waiting tickets' `current_position` consecutively from the in-progress
ticket's position + 1 (1 if nobody is in consultation); `original_position` never changes. The request
names the waiting order its preview showed; if that changed, it returns `409` with a fresh preview. There
is no undo. OQ-13 is closed.

## OQ-14 — No timezone policy

**Problem:** `QueueTicket.queue_date` is a `Date` while everything else is `DateTime`, and no timezone is
stated. This makes "within 15 minutes" (`BR-03`), the daily 08:00 reminder (`FR-NOTIF-02`), the AM/PM
boundaries (`OQ-06`) and "per day" for the cap (`BR-01`) all untestable.
**Affects:** `F-05`, `F-07`, `F-13`, `F-14` · `data-model/_overview.md`
**Decision needed:** declare the operating timezone (expected: `Asia/Kuala_Lumpur`, UTC+8), the storage
convention (UTC in DB, rendered local), and the definition of a "queue day".

**Status: decided 2026-11-21.** The clinic operates in `Asia/Kuala_Lumpur` (UTC+8). Timestamps are
stored in UTC and rendered in local time. A "queue day" is the local calendar day
`[00:00, 24:00)` in that zone. The PM window stays `[12:00, 17:00)` local.

The zone is fixed at UTC+8 with no daylight-saving transitions, so the local↔UTC conversion is a
constant offset. The F-14 reminder job's "08:00" is 08:00 in this zone (00:00 UTC). Any future change of operating zone must revisit the fixed-offset conversion
helpers in `apps/api/src/appointments/routes.ts` before it is trusted.

**Correction 2026-12-22.** `QueueTicket.queue_date` (a `DATE`) holds the clinic-local calendar day, written
as UTC midnight of that day by `queueDateFor()` in `apps/api/src/queue/locks.ts`. Until then the code wrote
local midnight (16:00 UTC the previous day), which a `DATE` stores as the previous day; migration
`20261222000000_queue_date_calendar_day` moved existing rows forward one day.

For `F-05` this makes the check-in window testable. The 15-minute check-in rule (`BR-03`) is
instant arithmetic on a stored `DateTime`, so the zone decision does not change the boundary
result — it fixes how the boundary is expressed and reported.

## OQ-15 — Slot generation and cap scope are unspecified

**Problem:** Nothing defines how `AppointmentType.default_duration_minutes`, the 15/doctor/day cap
(`BR-01`), `TimeBlock` exclusions and overlap prevention combine into bookable slots. Also unresolved:
whether walk-ins (`F-07`), follow-ups (`F-16`) and emergency overrides count toward the cap, and the
maximum follow-up chain depth.
**Affects:** `F-04` (`FR-BOOK-02`…`05`, blocks), `F-07`, `F-16` · `F-13` (cap utilisation)
**Decision needed:** specify the slot grid (slot interval, working hours per doctor, how doctor
availability is stored) and state explicitly which appointment kinds consume the daily cap.
**Status: decided 2026-11-20.** Remove the 15-patient-per-doctor-per-day booking cap from F-04.
No daily-count field or cap check is required. Slots use 30-minute starts from 12:00 through 17:00
local time, with `AppointmentType.default_duration_minutes` determining whether a slot fit ends
before 17:00. Active `TimeBlock` rows and existing non-cancelled/non-no-show appointments exclude
overlapping slots. The OQ-15 follow-up, walk-in, emergency, and follow-up capacity implications are
out of scope unless the removed cap is later reintroduced by a separate decision.
**Follow-up chain depth: decided 2026-12-21 (`F-16`).** Unlimited; each follow-up points to its immediate
parent and a visit may have several.

## OQ-16 — `queue_number` format is unexplained

**Problem:** The example is `B-014`. The `B` prefix, the padding, and whether numbering resets daily or
per doctor are all undefined.
**Affects:** `F-07` (`FR-WALKIN-05`), `F-08`
**Decision needed:** define the format, the per-doctor/per-day scope, the reset cadence and the
uniqueness constraint.

**Status: decided 2026-12-12.** Queue numbers use `B-###`, with three zero-padded digits. Numbering
starts at `B-001` for each doctor and local clinic day and increments by queue-ticket position.
Uniqueness is enforced by `(doctor_id, queue_date, queue_number)`, and allocation is serialized
under the same doctor-day transaction lock.

## OQ-17 — Derived figures have no definitions

**Problem:** Four numbers are displayed to users but no formula exists for any of them. Each needs a
definition, a denominator and a rounding rule, otherwise their tests assert nothing.

| Figure | Shown to | Appears in |
|---|---|---|
| Estimated wait | Patient live view | `F-08` (`FR-QUEUE-03`) |
| Traffic volume | Staff dashboard | `F-13` (`FR-AN-01`) |
| No-show rate | Staff dashboard | `F-13` (`FR-AN-02`) |
| Peak hours (bucketing) | Staff dashboard | `F-13` (`FR-AN-03`) |

**Affects:** `F-08`, `F-13` — both resolved
**Decision needed:** write each formula (e.g. no-show rate = no-shows ÷ booked appointments in range,
walk-ins included or not), state the default date range, and the hour-bucketing rule.
**Status: partially decided 2026-12-13.** For F-08, estimated wait is the sum of
`AppointmentType.default_duration_minutes` for active tickets ahead (`waiting`, `called`, or
`in_progress`), including the full expected duration for a called or in-progress ticket. It is zero
when no tickets are ahead. The F-13 traffic, no-show-rate, and peak-hour definitions remain open.

**Status: decided 2026-12-22 for F-13. OQ-17 is closed.** The dashboard is anchored on one clinic day D
(default: today), its Monday–Sunday week and the 4 weeks ending with that week. Traffic counts visits
(appointments not cancelled, split into online and walk-in). The no-show rate is `no_show ÷ (completed +
checked_in + no_show)` over online appointments, to 1 dp, against a fixed 5% target; walk-ins never count.
Peak hours count arrivals (`coalesce(arrived_at, created_at)`) by weekday and clinic hour 08–16 over the
4 weeks. The dashboard also adds an average wait (`called_at` − arrival, whole minutes), a walk-in baseline
(the mean of the 4 previous same weekdays) and weekly cancellations and reschedules. The full formulas,
including rounding and empty cases, are in `features/F-13-analytics.md` § Definitions. Unattended
bookings reach `no_show` through the `OQ-24` sweep (decided 2026-12-23).
**Amended 2027-01-03:** peak hours, average wait, the flagged-account count and override counts were removed from
the dashboard to simplify it. The other definitions stand.

## OQ-18 — Realtime transport is undecided

**Problem:** `NFR-RT-01` requires the live queue and Master View to "feel live" and leaves polling vs
push to the implementer, but no transport, update budget, auth model or contract for the channel is
specified — so the requirement cannot be tested.
**Affects:** `F-08` (`FR-QUEUE-04`, `FR-MASTER-04`), `F-09` · `requirements/non-functional.md`
(`NFR-RT-02` is now defined for F-08; the F-09 budget remains open)
**Decision needed:** choose the mechanism (poll interval / SSE / WebSocket), define the maximum
acceptable propagation delay, and specify authentication and scoping for the channel.
**Status: partially decided 2026-12-13.** F-08 uses an authenticated patient read endpoint polled
every 5 seconds, scoped to the caller's ticket, doctor, and current clinic-local day. Queue changes
must appear in the patient view within 10 seconds (`NFR-RT-02`). F-09 transport/auth and its
propagation budget remain open.

**Status: decided 2026-12-21 for F-09.** Master View is an admin-only endpoint polled every 5 seconds,
paused while the tab is hidden. The same 10-second budget applies. A call-next response carries the
doctor's updated queue, so the admin who pressed sees the change at once.

## OQ-19 — API conventions omitted and several required endpoints are missing

**Problem:** No error envelope, status-code mapping, pagination, rate limiting or versioning is
specified. Separately, the UI needs endpoints that do not exist in the spec:

| Missing route | Wanted by |
|---|---|
| Reference data: appointment types, doctors, cancellation reasons | `F-04`, `F-06` |
| Patient's own records ("view records" capability) | `F-02` (`FR-AUTH-08`) |
| Emergency-override **impact preview** (promised in the workflow, no route) | `F-10` (`FR-OVR-03`) |
| Slot availability query | `F-04` (`FR-BOOK-09`) |
| Logout / session invalidation | `F-02` |
**Status: decided 2026-11-20 for F-04.** F-04 adds `GET /appointments/availability`,
`GET /appointment-types`, and `GET /doctors`. It also uses the existing `GET /appointments` and
`POST /appointments` routes. Reference routes are authenticated and read-only. JSON errors use
the existing repository convention `{ "error": "message" }` for F-04; broader pagination,
rate-limit, versioning, and the remaining missing-route decisions stay open.

**Status: decided (partial) 2026-11-22.** Adds authenticated read-only `GET /cancellation-reasons`
(returning `is_active AND NOT is_system` reasons), seeded alongside appointment types.

**Status: decided (partial) 2026-11-22.** F-12 adds `GET /auth/me` returning the current actor's
`{ id, role }` so the client can gate admin-only actions; identity/ownership enforcement stays
server-side (`BR-07`). The patient's own records route remains open.

**Status: decided (partial) 2026-12-21.** The patient's own records are read through
`GET /patients/me/records` (`F-02`, `FR-AUTH-08`), patient only; contract in `api/auth.md`.

**Status: decided (partial) 2026-12-21.** The emergency-override impact preview is
`GET /queue/emergency-override/preview?ticket_id=` (`F-10`, `FR-OVR-03`), admin only and read-only;
contract in `api/walkin-queue.md`.

## OQ-20 — OCR provider, upload limits and PII retention

**Problem:** `POST /walkin/ocr` is specified with no provider (`D-05`), no request format (multipart?),
no size/type limits, no timeout or failure contract, and no retention rule for scanned ID images.
Patient ID documents are sensitive personal data under Malaysia's PDPA.
**Affects:** `F-07` (`FR-WALKIN-01`), `F-14` · `requirements/non-functional.md` (`NFR-SEC-05`)
**Decision needed:** choose the provider and where it runs, define accepted formats and size caps, state
whether images are stored at all (recommended: process in memory, never persist), and define the
failure → manual-fallback contract.

**Status: decided 2026-12-12.** OCR uses Tesseract.js inside the API process. The multipart image
field is `image`, accepts JPEG/PNG, and is limited to 5 MiB. Images are held in memory only, are
never written to storage or database fields, and OCR extracts MyKad identity fields only. OCR
failure or provider timeout returns a manual-fallback response and leaves registration available
through `/walkin/register`.

## OQ-21 — Access-scope ambiguities

**Problem:** Several capabilities have no named role:

| Capability | Ambiguity |
|---|---|
| Check-in | Patient self-service or staff-only? (`FR-CHKIN-01` / `FR-CHKIN-06`) |
| Analytics viewing | `dental_assistant` or `admin` only? (`FR-AN-08`) |
| Suspension / reinstatement | Any `dental_assistant` or `admin` only? (`FR-MOD-03`) |
| Audit-log reading | Spec says "staff/admin"; does that include assistants? (`FR-AUDIT-06`) |

**Affects:** `F-05`, `F-12`, `F-13`, `F-15` · `index/roles-and-rbac.md`
**Status: partially decided 2026-11-22.** For `F-12`, suspension and reinstatement are **admin only**
(`BR-07`); the pending (`/accounts/flagged`) and suspended (`/accounts/suspended`) review lists stay
readable by any staff member. Check-in (`F-05`), analytics (`F-13`) and audit-log reading (`F-15`)
remain open and are pinned when those features are delivered.

**Status: partly decided 2026-11-21 — check-in only.** Check-in may be performed by the owning
patient (self-service) or by any active staff member (`dental_assistant`, `admin`); see
`index/roles-and-rbac.md`. The analytics, suspension/reinstatement and audit-log-reading rows of
this question remain open and are owned by `F-13`, `F-12` and `F-15` respectively.

**Status: closed 2026-12-17 by `OQ-26`.** The dental assistant role no longer exists, so analytics,
audit-log reading and the compliance review lists are all admin only. This supersedes the
staff-readable review lists and the `dental_assistant` mention above.

## OQ-22 — No measurable non-functional targets

**Status: decided 2026-10-29 for F-02.** Passwords use Argon2id with a minimum length of 12
characters. Authentication returns generic failures, applies a 15-minute per-account/IP failed
login block after five failures, and uses server-side database sessions. Remaining NFR targets stay
open for the features that need them.

**Status: audit retention decided 2026-12-21 (`F-15`).** Audit entries are kept indefinitely and never
purged; revisit only if table size becomes a problem. The other NFR targets remain open.

**Status: personal data retention decided 2027-01-01 (`F-24`).** Admins review patients with no visit or sign-in for
24 months; nobody is deleted automatically. Ended sessions, used reset tokens and old login attempts are deleted
hourly, and audit IP addresses are cleared after 24 months. How long the law requires dental records to be kept is
for the clinic to confirm.

**Status: analytics bound decided 2026-12-22 (`F-13`).** `GET /analytics/dashboard` runs aggregate queries
only, in parallel, never loads per-patient rows, and bounds every query (28-day window, 4 baseline days).
There is no caching. No latency number is set; `NFR-PERF-01`
stays open.

**Problem:** The spec states five qualitative constraints (`NFR-RT-01`, `NFR-AUTO-01`, `NFR-AUD-01`,
`NFR-RBAC-01`, `NFR-UX-01`) but no numbers: no latency, capacity, availability, security policy
(password rules, hashing algorithm, session strategy, rate limits), privacy/retention, accessibility or
backup target. "Tested" therefore has no acceptance bar.
**Affects:** every feature · `requirements/non-functional.md`
**Decision needed:** fill in the missing `NFR-*` rows listed in `requirements/non-functional.md`.

## OQ-23 — `checkin_method = qr` has no corresponding feature

**Problem:** `QueueTicket.checkin_method` includes `qr`, but **no QR code generation, display or scan
flow is described anywhere** in the spec — not in the patient journey, the assistant journey or the API
surface.
**Affects:** `F-07` (enum value), `F-02`, `index/glossary.md`
**Decision needed:** either specify the QR flow (issue, render, scan, verify, expiry) or drop `qr` from
the enum.

**Status: decided 2026-12-12.** Drop `qr` from `QueueTicket.checkin_method`. Supported values are
`ocr` and `manual`; QR issuance/scanning is out of scope for F-07.

## OQ-24 — Nobody owns the `no_show` sweep for unattended appointments

**Problem:** `FR-CHKIN-02` only sets `no_show` when a patient or staff member *attempts* a check-in
after the window has passed. An appointment that nobody checks in at all stays `confirmed` forever,
so it still appears as an expected arrival in the staff appointment list, it is never counted as a
no-show by the analytics no-show rate (`OQ-17`), and it occupies a slot in Master View (`F-09`).
Resolving this needs a scheduled job, and the codebase has no scheduler of any kind.

**Affects:** `F-05` (lazy `no_show` transition), `F-09` (Master View), `F-13` (no-show rate)
**Decision needed:** decide whether a sweep exists, who runs it, and at what point after the window
an unattended appointment is marked as a no-show. The natural owner is `F-14`, which already
requires cron infrastructure for the daily 08:00 reminder (`FR-NOTIF-02`).

**Status: open.** `F-05` proceeds with the lazy transition documented in
`features/F-05-checkin-and-late-handling.md`. This entry records the gap so it is not mistaken for
a solved requirement.

**Status: decided 2026-12-23 (user). OQ-24 is closed.** A booked appointment whose patient never checks
in becomes a `no_show`. The moment is the same one the lazy path uses: when the check-in window ends,
15 minutes after the scheduled time (`BR-03`). The API runs the sweep itself: once at startup, then
every minute, using the clinic clock. In one guarded statement it moves every `pending` or
`confirmed` appointment whose window has ended to `no_show`. Each move is audited as
`appointment.no_show` by `system`. A check-in that races the sweep is settled by the same status
guard, so exactly one of them wins. The lazy transition on a late check-in attempt stays, for the
minute between sweeps. The sweep does not flag accounts; no-shows remain review signals (`F-19`). It
does not wait for `F-14`.

## OQ-25 — Declining a reschedule cancels a `no_show` appointment

**Problem:** `FR-CHKIN-03` requires declining a reschedule to cancel the appointment, but `FR-RESCH-07`
refuses cancelling an already-terminal appointment, and `no_show` is terminal. The two features
appeared to conflict.
**Affects:** `F-05` (`FR-CHKIN-03`) · `F-06` (`FR-RESCH-07`)
**Status: decided 2026-11-22.** Cancelling a `no_show` appointment is the only permitted terminal
transition, used exclusively by the decline-reschedule path. It uses the seeded system cancellation
reason (`reason_id ...0099`, `is_system = true`) and audits with `details.path = "decline_reschedule"`.
All other cancels remain refused on `no_show`.

**Status: reversed 2026-12-23 (user).** A missed visit stays a `no_show`, so it counts as one everywhere
(the analytics no-show rate, account review). Cancelling a `no_show` is now refused like any other terminal
status (`409 Appointment is already no show`), and the missed-check-in prompt offers only **Book a new
time**. Cancellations made through the old decline path before this date remain in the data, and `F-19`
still classifies them as no-shows by time.

## OQ-26 — Which login roles exist

**Problem:** Dental assistant and admin were separate staff roles with overlapping permissions.
**Affects:** `F-03`, `F-11`, `F-12`, `F-13`, `F-15`, `F-17` · `index/roles-and-rbac.md`
**Status: decided 2026-12-17.** Only **Patient** and **Admin** exist. Everything a dental assistant
could do belongs to the admin, and patient permissions are unchanged. Migration
`20261217000000_remove_dental_assistant_role` turns existing assistant accounts into admins, keeps
`is_active` as it was, and deletes the unused staff placeholder from `OQ-02`. The `Staff` table, the
`/staff` pages and `POST /auth/staff/create` keep their names.

---

# D-NN — Pending engineering/stack decisions

These block `F-01` (scaffold). Everything else can proceed once these are answered.

| ID | Decision | Options | Why it matters |
|---|---|---|---|
| `D-01` | Frontend framework/approach for the patient portal and staff dashboard | **Decided 2026-10-29:** Next.js 14+ App Router with TailwindCSS. | Determines the whole UI codebase; patient surface must be mobile-friendly with no install (`NFR-UX-02`) |
| `D-02` | Repository layout | **Decided 2026-10-29:** decoupled `apps/api` + `apps/web` workspace. | Determines build, test and deployment wiring for every later feature |
| `D-03` | Test framework and tooling | **Decided 2026-10-29:** Cypress for E2E/smoke validation; no unit framework is added until required by a feature. | Every feature's Test plan assumes a runner exists; `NFR-TEST-01` depends on it |
| `D-04` | Deployment target and CI | **Decided 2026-10-29:** NeonDB for PostgreSQL, Vercel for the web app, Render for the API, and release-time Prisma migrations; CI will run npm checks and Cypress against configured environments. | `F-01` (`FR-SCAF-04`), and how "tested" is enforced before a commit or deploy |
| `D-05` | OCR provider | **Decided 2026-12-12: Tesseract.js runs in the API process; images stay in memory.** | Blocks `F-07`; also a privacy question (`OQ-20`, `NFR-SEC-05`) |
| `D-06` | Notification channel and integration | **Decided 2026-12-23 (user): Web Push.** The API sends browser push messages with the open-source `web-push` library and a self-generated VAPID key pair; no paid provider. The private key stays in API environment variables. Sending goes through a channel-agnostic `NotificationService`, so other channels can be added later as adapters. Replaces the earlier Resend email plan. Open consequences: `OQ-28` (decided 2026-12-25: an SMTP email adapter is added for password-reset links only). | Blocks `F-14`; must never commit secrets (`FR-SCAF-02`) |

---

## OQ-27 — May an admin read the live queue position?

**Problem:** the matrix in `index/roles-and-rbac.md` allows admins on `GET /queue/live/:doctor_id`, but the
route refuses them with `403`, and `queue-live.integration.test.ts` expects that. The route only returns
the signed-in patient's own ticket.
**Affects:** `F-08` · `F-03` (route access tests) · `F-09`

**Status: decided 2026-12-21.** Patient only. The matrix is corrected; admins get their queue view in
`F-09` (Master View).

---

## OQ-28 — Gaps left by Web Push as the only notification channel

**Problem:** `D-06` picks Web Push. It needs the patient to allow notifications in a browser, so some
patients and some messages are not covered:
1. **No subscription.** A patient who never allowed notifications, or a walk-in patient with no portal
   account, receives nothing. `NFR-AUTO-01` is met for subscribed patients only.
2. **iPhone needs an install.** iOS Safari delivers web push only when the portal is added to the home
   screen as a web app. `NFR-UX-02` says "no app install". Android and desktop browsers need no install.
3. **Messages that cannot go by push.** A password-reset link (`FR-AUTH-05`) goes to a signed-out user
   who may have no subscribed device, and the first password for a new admin (`F-03`) has no channel.
4. **Delivery log.** `NotificationLog` is still undecided (`OQ-12`).

**Affects:** `F-14` · `F-02` (`FR-AUTH-05`) · `F-03` · `requirements/non-functional.md` (`NFR-AUTO-01`,
`NFR-UX-02`)
**Decision needed:** what the portal shows a patient without a subscription (for example an in-app
banner asking them to enable notifications), whether the iPhone home-screen step is accepted as an
exception to `NFR-UX-02`, and how password reset is delivered (for example a later email adapter, or
staff-assisted reset).

**Status: decided 2026-12-25 (user).**
1. The patient portal shows a banner asking a signed-in patient with no subscription on that device to turn on
   notifications (`FR-NOTIF-12`). A patient who never does, and a walk-in with no portal account, receive
   nothing; `NFR-AUTO-01` covers subscribed patients.
2. On an iPhone or iPad not running the portal from the home screen, the banner first explains how to add it
   to the home screen (`FR-NOTIF-13`). This is accepted as the one exception to `NFR-UX-02`.
3. Password-reset links go by **email**, through a second `NotificationService` adapter (SMTP via
   `nodemailer`, for example a Gmail app password) (`FR-NOTIF-14`). Email is used for nothing else. A new
   admin's first password is still shared in person by the admin who adds them (`F-03`); passwords are never
   emailed.
4. `OQ-12` decided the same day: no `NotificationLog`.

## OQ-29 — May an outside AI service receive real patients' attendance facts?

**Problem:** `F-20` sends a patient's attendance counts and event timings to an outside AI service. They carry
no identity (`FR-AIR-06`), but they still describe a real clinic patient. Free tiers may keep what they receive
or use it to improve their products, and their limits and terms change.
**Affects:** `F-20`
**Status: open.** Before the AI summary is turned on with real patients: the clinic approves it, the chosen
service's data terms are read and recorded here, and the privacy notice is checked. Building it, and a demo with
made-up patients, can go ahead.

**2027-01-01:** the privacy notice names the service and its country, and nothing is sent for a patient who has
not agreed to AI summaries (`F-21`). The clinic's approval and the record of the service's data terms are still
needed; see `compliance/pdpa.md` section 3.

---

## Resolving an entry

1. Decide, then **edit this file**: change `Status: open` to `Status: decided`, write the answer inline
   and date it.
2. Propagate per the touch-list in `.clinerules`: update the owning feature file, and the `api/` or
   `data-model/` file it cites.
3. Update the affected rows in `traceability.md`.
4. If the decision adds a new document, link it from `docs/SPEC.md`.