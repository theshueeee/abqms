import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import { AppointmentStatus, StaffRole, SuspensionOutcome } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/db";
import { hashPassword } from "../src/auth/security";

// F-19 suspension mediation portal. Runs on its own (see package.json): the
// tab counts cover every patient in the database, so they are read as deltas.

const marker = `mediation-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
const NOW = new Date("2030-06-01T02:00:00.000Z"); // 10:00 Asia/Kuala_Lumpur
const DAY = 24 * 60 * 60 * 1000;
const MIN = 60 * 1000;
const TYPE_ID = "10000000-0000-4000-8000-000000000001";
const DOCTOR_ID = "20000000-0000-4000-8000-000000000001";

let server: Server;
let baseUrl: string;
let adminCookie: string;
let adminId: string;
let reasonId: string;
let reasonText: string;

type Json = Record<string, any>;

async function call(path: string, init: { method?: string; cookie?: string; body?: unknown } = {}) {
  const response = await fetch(`${baseUrl}/api${path}`, {
    method: init.method ?? "GET",
    headers: { "content-type": "application/json", ...(init.cookie ? { cookie: init.cookie } : {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  return { status: response.status, body: (await response.json().catch(() => ({}))) as Json };
}

async function login(email: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, `expected a session cookie for ${email}`);
  return cookie;
}

let patientSeq = 0;
async function createPatient(
  name: string,
  status: "active" | "flagged" | "suspended" = "active",
  ic: string | null = null,
): Promise<{ id: string; email: string }> {
  patientSeq += 1;
  const email = `${marker}-p${patientSeq}@example.com`;
  const patient = await prisma.patient.create({
    data: {
      full_name: `${name} ${marker}`,
      email,
      phone_number: "+60 12-345 6789",
      password_hash: await hashPassword(password),
      date_of_birth: new Date("1990-01-01"),
      account_status: status,
      last_known_id_number: ic,
    },
  });
  if (status !== "active") {
    await prisma.suspensionRecord.create({
      data: {
        patient_id: patient.patient_id,
        flagging_reason: "BR-02 reschedule limit exceeded",
        triggered_by: "system",
        outcome: status === "flagged" ? SuspensionOutcome.pending : SuspensionOutcome.suspended,
        flagged_at: new Date(NOW.getTime() - 5 * DAY),
        ...(status === "suspended"
          ? { reviewed_at: new Date(NOW.getTime() - 4 * DAY), reviewed_by_staff_id: adminId, admin_notes: "legacy review" }
          : {}),
      },
    });
  }
  return { id: patient.patient_id, email };
}

async function createVisit(patientId: string, scheduled: Date, status: AppointmentStatus, cancelledAt?: Date | null) {
  return prisma.appointment.create({
    data: {
      patient_id: patientId,
      appointment_type_id: TYPE_ID,
      doctor_id: DOCTOR_ID,
      scheduled_datetime: scheduled,
      booking_channel: "online",
      status,
      ...(status === AppointmentStatus.cancelled
        ? { cancellation_reason_id: reasonId, cancelled_by_patient_id: patientId, cancelled_at: cancelledAt ?? null }
        : {}),
    },
  });
}

async function addLateCancellations(patientId: string, count: number) {
  for (let index = 0; index < count; index += 1) {
    const slot = new Date(NOW.getTime() - (index + 2) * DAY);
    await createVisit(patientId, slot, AppointmentStatus.cancelled, new Date(slot.getTime() - 15 * MIN));
  }
}

async function addReschedules(patientId: string, count: number) {
  const visit = await createVisit(patientId, new Date(NOW.getTime() + 10 * DAY), AppointmentStatus.confirmed);
  for (let index = 0; index < count; index += 1) {
    await prisma.rescheduleLog.create({
      data: {
        appointment_id: visit.appointment_id,
        patient_id: patientId,
        old_scheduled_datetime: new Date(NOW.getTime() + 9 * DAY),
        new_scheduled_datetime: new Date(NOW.getTime() + 10 * DAY),
        reason: "patient request",
        rescheduled_at: new Date(NOW.getTime() - (index + 1) * DAY),
      },
    });
  }
}

async function review(query = ""): Promise<Json> {
  const response = await call(`/accounts/review${query}`, { cookie: adminCookie });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body;
}

async function mine(query: string): Promise<Json[]> {
  const params = new URLSearchParams(query);
  params.set("q", marker);
  return (await review(`?${params}`)).items;
}

before(async () => {
  process.env.CLINIC_MOCK_NOW = NOW.toISOString();
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;

  const adminEmail = `${marker}-admin@example.com`;
  const admin = await prisma.staff.create({
    data: {
      full_name: `Mediation Admin ${marker}`,
      email: adminEmail,
      phone_number: "0123456789",
      role: StaffRole.admin,
      password_hash: await hashPassword(password),
    },
  });
  adminId = admin.staff_id;
  adminCookie = await login(adminEmail);
  const reason = await prisma.cancellationReason.findFirstOrThrow({ where: { is_active: true, is_system: false } });
  reasonId = reason.reason_id;
  reasonText = reason.reason_text;
});

after(async () => {
  const patients = await prisma.patient.findMany({ where: { email: { startsWith: marker } }, select: { patient_id: true } });
  const ids = patients.map((patient) => patient.patient_id);
  await prisma.moderationAction.deleteMany({ where: { patient_id: { in: ids } } });
  await prisma.rescheduleLog.deleteMany({ where: { patient_id: { in: ids } } });
  await prisma.queueTicket.deleteMany({ where: { patient_id: { in: ids } } });
  await prisma.appointment.deleteMany({ where: { patient_id: { in: ids } } });
  await prisma.session.deleteMany({ where: { OR: [{ patient_id: { in: ids } }, { staff_id: adminId }] } });
  await prisma.patient.deleteMany({ where: { patient_id: { in: ids } } });
  await prisma.auditLog.deleteMany({ where: { user_id: adminId } });
  await prisma.staff.deleteMany({ where: { staff_id: adminId } });
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await prisma.$disconnect();
});

test("FR-MED-01: a patient session gets 403 from every mediation route", async () => {
  const patient = await createPatient("Forbidden");
  const cookie = await login(patient.email);
  assert.equal((await call("/accounts/review", { cookie })).status, 403);
  assert.equal((await call(`/accounts/${patient.id}/timeline`, { cookie })).status, 403);
  for (const path of ["suspend", "reinstate"]) {
    const response = await call(`/accounts/${patient.id}/${path}`, { method: "PATCH", cookie, body: {} });
    assert.equal(response.status, 403);
  }
  assert.equal((await call("/accounts/review")).status, 401);
});

test("FR-MED-02..06: tabs, counts, search, IC and signals", async () => {
  const before = (await review()).counts;
  const delta = await createPatient("Susp Delta", "suspended", "951122-08-5431");
  const echo = await createPatient("Susp Echo", "suspended");
  const counts = (await review()).counts;
  assert.deepEqual(Object.keys(counts).sort(), ["suggested", "suspended"]);
  assert.deepEqual([counts.suggested - before.suggested, counts.suspended - before.suspended], [0, 2]);

  // IC search within the active tab, with or without dashes. No tab means Suggested.
  const ids = (body: Json) => body.items.map((row: Json) => row.patient.patient_id);
  assert.ok(ids(await review("?status=suspended&q=95112208")).includes(delta.id));
  assert.equal(ids(await review("?q=95112208")).includes(delta.id), false);

  const row = (await mine("status=suspended")).find((entry) => entry.patient.patient_id === echo.id)!;
  assert.equal(row.patient.ic_number, null);
  assert.equal("password_hash" in row.patient, false);
  assert.equal(row.review_status, "suspended");
  assert.equal(row.last_action.label, `Suspended by Mediation Admin ${marker}`);

  // 4 late cancellations and 2 reschedules → late cancellations win.
  await addLateCancellations(echo.id, 4);
  await addReschedules(echo.id, 2);
  // A cancellation two days ahead and one older than 90 days do not count.
  await createVisit(echo.id, new Date(NOW.getTime() - 3 * DAY), AppointmentStatus.cancelled, new Date(NOW.getTime() - 5 * DAY));
  const oldSlot = new Date(NOW.getTime() - 120 * DAY);
  await createVisit(echo.id, oldSlot, AppointmentStatus.cancelled, new Date(oldSlot.getTime() - MIN));
  const counted = (await mine("status=suspended")).find((entry) => entry.patient.patient_id === echo.id)!;
  assert.deepEqual(counted.signals, { late_cancellations: 4, no_shows: 0, reschedules: 2, strongest: "late_cancellations", window_days: 90 });

  for (const query of ["status=all", "status=flagged", "status=warned", "q=a", "page=0"]) {
    assert.equal((await call(`/accounts/review?${query}`, { cookie: adminCookie })).status, 400, query);
  }
});

test("FR-MED-05: 10 suspended accounts per page, newest activity first", async () => {
  const pageMarker = `${marker}-page`;
  for (let index = 0; index < 12; index += 1) {
    const patient = await createPatient(`Pager ${String(index).padStart(2, "0")} ${pageMarker}`, "suspended");
    await prisma.suspensionRecord.updateMany({
      where: { patient_id: patient.id },
      data: { reviewed_at: new Date(NOW.getTime() - (index + 1) * 60 * MIN) },
    });
  }
  const first = await review(`?status=suspended&q=${encodeURIComponent(pageMarker)}`);
  assert.deepEqual([first.total, first.page_size, first.items.length], [12, 10, 10]);
  assert.match(first.items[0].patient.full_name, /^Pager 00/);
  assert.match(first.items[9].patient.full_name, /^Pager 09/);
  const second = await review(`?status=suspended&q=${encodeURIComponent(pageMarker)}&page=2`);
  assert.equal(second.items.length, 2);
  assert.match(second.items[1].patient.full_name, /^Pager 11/);
});

test("FR-MED-07/08: the timeline lists moderation and behaviour events newest first", async () => {
  const patient = await createPatient("Timeline Khairul", "suspended", "880214-10-5345");
  // Acceptance 6: a 15:00 slot cancelled at 14:45 the same day.
  const slot = new Date(NOW.getTime() - 2 * DAY + 5 * 60 * MIN); // 15:00 local, two days ago
  await createVisit(patient.id, slot, AppointmentStatus.cancelled, new Date(slot.getTime() - 15 * MIN));
  await createVisit(patient.id, new Date(NOW.getTime() - 3 * DAY), AppointmentStatus.no_show);
  await addReschedules(patient.id, 1);
  await createVisit(patient.id, new Date(NOW.getTime() - 200 * DAY), AppointmentStatus.no_show);

  const response = await call(`/accounts/${patient.id}/timeline`, { cookie: adminCookie });
  assert.equal(response.status, 200);
  const { patient: summary, review_status, events } = response.body;
  assert.equal(review_status, "suspended");
  assert.deepEqual(Object.keys(summary).sort(), ["account_status", "email", "full_name", "ic_number", "patient_id", "phone_number"]);
  assert.equal(summary.ic_number, "880214-10-5345");

  const types = events.map((event: Json) => event.type);
  assert.deepEqual(types, ["reschedule", "late_cancellation", "no_show", "suspended", "flagged"]);
  const times = events.map((event: Json) => Date.parse(event.at));
  assert.deepEqual(times, [...times].sort((a, b) => b - a));

  const late = events[1];
  assert.equal(late.source, "Late Cancellation");
  assert.equal(late.details.minutes_before, 15);
  assert.equal(late.details.reason_text, reasonText);
  assert.equal(late.details.doctor, "General Clinic Doctor");
  assert.match(late.title, / - General Clinic Doctor$/);

  // A pre-F-19 review falls back to the record's review fields.
  assert.equal(events[3].source, `Mediation Admin ${marker}`);
  assert.equal(JSON.stringify(events).includes("legacy review"), false, "old notes are not shown");
  assert.equal(events[4].title, "Flagged automatically");
  assert.equal(events[4].details.reason, "BR-02 reschedule limit exceeded");
  assert.equal(JSON.stringify(response.body).includes("password_hash"), false);

  assert.equal((await call("/accounts/00000000-0000-4000-8000-000000000000/timeline", { cookie: adminCookie })).status, 404);
  assert.equal((await call("/accounts/not-a-uuid/timeline", { cookie: adminCookie })).status, 400);
});

async function action(patientId: string, path: string, body: Json) {
  return call(`/accounts/${patientId}/${path}`, { method: "PATCH", cookie: adminCookie, body });
}

test("FR-MED-16: a suggested account is suspended, unsuspended, and returns only after a new incident", async () => {
  const patient = await createPatient("Suspend Target");
  await addNoShows(patient.id, 3);
  await addLateCancellations(patient.id, 1);
  assert.ok((await suggestedIds()).includes(patient.id));

  const suspended = await action(patient.id, "suspend", { expected_status: "active" });
  assert.equal(suspended.status, 200, JSON.stringify(suspended.body));
  assert.equal(suspended.body.action, "suspended");
  const reason = "3 no-shows, 1 late cancellation in 90 days";
  let stored = await prisma.patient.findUniqueOrThrow({ where: { patient_id: patient.id } });
  assert.deepEqual([stored.account_status, stored.suspension_reason], ["suspended", reason]);
  assert.equal((await suggestedIds()).includes(patient.id), false);
  const row = (await mine("status=suspended")).find((entry) => entry.patient.patient_id === patient.id)!;
  assert.equal(row.last_action.label, `Suspended by Mediation Admin ${marker}`);
  // Nothing was flagged, so the timeline does not say so.
  const moderation = async () => (await timelineOf(patient.id)).events.map((event: Json) => event.type).filter((type: string) => !/no_show|late/.test(type));
  assert.deepEqual(await moderation(), ["suspended"]);
  const again = await action(patient.id, "suspend", {});
  assert.deepEqual([again.status, again.body.error], [409, "Account is already suspended"]);

  // Same mocked instant: the last action still sorts last.
  const reinstated = await action(patient.id, "reinstate", { expected_status: "suspended" });
  assert.equal(reinstated.status, 200, JSON.stringify(reinstated.body));
  assert.equal(reinstated.body.action, "reinstated");
  stored = await prisma.patient.findUniqueOrThrow({ where: { patient_id: patient.id } });
  assert.deepEqual([stored.account_status, stored.suspension_reason], ["active", null]);
  assert.deepEqual(await moderation(), ["reinstated", "suspended"]);
  await login(patient.email);

  assert.equal((await suggestedIds()).includes(patient.id), false, "already reviewed");
  const early = await action(patient.id, "suspend", {});
  assert.deepEqual([early.status, early.body.error], [409, "Account is not suggested for review"]);
  await createVisit(patient.id, NOW, AppointmentStatus.no_show);
  assert.ok((await suggestedIds()).includes(patient.id));
});

test("only a suggested account can be suspended, and only a suspended one unsuspended", async () => {
  const patient = await createPatient("Quiet");
  await addNoShows(patient.id, 1);
  const suspended = await action(patient.id, "suspend", {});
  assert.deepEqual([suspended.status, suspended.body.error], [409, "Account is not suggested for review"]);
  const reinstated = await action(patient.id, "reinstate", {});
  assert.deepEqual([reinstated.status, reinstated.body.error], [409, "Account is not suspended"]);
  assert.equal(await prisma.moderationAction.count({ where: { patient_id: patient.id } }), 0);
});

test("the flag, warn, keep-suspended and dismiss routes are gone", async () => {
  const patient = await createPatient("Gone", "suspended");
  for (const path of ["flag", "warn", "keep-suspended", "dismiss-suggestion"]) {
    assert.equal((await action(patient.id, path, { reason: "x", admin_notes: "x" })).status, 404, path);
  }
});

test("an account flagged before the change follows the normal rules, and suspending closes its flag", async () => {
  const quiet = await createPatient("Old Flag Quiet", "flagged");
  const patient = await createPatient("Old Flag", "flagged");
  await addNoShows(patient.id, 2);
  const row = (await mine("status=suggested")).find((entry) => entry.patient.patient_id === patient.id)!;
  assert.equal(row.review_status, "active");
  assert.equal((await suggestedIds()).includes(quiet.id), false);

  assert.equal((await action(patient.id, "suspend", { expected_status: "flagged" })).status, 200);
  assert.equal(await prisma.suspensionRecord.count({ where: { patient_id: patient.id, outcome: SuspensionOutcome.pending } }), 0);
  assert.ok((await timelineOf(patient.id)).events.some((event: Json) => event.title === "Flagged automatically"), "history is kept");
  assert.equal((await action(patient.id, "reinstate", {})).status, 200);
  assert.equal(await prisma.suspensionRecord.count({ where: { patient_id: patient.id, outcome: SuspensionOutcome.suspended } }), 0);
});

test("FR-MED-17: two admins suspending at once — exactly one succeeds", async () => {
  const patient = await createPatient("Race Target");
  await addNoShows(patient.id, 3);
  const results = await Promise.all([1, 2].map(() => action(patient.id, "suspend", { expected_status: "active" })));
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
  assert.equal(results.find((result) => result.status === 409)!.body.error, "Account changed. Reload and try again.");
  assert.equal(await prisma.suspensionRecord.count({ where: { patient_id: patient.id } }), 1);
});

test("FR-MED-18: patient and staff cancellations set cancelled_at; a no-show can't be cancelled", async () => {
  const patient = await createPatient("Cancel Owner");
  const cookie = await login(patient.email);
  const own = await createVisit(patient.id, new Date(NOW.getTime() + 3 * DAY + 4 * 60 * MIN), AppointmentStatus.confirmed);
  const byStaff = await createVisit(patient.id, new Date(NOW.getTime() + 4 * DAY + 4 * 60 * MIN), AppointmentStatus.confirmed);
  const noShow = await createVisit(patient.id, new Date(NOW.getTime() - DAY), AppointmentStatus.no_show);

  for (const [id, actor] of [[own.appointment_id, cookie], [byStaff.appointment_id, adminCookie]] as const) {
    const response = await call(`/appointments/${id}/cancel`, { method: "PATCH", cookie: actor, body: { cancellation_reason_id: reasonId } });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const stored = await prisma.appointment.findUniqueOrThrow({ where: { appointment_id: id } });
    assert.equal(stored.cancelled_at?.toISOString(), NOW.toISOString());
  }

  // A missed visit stays a no-show (OQ-24, 2026-12-23): the old decline path is refused.
  const refused = await call(`/appointments/${noShow.appointment_id}/cancel`, { method: "PATCH", cookie, body: { cancellation_reason_id: reasonId } });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  const timeline = (await call(`/accounts/${patient.id}/timeline`, { cookie: adminCookie })).body;
  const missed = timeline.events.find((event: Json) => Date.parse(event.details?.scheduled_datetime) === noShow.scheduled_datetime.getTime());
  assert.equal(missed.type, "no_show");
  assert.equal(timeline.events.filter((event: Json) => event.type === "late_cancellation").length, 0);
});

// F-20 part 1: concern levels, and the Suggested tab.

async function addNoShows(patientId: string, count: number, firstDaysAgo = 2) {
  for (let index = 0; index < count; index += 1) {
    await createVisit(patientId, new Date(NOW.getTime() - (index + firstDaysAgo) * DAY), AppointmentStatus.no_show);
  }
}

const suggestedIds = async () => (await mine("status=suggested")).map((row) => row.patient.patient_id);
const timelineOf = async (id: string) => (await call(`/accounts/${id}/timeline`, { cookie: adminCookie })).body;

test("FR-AIR-01/02: Suggested lists active Medium and High patients, High first", async () => {
  const before = (await review()).counts;
  const medium = await createPatient("Suggest Medium");
  await addNoShows(medium.id, 2, 1); // the newest incident of all
  const mixed = await createPatient("Suggest Mixed");
  await addNoShows(mixed.id, 1, 8);
  await addLateCancellations(mixed.id, 2);
  const high = await createPatient("Suggest High", "active", "770707-07-7777");
  await addNoShows(high.id, 3, 5);
  const low = await createPatient("Suggest Low");
  await addNoShows(low.id, 1);
  await addLateCancellations(low.id, 1);
  await addReschedules(low.id, 4);
  const old = await createPatient("Suggest Old");
  await addNoShows(old.id, 3, 91);
  const suspended = await createPatient("Suggest Suspended", "suspended");
  await addNoShows(suspended.id, 3);

  const rows = (await mine("status=suggested")).filter((row) => row.patient.full_name.startsWith("Suggest "));
  assert.deepEqual(rows.map((row) => row.patient.patient_id), [high.id, medium.id, mixed.id]);
  assert.deepEqual(rows.map((row) => row.concern), ["high", "medium", "medium"]);
  assert.equal(rows[0].review_status, "active");
  assert.equal(rows[0].last_action, null);

  const after = (await review()).counts;
  assert.equal(after.suggested - before.suggested, 3);
  const search = await review("?status=suggested&q=770707");
  assert.deepEqual(search.items.map((row: Json) => row.patient.patient_id), [high.id]);

  assert.deepEqual(
    [await timelineOf(high.id), await timelineOf(low.id), await timelineOf(suspended.id)].map(({ concern, suggested }) => ({ concern, suggested })),
    [{ concern: "high", suggested: true }, { concern: "low", suggested: false }, { concern: "high", suggested: false }],
  );
  assert.equal((await timelineOf(high.id)).signals.no_shows, 3);
});

test("FR-AIR-02: Suggested pages 10 at a time", async () => {
  const pageMarker = `${marker}-sugg`;
  for (let index = 0; index < 11; index += 1) {
    const patient = await createPatient(`Suggest Pager ${pageMarker}`);
    await addNoShows(patient.id, 2, 20 + index);
  }
  const query = `?status=suggested&q=${encodeURIComponent(pageMarker)}`;
  const first = await review(query);
  assert.deepEqual([first.total, first.items.length], [11, 10]);
  assert.equal((await review(`${query}&page=2`)).items.length, 1);
});

test("FR-AIR-02: a review made before F-19 also counts as a decision", async () => {
  const patient = await createPatient("Legacy Review");
  await addNoShows(patient.id, 2, 10);
  await prisma.suspensionRecord.create({
    data: {
      patient_id: patient.id, flagging_reason: "Old", triggered_by: "system", outcome: SuspensionOutcome.reinstated,
      flagged_at: new Date(NOW.getTime() - 9 * DAY), reviewed_at: new Date(NOW.getTime() - 8 * DAY), reviewed_by_staff_id: adminId,
    },
  });
  assert.equal((await suggestedIds()).includes(patient.id), false);
});
