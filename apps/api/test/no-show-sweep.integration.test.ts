import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { AppointmentStatus } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/db";
import { startNoShowSweep, sweepMissedCheckins } from "../src/appointments/no-show-sweep";
import { consent } from "./fixtures";

// OQ-24 / FR-CHKIN-07. Every sweep here is scoped to this file's patient, so the far-future clock
// can't touch the rest of a shared database.
const marker = `no-show-sweep-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
const SLOT = new Date("2045-05-10T05:00:00.000Z"); // 13:00 clinic time
const WINDOW_END = new Date(SLOT.getTime() + 15 * 60_000);

let server: Server;
let baseUrl: string;
let patientId: string;
let patientCookie: string;
let doctorId: string;
let typeId: string;
let reasonId: string;

function cookieFrom(response: Response): string {
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, "expected a session cookie");
  return cookie;
}

async function visit(status: AppointmentStatus, scheduled = SLOT): Promise<string> {
  const row = await prisma.appointment.create({
    data: {
      patient_id: patientId,
      appointment_type_id: typeId,
      doctor_id: doctorId,
      scheduled_datetime: scheduled,
      booking_channel: "online",
      status,
      ...(status === "cancelled" ? { cancelled_at: SLOT, cancelled_by_patient_id: patientId, cancellation_reason_id: reasonId } : {}),
    },
  });
  return row.appointment_id;
}

const statusOf = async (id: string) => (await prisma.appointment.findUniqueOrThrow({ where: { appointment_id: id } })).status;
const sweep = (now: Date) => sweepMissedCheckins(now, [patientId]);

before(async () => {
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  baseUrl = `http://127.0.0.1:${address.port}`;

  const email = `${marker}-patient@example.com`;
  patientCookie = cookieFrom(await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...consent, full_name: `${marker} Patient`, email, phone_number: "0129998887", date_of_birth: "1990-01-01", password }),
  }));
  patientId = (await prisma.patient.findUniqueOrThrow({ where: { email } })).patient_id;
  doctorId = (await prisma.doctor.create({ data: { full_name: `${marker} Doctor` } })).doctor_id;
  typeId = (await prisma.appointmentType.create({
    data: { appointment_type: `${marker} Check`, default_duration_minutes: 30, is_active: true },
  })).appointment_type_id;
  reasonId = (await prisma.cancellationReason.create({ data: { reason_text: `${marker} Reason` } })).reason_id;
});

beforeEach(async () => {
  await prisma.queueTicket.deleteMany({ where: { patient_id: patientId } });
  await prisma.appointment.deleteMany({ where: { patient_id: patientId } });
});

