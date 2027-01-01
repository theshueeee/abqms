import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { AppointmentStatus } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/db";
import type { PushAdapter, PushMessage } from "../src/notifications/adapters";
import { remindersDue, sendDueReminders, startReminderJob } from "../src/notifications/reminder-job";
import { setNotificationAdaptersForTest } from "../src/notifications/service";
import { consent } from "./fixtures";

// F-14 FR-NOTIF-02/04/07, OQ-14: the day-before reminder from 08:00 clinic time (00:00 UTC). Every run is
// scoped to this file's patient, so the far-future clock can't touch the rest of a shared database.
const marker = `reminder-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
// Clinic day D = 2046-06-12 (UTC+8). 08:00 on D is 00:00 UTC on D.
const D_0759 = new Date("2046-06-11T23:59:00.000Z");
const D_0800 = new Date("2046-06-12T00:00:00.000Z");
const D_2330 = new Date("2046-06-12T15:30:00.000Z");
const TOMORROW_0000 = new Date("2046-06-12T16:00:00.000Z"); // 00:00 clinic time on D+1
const TOMORROW_1400 = new Date("2046-06-13T06:00:00.000Z");
const TOMORROW_2359 = new Date("2046-06-13T15:59:00.000Z");
const DAY_AFTER_0000 = new Date("2046-06-13T16:00:00.000Z"); // D+2, not tomorrow
const TODAY_1500 = new Date("2046-06-12T07:00:00.000Z");

let sent: Array<{ endpoint: string; message: PushMessage }> = [];
const stubPush: PushAdapter = {
  enabled: true,
  async send(target, message) {
    sent.push({ endpoint: target.endpoint, message });
    return "sent";
  },
};

let server: Server;
let baseUrl: string;
let patientId: string;
let patientCookie: string;
let doctorId: string;
let typeId: string;
let reasonId: string;

const run = (now: Date) => sendDueReminders(now, [patientId]);

async function visit(scheduled: Date, status: AppointmentStatus = "confirmed"): Promise<string> {
  const row = await prisma.appointment.create({
    data: {
      patient_id: patientId,
      appointment_type_id: typeId,
      doctor_id: doctorId,
      scheduled_datetime: scheduled,
      booking_channel: "online",
      status,
      ...(status === "cancelled" ? { cancelled_at: D_0759, cancelled_by_patient_id: patientId, cancellation_reason_id: reasonId } : {}),
    },
  });
  return row.appointment_id;
}

before(async () => {
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  baseUrl = `http://127.0.0.1:${address.port}`;

  const email = `${marker}-patient@example.com`;
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...consent, full_name: `${marker} Patient`, email, phone_number: "0129998887", date_of_birth: "1990-01-01", password }),
  });
  patientCookie = signup.headers.get("set-cookie")!.split(";", 1)[0];
  patientId = (await prisma.patient.findUniqueOrThrow({ where: { email } })).patient_id;
  doctorId = (await prisma.doctor.create({ data: { full_name: `Dr ${marker}` } })).doctor_id;
  typeId = (await prisma.appointmentType.create({
    data: { appointment_type: `Filling ${marker}`, default_duration_minutes: 30, is_active: true },
  })).appointment_type_id;
  reasonId = (await prisma.cancellationReason.create({ data: { reason_text: `${marker} Reason` } })).reason_id;
  await prisma.pushSubscription.create({
    data: { patient_id: patientId, endpoint: `https://push.example.test/${marker}`, p256dh: "key", auth: "auth" },
  });
});

beforeEach(async () => {
  sent = [];
  setNotificationAdaptersForTest({ push: stubPush });
  await prisma.rescheduleLog.deleteMany({ where: { patient_id: patientId } });
  await prisma.appointment.deleteMany({ where: { patient_id: patientId } });
});

afterEach(() => setNotificationAdaptersForTest());

