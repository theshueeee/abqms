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
  for (const path of ["warn", "keep-suspended", "flag", "dismiss-suggestion"]) {
    const response = await call(`/accounts/${patient.id}/${path}`, { method: "PATCH", cookie, body: { admin_notes: "x", reason: "x" } });
    assert.equal(response.status, 403);
  }
  assert.equal((await call("/accounts/review")).status, 401);
});

test("FR-MED-02..06: tabs, counts, search, IC, signals and the 90-day Warned window", async () => {
  const before = (await review()).counts;

  const flagged = await Promise.all([
    createPatient("Flag Alpha", "flagged", "880214-10-5345"),
    createPatient("Flag Beta", "flagged", null),
    createPatient("Flag Gamma", "flagged", "920518-14-6122"),
  ]);
  await Promise.all([createPatient("Susp Delta", "suspended", "951122-08-5431"), createPatient("Susp Echo", "suspended")]);
  const warned = await createPatient("Warned Fox");
  await prisma.suspensionRecord.create({
    data: {
      patient_id: warned.id,
      flagging_reason: "Staff concern",
      triggered_by: "staff",
      outcome: SuspensionOutcome.warned,
      flagged_at: new Date(NOW.getTime() - 40 * DAY),
      reviewed_at: new Date(NOW.getTime() - 30 * DAY),
      reviewed_by_staff_id: adminId,
    },
  });
  const expired = await createPatient("Warned Old");
  await prisma.suspensionRecord.create({
    data: {
      patient_id: expired.id,
      flagging_reason: "Staff concern",
      triggered_by: "staff",
      outcome: SuspensionOutcome.warned,
      flagged_at: new Date(NOW.getTime() - 100 * DAY),
      reviewed_at: new Date(NOW.getTime() - 91 * DAY),
      reviewed_by_staff_id: adminId,
    },
  });

  // Acceptance 2: All 6, Flagged 3, Suspended 2, Warned 1 (as deltas).
  const counts = (await review()).counts;
  assert.deepEqual(
    { all: counts.all - before.all, flagged: counts.flagged - before.flagged, suspended: counts.suspended - before.suspended, warned: counts.warned - before.warned },
    { all: 6, flagged: 3, suspended: 2, warned: 1 },
  );

  // Acceptance 13: a warning 91 days old is not listed.
  const warnedRows = await mine("status=warned");
  assert.deepEqual(warnedRows.map((row) => row.patient.full_name), [`Warned Fox ${marker}`]);
  assert.equal(warnedRows[0].review_status, "warned");
  assert.equal(warnedRows[0].patient.account_status, "active");

  // Acceptance 3: IC search within the active tab, with or without dashes.
  const byIc = await review("?status=flagged&q=8802");
  assert.ok(byIc.items.some((row: Json) => row.patient.patient_id === flagged[0].id));
  assert.ok(byIc.items.every((row: Json) => row.review_status === "flagged"));
  assert.ok(byIc.items.every((row: Json) => row.patient.full_name.includes("8802") || (row.patient.ic_number ?? "").replace(/-/g, "").includes("8802")));
  assert.equal((await review("?status=suspended&q=880214")).items.some((row: Json) => row.patient.patient_id === flagged[0].id), false);
  assert.ok((await review("?q=88021410")).items.some((row: Json) => row.patient.patient_id === flagged[0].id));

  // Acceptance 4: no IC is null (the page renders "—").
  const beta = (await mine("status=flagged")).find((row) => row.patient.patient_id === flagged[1].id)!;
  assert.equal(beta.patient.ic_number, null);
  assert.equal("password_hash" in beta.patient, false);
  assert.deepEqual(beta.last_action, { label: "System flagged", at: new Date(NOW.getTime() - 5 * DAY).toISOString(), by: null });

  // Acceptance 5: 4 late cancellations and 2 reschedules → late cancellations win.
  await addLateCancellations(flagged[2].id, 4);
  await addReschedules(flagged[2].id, 2);
  // A cancellation two days ahead (acceptance 7) and one older than 90 days do not count.
  await createVisit(flagged[2].id, new Date(NOW.getTime() - 3 * DAY), AppointmentStatus.cancelled, new Date(NOW.getTime() - 5 * DAY));
  const oldSlot = new Date(NOW.getTime() - 120 * DAY);
  await createVisit(flagged[2].id, oldSlot, AppointmentStatus.cancelled, new Date(oldSlot.getTime() - MIN));
  const gamma = (await mine("status=flagged")).find((row) => row.patient.patient_id === flagged[2].id)!;
  assert.deepEqual(gamma.signals, { late_cancellations: 4, no_shows: 0, reschedules: 2, strongest: "late_cancellations", window_days: 90 });

  // Bad parameters are refused.
  assert.equal((await call("/accounts/review?status=nope", { cookie: adminCookie })).status, 400);
  assert.equal((await call("/accounts/review?q=a", { cookie: adminCookie })).status, 400);
  assert.equal((await call("/accounts/review?page=0", { cookie: adminCookie })).status, 400);
});