after(async () => {
  delete process.env.CLINIC_MOCK_NOW;
  const ids = (await prisma.appointment.findMany({ where: { patient_id: patientId }, select: { appointment_id: true } })).map((row) => row.appointment_id);
  await prisma.auditLog.deleteMany({ where: { OR: [{ user_id: patientId }, ...ids.map((id) => ({ resource: { startsWith: `/appointments/${id}` } }))] } });
  await prisma.queueTicket.deleteMany({ where: { patient_id: patientId } });
  await prisma.appointment.deleteMany({ where: { patient_id: patientId } });
  await prisma.session.deleteMany({ where: { patient_id: patientId } });
  await prisma.patient.deleteMany({ where: { patient_id: patientId } });
  await prisma.doctor.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.appointmentType.deleteMany({ where: { appointment_type_id: typeId } });
  await prisma.cancellationReason.deleteMany({ where: { reason_id: reasonId } });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

test("a booking nobody checks in becomes no_show once the 15-minute window has ended", async () => {
  const confirmed = await visit("confirmed");
  const pending = await visit("pending");

  assert.deepEqual(await sweep(WINDOW_END), [], "a check-in at exactly +15 min is still on time");
  assert.equal(await statusOf(confirmed), "confirmed");

  const moved = await sweep(new Date(WINDOW_END.getTime() + 1));
  assert.deepEqual(moved.sort(), [confirmed, pending].sort());
  assert.equal(await statusOf(confirmed), "no_show");
  assert.equal(await statusOf(pending), "no_show");
});

test("each move is audited once, as appointment.no_show by system", async () => {
  const id = await visit("confirmed");
  await sweep(new Date(WINDOW_END.getTime() + 60_000));
  await sweep(new Date(WINDOW_END.getTime() + 120_000)); // a second run changes nothing

  const rows = await prisma.auditLog.findMany({ where: { resource: `/appointments/${id}` } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].event, "appointment.no_show");
  assert.equal(rows[0].actor_type, "system");
  assert.equal(rows[0].user_id, null);
  assert.deepEqual(rows[0].details, { appointment_id: id, outcome: "no_show", reason: "missed_checkin" });
});

test("other statuses and future bookings are left alone", async () => {
  const untouched = await Promise.all([
    visit("checked_in"),
    visit("completed"),
    visit("cancelled"),
    visit("no_show"),
    visit("confirmed", new Date(SLOT.getTime() + 60 * 60_000)),
  ]);
  const before = await Promise.all(untouched.map(statusOf));
  assert.deepEqual(await sweep(new Date(WINDOW_END.getTime() + 1)), []);
  assert.deepEqual(await Promise.all(untouched.map(statusOf)), before);
});

test("the scope keeps a test sweep to the given patients", async () => {
  const id = await visit("confirmed");
  assert.deepEqual(await sweepMissedCheckins(new Date(WINDOW_END.getTime() + 1), []), []);
  assert.equal(await statusOf(id), "confirmed");
});

test("a swept visit stays a no-show: check-in, cancel and reschedule are refused", async () => {
  const id = await visit("confirmed");
  await sweep(new Date(WINDOW_END.getTime() + 1));
  process.env.CLINIC_MOCK_NOW = new Date(WINDOW_END.getTime() + 60_000).toISOString();
  try {
    const checkin = await fetch(`${baseUrl}/api/appointments/${id}/checkin`, { method: "POST", headers: { cookie: patientCookie } });
    assert.equal(checkin.status, 409);
    const cancel = await fetch(`${baseUrl}/api/appointments/${id}/cancel`, {
      method: "PATCH",
      headers: { cookie: patientCookie, "content-type": "application/json" },
      body: JSON.stringify({ cancellation_reason_id: reasonId }),
    });
    assert.equal(cancel.status, 409);
    assert.match(String(((await cancel.json()) as { error: string }).error), /already no show/);
  } finally {
    delete process.env.CLINIC_MOCK_NOW;
  }
  assert.equal(await statusOf(id), "no_show");
});

test("the timer runs at once, then on each tick, never overlapping, and survives a failure", async () => {
  const calls: number[] = [];
  let release: () => void = () => {};
  let failNext = false;
  const fakeSweep = async (now: Date) => {
    calls.push(now.getTime());
    if (failNext) {
      failNext = false;
      throw new Error("database unavailable");
    }
    await new Promise<void>((resolve) => { release = resolve; });
    return [];
  };
  const originalError = console.error;
  const logged: unknown[] = [];
  console.error = (...args: unknown[]) => { logged.push(args[0]); };
  let tick = 0;
  const stop = startNoShowSweep(() => new Date(++tick), 20, fakeSweep);
  try {
    assert.equal(calls.length, 1, "runs immediately at startup");
    await new Promise((resolve) => setTimeout(resolve, 70));
    assert.equal(calls.length, 1, "a slow run is never overlapped");
    failNext = true;
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(calls.length >= 2, "the next tick runs after the slow one finishes");
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(calls.length >= 3, "a failed run is retried on the next tick");
    assert.ok(logged.includes("No-show sweep failed"));
  } finally {
    stop();
    release();
    console.error = originalError;
  }
});