after(async () => {
  delete process.env.CLINIC_MOCK_NOW;
  await prisma.auditLog.deleteMany({ where: { OR: [{ user_id: patientId }, { resource: { contains: marker } }] } });
  await prisma.rescheduleLog.deleteMany({ where: { patient_id: patientId } });
  await prisma.appointment.deleteMany({ where: { patient_id: patientId } });
  await prisma.session.deleteMany({ where: { patient_id: patientId } });
  await prisma.patient.deleteMany({ where: { patient_id: patientId } });
  await prisma.cancellationReason.deleteMany({ where: { reason_id: reasonId } });
  await prisma.appointmentType.deleteMany({ where: { appointment_type_id: typeId } });
  await prisma.doctor.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

test("OQ-14: reminders are due from 08:00 clinic time, which is 00:00 UTC", () => {
  assert.equal(remindersDue(D_0759), false);
  assert.equal(remindersDue(D_0800), true);
  assert.equal(remindersDue(D_2330), true);
  assert.equal(remindersDue(TOMORROW_0000), false);
});

test("FR-NOTIF-02: nothing is sent before 08:00", async () => {
  await visit(TOMORROW_1400);
  assert.deepEqual(await run(D_0759), []);
  assert.equal(sent.length, 0);
});

test("FR-NOTIF-02/08: from 08:00, every visit on the next clinic day is reminded, and only those", async () => {
  const start = await visit(TOMORROW_0000);
  const afternoon = await visit(TOMORROW_1400, "pending");
  const late = await visit(TOMORROW_2359);
  await visit(TODAY_1500);
  await visit(DAY_AFTER_0000);

  const reminded = await run(D_0800);
  assert.deepEqual(reminded.sort(), [start, afternoon, late].sort());
  assert.equal(sent.length, 3);
  const message = sent.find((row) => row.message.tag === `reminder-${afternoon}`)?.message;
  assert.ok(message);
  assert.equal(message.title, "Your appointment is tomorrow");
  assert.match(message.body, new RegExp(`Filling ${marker} with Dr ${marker}, Wed, 13 Jun, 2:00 pm`, "i"));
});

test("FR-NOTIF-04: running again, or twice at once, sends one reminder per visit", async () => {
  const id = await visit(TOMORROW_1400);
  const [first, second] = await Promise.all([run(D_0800), run(D_0800)]);
  assert.deepEqual([...first, ...second], [id]);
  assert.deepEqual(await run(new Date(D_0800.getTime() + 60_000)), []);
  assert.equal(sent.length, 1);
  const row = await prisma.appointment.findUniqueOrThrow({ where: { appointment_id: id } });
  assert.equal(row.reminder_sent_at?.toISOString(), D_0800.toISOString());
});

test("FR-NOTIF-07: cancelled, no-show, checked-in and completed visits are not reminded", async () => {
  for (const status of ["cancelled", "no_show", "checked_in", "completed"] as const) await visit(TOMORROW_1400, status);
  assert.deepEqual(await run(D_0800), []);
  assert.equal(sent.length, 0);
});

test("with push off, nothing is claimed, so turning it on later the same day still reminds", async () => {
  setNotificationAdaptersForTest({ push: { enabled: false, send: async () => "failed" } });
  const id = await visit(TOMORROW_1400);
  assert.deepEqual(await run(D_0800), []);
  assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { appointment_id: id } })).reminder_sent_at, null);
  setNotificationAdaptersForTest({ push: stubPush });
  assert.deepEqual(await run(D_2330), [id]);
});

test("catches up after downtime: a server asleep at 08:00 still reminds later that day", async () => {
  const id = await visit(TOMORROW_1400);
  assert.deepEqual(await run(D_2330), [id]);
});

test("FR-NOTIF-07: a visit rescheduled after its reminder is reminded again for the new day, never the old", async () => {
  // Reminded on D for D+1, then moved to D+3 through the real reschedule route.
  const id = await visit(TOMORROW_1400);
  await run(D_0800);
  process.env.CLINIC_MOCK_NOW = D_2330.toISOString();
  const moved = await fetch(`${baseUrl}/api/appointments/${id}/reschedule`, {
    method: "PATCH",
    headers: { "content-type": "application/json", cookie: patientCookie },
    body: JSON.stringify({ scheduled_datetime: "2046-06-15T06:00:00.000Z" }),
  });
  assert.equal(moved.status, 200, await moved.text());
  delete process.env.CLINIC_MOCK_NOW;
  assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { appointment_id: id } })).reminder_sent_at, null);

  sent = [];
  // On D+1 nothing is due for D+2; on D+2 (08:00 = 2046-06-14T00:00Z) the new day D+3 is reminded.
  assert.deepEqual(await run(new Date("2046-06-13T00:00:00.000Z")), []);
  assert.deepEqual(await run(new Date("2046-06-14T00:00:00.000Z")), [id]);
  assert.equal(sent.length, 1);
});

test("a failed push leaves the visit claimed and the job running", async () => {
  setNotificationAdaptersForTest({ push: { enabled: true, send: async () => { throw new Error("push down"); } } });
  const id = await visit(TOMORROW_1400);
  assert.deepEqual(await run(D_0800), [id]);
  assert.deepEqual(await run(D_0800), []);
});

test("startReminderJob runs at once, never overlaps, and survives a failed run", async () => {
  let calls = 0;
  let release!: () => void;
  const stop = startReminderJob(() => D_0800, 5, async () => {
    calls += 1;
    if (calls === 1) await new Promise<void>((resolve) => { release = resolve; });
    if (calls === 2) throw new Error("database away");
    return [];
  });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(calls, 1, "a slow run blocks the next ticks");
  release();
  await new Promise((resolve) => setTimeout(resolve, 40));
  stop();
  assert.ok(calls >= 3, `expected the job to keep running after a failure, got ${calls} calls`);
});