test("FR-MED-05: 10 per page, newest activity first", async () => {
  const pageMarker = `${marker}-page`;
  for (let index = 0; index < 12; index += 1) {
    const patient = await createPatient(`Pager ${String(index).padStart(2, "0")} ${pageMarker}`, "flagged");
    await prisma.suspensionRecord.updateMany({
      where: { patient_id: patient.id },
      data: { flagged_at: new Date(NOW.getTime() - (index + 1) * 60 * MIN) },
    });
  }
  const first = await review(`?status=flagged&q=${encodeURIComponent(pageMarker)}`);
  assert.equal(first.total, 12);
  assert.equal(first.page_size, 10);
  assert.equal(first.items.length, 10);
  assert.match(first.items[0].patient.full_name, /^Pager 00/);
  assert.match(first.items[9].patient.full_name, /^Pager 09/);
  const second = await review(`?status=flagged&q=${encodeURIComponent(pageMarker)}&page=2`);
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
  assert.equal(events[3].details.notes, "legacy review");
  assert.equal(events[4].title, "Flagged automatically");
  assert.equal(events[4].details.reason, "BR-02 reschedule limit exceeded");
  assert.equal(JSON.stringify(response.body).includes("password_hash"), false);

  assert.equal((await call("/accounts/00000000-0000-4000-8000-000000000000/timeline", { cookie: adminCookie })).status, 404);
  assert.equal((await call("/accounts/not-a-uuid/timeline", { cookie: adminCookie })).status, 400);
});

async function action(patientId: string, path: string, body: Json) {
  return call(`/accounts/${patientId}/${path}`, { method: "PATCH", cookie: adminCookie, body });
}

test("FR-MED-11/16: Issue Warning on a suspended account restores access and is recorded", async () => {
  const patient = await createPatient("Warn Target", "suspended");
  const response = await action(patient.id, "warn", { admin_notes: "Called the patient; first warning.", expected_status: "suspended" });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.action, "warned");

  const stored = await prisma.patient.findUniqueOrThrow({ where: { patient_id: patient.id } });
  assert.equal(stored.account_status, "active");
  assert.equal(stored.suspension_reason, null);
  const record = await prisma.suspensionRecord.findFirstOrThrow({ where: { patient_id: patient.id } });
  assert.equal(record.outcome, SuspensionOutcome.warned);
  assert.equal(record.reviewed_by_staff_id, adminId);
  assert.equal(record.reviewed_at?.toISOString(), NOW.toISOString());
  const actions = await prisma.moderationAction.findMany({ where: { patient_id: patient.id } });
  assert.equal(actions.length, 1);
  assert.equal(actions[0].action, "warned");
  assert.equal(actions[0].notes, "Called the patient; first warning.");
  assert.equal(actions[0].suspension_id, record.suspension_id);
  const audit = await prisma.auditLog.findFirst({ where: { user_id: adminId, resource: `/accounts/${patient.id}/warn` } });
  assert.ok(audit);

  assert.ok((await mine("status=warned")).some((row) => row.patient.patient_id === patient.id));
  const timeline = (await call(`/accounts/${patient.id}/timeline`, { cookie: adminCookie })).body;
  assert.equal(timeline.events[0].type, "warned");
  assert.equal(timeline.events[0].details.notes, "Called the patient; first warning.");
  // The legacy suspension review is not shown twice.
  assert.equal(timeline.events.filter((event: Json) => event.type === "warned").length, 1);

  // The patient can sign in again.
  await login(patient.email);
  // Warning an active account is refused.
  const again = await action(patient.id, "warn", { admin_notes: "again" });
  assert.equal(again.status, 409);
  assert.equal(again.body.error, "Account has nothing to warn about");
});

test("FR-MED-09: Issue Warning and Keep Suspended require notes", async () => {
  const patient = await createPatient("Notes Target", "suspended");
  for (const path of ["warn", "keep-suspended"]) {
    for (const body of [{}, { admin_notes: "   " }]) {
      const response = await action(patient.id, path, body);
      assert.equal(response.status, 400);
      assert.equal(response.body.error, "Notes are required");
    }
  }
  assert.equal((await action(patient.id, "warn", { admin_notes: "x".repeat(1001) })).status, 400);
  assert.equal((await prisma.moderationAction.count({ where: { patient_id: patient.id } })), 0);
});

test("FR-MED-13: Keep Suspended records the review and changes nothing else", async () => {
  const patient = await createPatient("Keep Target", "suspended");
  const response = await action(patient.id, "keep-suspended", { admin_notes: "No reply from patient." });
  assert.equal(response.status, 200);
  const stored = await prisma.patient.findUniqueOrThrow({ where: { patient_id: patient.id } });
  assert.equal(stored.account_status, "suspended");
  const record = await prisma.suspensionRecord.findFirstOrThrow({ where: { patient_id: patient.id } });
  assert.equal(record.outcome, SuspensionOutcome.suspended);
  assert.equal(record.admin_notes, "legacy review");
  const timeline = (await call(`/accounts/${patient.id}/timeline`, { cookie: adminCookie })).body;
  assert.equal(timeline.events[0].type, "kept_suspended");
  assert.equal(timeline.events[0].title, "Kept suspended");
  assert.equal(timeline.events[0].details.notes, "No reply from patient.");

  const flagged = await createPatient("Keep Flagged", "flagged");
  const refused = await action(flagged.id, "keep-suspended", { admin_notes: "n" });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error, "Account has no active suspension to review");
});

test("FR-MED-14/15: Clear flag and Reinstate with optional notes", async () => {
  const flagged = await createPatient("Clear Target", "flagged");
  // A second pending flag is resolved too.
  await prisma.suspensionRecord.create({
    data: { patient_id: flagged.id, flagging_reason: "BR-02 reschedule limit exceeded", triggered_by: "system", flagged_at: new Date(NOW.getTime() - DAY) },
  });
  const cleared = await action(flagged.id, "reinstate", { expected_status: "flagged" });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.action, "flag_cleared");
  assert.equal((await prisma.patient.findUniqueOrThrow({ where: { patient_id: flagged.id } })).account_status, "active");
  assert.equal(await prisma.suspensionRecord.count({ where: { patient_id: flagged.id, outcome: SuspensionOutcome.pending } }), 0);
  assert.equal((await mine("status=flagged")).some((row) => row.patient.patient_id === flagged.id), false);
  const clearedAction = await prisma.moderationAction.findFirstOrThrow({ where: { patient_id: flagged.id } });
  assert.equal(clearedAction.action, "flag_cleared");
  assert.equal(clearedAction.notes, null);

  const suspended = await createPatient("Reinstate Target", "suspended");
  const reinstated = await action(suspended.id, "reinstate", { admin_notes: "Agreed to attend on time." });
  assert.equal(reinstated.status, 200);
  assert.equal(reinstated.body.action, "reinstated");
  const record = await prisma.suspensionRecord.findFirstOrThrow({ where: { patient_id: suspended.id } });
  assert.equal(record.outcome, SuspensionOutcome.reinstated);
  assert.equal(record.admin_notes, "Agreed to attend on time.");

  const active = await createPatient("Already Active");
  assert.equal((await action(active.id, "reinstate", {})).status, 409);
});

test("FR-MED-16: Suspend writes a ModerationAction and keeps its F-12 contract", async () => {
  const patient = await createPatient("Suspend Target", "flagged");
  assert.equal((await action(patient.id, "suspend", {})).status, 400);
  const response = await action(patient.id, "suspend", { reason: "Repeated late cancellations", admin_notes: "Repeated late cancellations" });
  assert.equal(response.status, 200);
  const stored = await prisma.patient.findUniqueOrThrow({ where: { patient_id: patient.id } });
  assert.equal(stored.account_status, "suspended");
  assert.equal(stored.suspension_reason, "Repeated late cancellations");
  const actionRow = await prisma.moderationAction.findFirstOrThrow({ where: { patient_id: patient.id } });
  assert.equal(actionRow.action, "suspended");
  assert.equal(actionRow.notes, "Repeated late cancellations");
  const second = await action(patient.id, "suspend", { reason: "again" });
  assert.equal(second.status, 409);
  assert.equal(second.body.error, "Account is already suspended");
});

test("FR-MED-17: two admins warning at once — exactly one succeeds", async () => {
  const patient = await createPatient("Race Target", "suspended");
  const body = { admin_notes: "Concurrent warning", expected_status: "suspended" };
  const results = await Promise.all([action(patient.id, "warn", body), action(patient.id, "warn", body)]);
  const statuses = results.map((result) => result.status).sort();
  assert.deepEqual(statuses, [200, 409]);
  const loser = results.find((result) => result.status === 409)!;
  assert.equal(loser.body.error, "Account changed. Reload and try again.");
  assert.equal(await prisma.moderationAction.count({ where: { patient_id: patient.id } }), 1);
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

test("actions in the same instant keep their order: the last one is the last action", async () => {
  const patient = await createPatient("Sequence Target", "flagged");
  assert.equal((await action(patient.id, "suspend", { reason: "r", admin_notes: "first" })).status, 200);
  assert.equal((await action(patient.id, "keep-suspended", { admin_notes: "second" })).status, 200);
  assert.equal((await action(patient.id, "warn", { admin_notes: "third" })).status, 200);
  const row = (await mine("status=warned")).find((entry) => entry.patient.patient_id === patient.id)!;
  assert.equal(row.last_action.label, `Warned by Mediation Admin ${marker}`);
  const timeline = (await call(`/accounts/${patient.id}/timeline`, { cookie: adminCookie })).body;
  assert.deepEqual(timeline.events.map((event: Json) => event.type), ["warned", "kept_suspended", "suspended", "flagged"]);
});

// F-20 part 1: concern levels, the Suggested tab, Flag account and Dismiss.

async function addNoShows(patientId: string, count: number, firstDaysAgo = 2) {
  for (let index = 0; index < count; index += 1) {
    await createVisit(patientId, new Date(NOW.getTime() - (index + firstDaysAgo) * DAY), AppointmentStatus.no_show);
  }
}

const suggestedIds = async () => (await mine("status=suggested")).map((row) => row.patient.patient_id);
const timelineOf = async (id: string) => (await call(`/accounts/${id}/timeline`, { cookie: adminCookie })).body;

test("FR-AIR-01/02: Suggested lists active Medium and High patients, High first, outside All", async () => {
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
  const flagged = await createPatient("Suggest Flagged", "flagged");
  await addNoShows(flagged.id, 3);

  const rows = await mine("status=suggested");
  assert.deepEqual(rows.map((row) => row.patient.patient_id), [high.id, medium.id, mixed.id]);
  assert.deepEqual(rows.map((row) => row.concern), ["high", "medium", "medium"]);
  assert.equal(rows[0].review_status, "active");
  assert.equal(rows[0].last_action, null);

  const after = (await review()).counts;
  assert.equal(after.suggested - before.suggested, 3);
  assert.equal(after.all - before.all, 1, "only the flagged patient joins All");
  const search = await review("?status=suggested&q=770707");
  assert.deepEqual(search.items.map((row: Json) => row.patient.patient_id), [high.id]);

  const flaggedRow = (await review(`?status=flagged&q=${encodeURIComponent(`Suggest Flagged ${marker}`)}`)).items[0];
  assert.equal(flaggedRow.concern, "high");
  assert.deepEqual(
    [await timelineOf(high.id), await timelineOf(low.id), await timelineOf(flagged.id)].map(({ concern, suggested }) => ({ concern, suggested })),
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

test("FR-AIR-03: a dismissed patient returns only after a new incident", async () => {
  const patient = await createPatient("Dismiss Target");
  await addNoShows(patient.id, 2);
  const response = await action(patient.id, "dismiss-suggestion", { admin_notes: "Was in hospital.", expected_status: "active" });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.deepEqual([response.body.action, response.body.suspension], ["suggestion_dismissed", null]);
  assert.equal((await suggestedIds()).includes(patient.id), false);
  assert.equal((await prisma.patient.findUniqueOrThrow({ where: { patient_id: patient.id } })).account_status, "active");

  const timeline = await timelineOf(patient.id);
  assert.equal(timeline.events[0].title, "Suggestion dismissed");
  assert.equal(timeline.events[0].details.notes, "Was in hospital.");
  assert.deepEqual([timeline.concern, timeline.suggested], ["medium", false]);
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { user_id: adminId, resource: `/accounts/${patient.id}/dismiss-suggestion` } });
  assert.equal(audit.event, "account.dismiss_suggestion");
  assert.equal(JSON.stringify(audit.details).includes("hospital"), false);

  const again = await action(patient.id, "dismiss-suggestion", {});
  assert.equal(again.status, 409);
  assert.equal(again.body.error, "Account is not suggested for review");

  // A visit scheduled just before the dismissal is only missed 15 minutes later, so it is new.
  await createVisit(patient.id, new Date(NOW.getTime() - 5 * MIN), AppointmentStatus.no_show);
  assert.ok((await suggestedIds()).includes(patient.id));
});

test("FR-AIR-02: a warned patient is suggested again only after a new incident", async () => {
  const patient = await createPatient("Warned Again", "flagged");
  await addNoShows(patient.id, 3);
  assert.equal((await action(patient.id, "warn", { admin_notes: "First warning." })).status, 200);
  assert.equal((await suggestedIds()).includes(patient.id), false);
  await createVisit(patient.id, NOW, AppointmentStatus.no_show);
  const row = (await mine("status=suggested")).find((entry) => entry.patient.patient_id === patient.id)!;
  assert.equal(row.review_status, "warned");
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

test("FR-AIR-04: flagging needs a reason, moves the patient to Flagged and keeps their access", async () => {
  const patient = await createPatient("Flag Target");
  await addNoShows(patient.id, 3);
  for (const body of [{}, { reason: "  " }, { reason: "x".repeat(501) }]) {
    assert.equal((await action(patient.id, "flag", body)).status, 400);
  }
  const response = await action(patient.id, "flag", { reason: "3 no-shows in 90 days", expected_status: "active" });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.action, "flagged");
  const record = await prisma.suspensionRecord.findFirstOrThrow({ where: { patient_id: patient.id } });
  assert.deepEqual(
    [record.triggered_by, record.outcome, record.flagging_reason, record.flagged_at.toISOString()],
    ["staff", "pending", "3 no-shows in 90 days", NOW.toISOString()],
  );
  assert.equal((await suggestedIds()).includes(patient.id), false);
  const row = (await mine("status=flagged")).find((entry) => entry.patient.patient_id === patient.id)!;
  assert.equal(row.last_action.label, "Flagged by staff");
  const flaggedEvents = (await timelineOf(patient.id)).events.filter((event: Json) => event.type === "flagged");
  assert.deepEqual(flaggedEvents.map((event: Json) => event.title), ["Flagged by staff"]);
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { user_id: adminId, resource: `/accounts/${patient.id}/flag` } });
  assert.equal(audit.event, "account.flag");

  const cookie = await login(patient.email);
  const booked = await call("/appointments", {
    method: "POST", cookie, body: { scheduled_datetime: new Date(NOW.getTime() + 20 * DAY + 4 * 60 * MIN).toISOString() },
  });
  assert.equal(booked.status, 201, JSON.stringify(booked.body));

  const again = await action(patient.id, "flag", { reason: "again" });
  assert.equal(again.status, 409);
  assert.equal(again.body.error, "Only an active account can be flagged");
  // The usual F-19 review takes over from here.
  assert.equal((await action(patient.id, "reinstate", {})).body.action, "flag_cleared");
});

test("FR-MED-17: concurrent flags and dismissals never flag twice", async () => {
  for (const second of ["dismiss-suggestion", "flag"]) {
    const patient = await createPatient(`Race ${second}`);
    await addNoShows(patient.id, 3);
    const body = { reason: "3 no-shows in 90 days", expected_status: "active" };
    const results = await Promise.all([action(patient.id, "flag", body), action(patient.id, second, body)]);
    // A dismissal that wins leaves the account active, so the flag may still follow it.
    const flags = await prisma.suspensionRecord.count({ where: { patient_id: patient.id } });
    assert.equal(flags, 1, second);
    if (second === "flag") assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
  }
});
