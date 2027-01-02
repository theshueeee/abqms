import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import { AppointmentStatus, BookingChannel, StaffRole } from "@prisma/client";
import { createApp } from "../src/app";
import { hashPassword } from "../src/auth/security";
import { prisma } from "../src/db";
import { consent } from "./fixtures";

// The dashboard reads clinic-wide data, so the seed lives in 2041, which no other test uses.
const marker = `analytics-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
const D = "2041-03-13"; // Wednesday. Week 11–17 Mar; window 18 Feb – 17 Mar; baseline 6 Mar, 27 Feb, 20 Feb, 13 Feb.
const EMPTY_DAY = "2042-06-18";

let server: Server;
let baseUrl: string;
let adminCookie: string;
let patientId: string;
let patientCookie: string;
let doctorA: string;
let doctorB: string;
let typeId: string;
let reasonId: string;

/** A clinic-local wall-clock time as a UTC instant. */
const at = (day: string, time: string) => new Date(`${day}T${time}:00.000+08:00`);

function cookieFrom(response: Response): string {
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, "expected a session cookie");
  return cookie;
}

function request(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${baseUrl}${path}`, init);
}

async function dashboard(query = `?date=${D}`, cookie = adminCookie) {
  const response = await request(`/api/analytics/dashboard${query}`, { headers: { cookie } });
  return { response, body: (await response.json()) as any };
}

async function visit(options: {
  when: Date;
  channel: BookingChannel;
  status: AppointmentStatus;
  doctor?: string;
  cancelledAt?: Date;
}): Promise<string> {
  const appointment = await prisma.appointment.create({
    data: {
      patient_id: patientId,
      appointment_type_id: typeId,
      doctor_id: options.doctor ?? doctorA,
      scheduled_datetime: options.when,
      booking_channel: options.channel,
      status: options.status,
      cancelled_at: options.cancelledAt ?? null,
      cancelled_by_patient_id: options.status === "cancelled" ? patientId : null,
      cancellation_reason_id: options.status === "cancelled" ? reasonId : null,
    },
  });
  return appointment.appointment_id;
}

async function seed(): Promise<void> {
  const walkIn = BookingChannel.walk_in;
  const online = BookingChannel.online;

  // D: 3 walk-ins. A cancelled walk-in counts as a cancellation only.
  await visit({ when: at(D, "08:00"), channel: walkIn, status: "completed" });
  await visit({ when: at(D, "09:10"), channel: walkIn, status: "completed" });
  await visit({ when: at(D, "09:40"), channel: walkIn, status: "checked_in" });
  await visit({ when: at(D, "10:00"), channel: walkIn, status: "cancelled", cancelledAt: at(D, "09:00") });

  // D: online bookings. Due = completed 2 + checked_in 1 + no_show 1 = 4 → 25.0%. Confirmed is not due.
  await visit({ when: at(D, "13:00"), channel: online, status: "completed" });
  await visit({ when: at(D, "13:30"), channel: online, status: "completed" });
  await visit({ when: at(D, "14:00"), channel: online, status: "checked_in" });
  await visit({ when: at(D, "14:30"), channel: online, status: "no_show" });
  await visit({ when: at(D, "15:00"), channel: online, status: "confirmed" });
  await visit({ when: at(D, "15:30"), channel: online, status: "cancelled", cancelledAt: at(D, "11:00") });

  // Rest of D's week, for doctor B: Monday 00:00 (inclusive start) and a Saturday walk-in that adds a
  // Saturday row to the volume. Just outside the week on both sides: not counted.
  await visit({ when: at("2041-03-11", "00:00"), channel: online, status: "completed", doctor: doctorB });
  await visit({ when: at("2041-03-16", "10:00"), channel: walkIn, status: "completed", doctor: doctorB });
  await visit({ when: new Date(at("2041-03-11", "00:00").getTime() - 1), channel: online, status: "completed", doctor: doctorB });
  await visit({ when: at("2041-03-18", "00:00"), channel: online, status: "completed", doctor: doctorB });

  // Baseline walk-ins: 6 Mar 2, 27 Feb 2, 20 Feb 0, 13 Feb 4 → mean 2.0 → +50%.
  await visit({ when: at("2041-03-06", "10:00"), channel: walkIn, status: "completed" });
  await visit({ when: at("2041-03-06", "10:05"), channel: walkIn, status: "completed" });
  await visit({ when: at("2041-02-27", "09:00"), channel: walkIn, status: "completed" });
  await visit({ when: at("2041-02-27", "09:30"), channel: walkIn, status: "completed" });
  for (const time of ["08:00", "08:30", "09:00"]) {
    await visit({ when: at("2041-02-13", time), channel: walkIn, status: "completed" });
  }
  await visit({ when: at("2041-02-13", "09:30"), channel: walkIn, status: "completed" });

  // Cancellations: one exactly at the window start (week 1), one 1 ms before it (not counted).
  await visit({ when: at("2041-02-25", "13:00"), channel: online, status: "cancelled", cancelledAt: at("2041-02-18", "00:00") });
  await visit({ when: at("2041-02-25", "13:30"), channel: online, status: "cancelled", cancelledAt: new Date(at("2041-02-18", "00:00").getTime() - 1) });

  // Reschedules: week 2 one, week 4 two, the day after the window none.
  const rescheduled = await visit({ when: at("2041-03-20", "13:00"), channel: online, status: "confirmed" });
  for (const when of [at("2041-02-26", "12:00"), at("2041-03-12", "12:00"), at("2041-03-17", "23:59"), at("2041-03-18", "00:00")]) {
    await prisma.rescheduleLog.create({
      data: {
        appointment_id: rescheduled,
        patient_id: patientId,
        old_scheduled_datetime: at("2041-03-19", "13:00"),
        new_scheduled_datetime: at("2041-03-20", "13:00"),
        reason: marker,
        rescheduled_at: when,
      },
    });
  }
}

/** Removes every row this file creates, including leftovers from an interrupted earlier run. */
async function removeTestData(): Promise<void> {
  const prefix = "analytics-test-";
  const patients = (await prisma.patient.findMany({ where: { email: { startsWith: prefix } }, select: { patient_id: true } })).map((row) => row.patient_id);
  const staff = (await prisma.staff.findMany({ where: { email: { startsWith: prefix } }, select: { staff_id: true } })).map((row) => row.staff_id);
  await prisma.rescheduleLog.deleteMany({ where: { patient_id: { in: patients } } });
  await prisma.appointment.deleteMany({ where: { patient_id: { in: patients } } });
  await prisma.auditLog.deleteMany({ where: { user_id: { in: [...patients, ...staff] } } });
  await prisma.session.deleteMany({ where: { OR: [{ staff_id: { in: staff } }, { patient_id: { in: patients } }] } });
  await prisma.patient.deleteMany({ where: { patient_id: { in: patients } } });
  await prisma.staff.deleteMany({ where: { staff_id: { in: staff } } });
  await prisma.doctor.deleteMany({ where: { full_name: { startsWith: prefix } } });
  await prisma.appointmentType.deleteMany({ where: { appointment_type: { startsWith: prefix } } });
  await prisma.cancellationReason.deleteMany({ where: { reason_text: { startsWith: prefix } } });
}

before(async () => {
  await removeTestData();
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  baseUrl = `http://127.0.0.1:${address.port}`;

  const admin = await prisma.staff.create({
    data: {
      full_name: `${marker} Admin`,
      email: `${marker}-admin@example.com`,
      phone_number: "0123456789",
      role: StaffRole.admin,
      password_hash: await hashPassword(password),
    },
  });
  adminCookie = cookieFrom(await request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: admin.email, password }),
  }));

  const email = `${marker}-patient@example.com`;
  patientCookie = cookieFrom(await request("/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...consent, full_name: `${marker} Patient`, email, phone_number: "0129998887", date_of_birth: "1990-01-01", password }),
  }));
  patientId = (await prisma.patient.findUniqueOrThrow({ where: { email } })).patient_id;

  doctorA = (await prisma.doctor.create({ data: { full_name: `${marker} Doctor A` } })).doctor_id;
  doctorB = (await prisma.doctor.create({ data: { full_name: `${marker} Doctor B` } })).doctor_id;
  typeId = (await prisma.appointmentType.create({
    data: { appointment_type: `${marker} Check`, default_duration_minutes: 15, is_active: true },
  })).appointment_type_id;
  reasonId = (await prisma.cancellationReason.create({ data: { reason_text: `${marker} Reason` } })).reason_id;

  await seed();
});

after(async () => {
  delete process.env.CLINIC_MOCK_NOW;
  await removeTestData();
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

test("periods: the week and the 4-week window are anchored on D", async () => {
  const { response, body } = await dashboard();
  assert.equal(response.status, 200);
  assert.equal(body.date, D);
  assert.deepEqual(body.week, { start: "2041-03-11", end: "2041-03-17" });
  assert.deepEqual(body.window, { start: "2041-02-18", end: "2041-03-17" });
});

test("walk-ins KPI counts D's walk-ins against the mean of the 4 previous same weekdays", async () => {
  const { body } = await dashboard();
  assert.deepEqual(body.kpis.walk_ins, { count: 3, baseline_avg: 2, delta_pct: 50 });
});

test("no-show rate is no_show ÷ due online bookings; walk-ins, confirmed and cancelled don't count", async () => {
  const { body } = await dashboard();
  assert.deepEqual(body.kpis.no_show, { rate: 25, no_shows: 1, due: 4, target: 5 });
});

test("daily volume covers Mon–Fri plus a weekend day only when it has visits; the week ends are inclusive", async () => {
  const { body } = await dashboard();
  assert.deepEqual(body.daily_volume, [
    { date: "2041-03-11", weekday: 1, total: 1, online: 1, walk_in: 0, no_shows: 0 },
    { date: "2041-03-12", weekday: 2, total: 0, online: 0, walk_in: 0, no_shows: 0 },
    { date: "2041-03-13", weekday: 3, total: 8, online: 5, walk_in: 3, no_shows: 1 },
    { date: "2041-03-14", weekday: 4, total: 0, online: 0, walk_in: 0, no_shows: 0 },
    { date: "2041-03-15", weekday: 5, total: 0, online: 0, walk_in: 0, no_shows: 0 },
    { date: "2041-03-16", weekday: 6, total: 1, online: 0, walk_in: 1, no_shows: 0 },
  ]);
});

test("visits by doctor covers D's week, most first", async () => {
  const { body } = await dashboard();
  assert.deepEqual(body.visits_by_doctor, {
    total: 10,
    doctors: [
      { doctor_id: doctorA, name: `${marker} Doctor A`, visits: 8 },
      { doctor_id: doctorB, name: `${marker} Doctor B`, visits: 2 },
    ],
  });
});

test("cancel vs reschedule buckets the 4 window weeks by cancelled_at and rescheduled_at", async () => {
  const { body } = await dashboard();
  assert.deepEqual(body.cancel_vs_reschedule, [
    { week_start: "2041-02-18", cancellations: 1, reschedules: 0 },
    { week_start: "2041-02-25", cancellations: 0, reschedules: 1 },
    { week_start: "2041-03-04", cancellations: 0, reschedules: 0 },
    { week_start: "2041-03-11", cancellations: 2, reschedules: 2 },
  ]);
});

test("an empty period returns a zero-filled payload", async () => {
  const { response, body } = await dashboard(`?date=${EMPTY_DAY}`);
  assert.equal(response.status, 200);
  assert.deepEqual(body.kpis.walk_ins, { count: 0, baseline_avg: 0, delta_pct: null });
  assert.deepEqual(body.kpis.no_show, { rate: 0, no_shows: 0, due: 0, target: 5 });
  assert.equal(body.daily_volume.length, 5);
  assert.ok(body.daily_volume.every((day: any) => day.total === 0 && day.no_shows === 0));
  assert.deepEqual(body.visits_by_doctor, { total: 0, doctors: [] });
  assert.equal(body.cancel_vs_reschedule.length, 4);
  assert.ok(body.cancel_vs_reschedule.every((week: any) => week.cancellations === 0 && week.reschedules === 0));
});

test("without a date, D is today on the clinic clock", async () => {
  process.env.CLINIC_MOCK_NOW = "2041-03-12T16:30:00.000Z"; // 00:30 on 13 Mar in the clinic
  try {
    const { body } = await dashboard("");
    assert.equal(body.date, D);
  } finally {
    delete process.env.CLINIC_MOCK_NOW;
  }
});

test("invalid dates are refused with 400", async () => {
  for (const bad of ["2041-02-30", "2041-3-1", "yesterday", "2041-13-01"]) {
    const { response } = await dashboard(`?date=${bad}`);
    assert.equal(response.status, 400, bad);
  }
});

test("only admins may read analytics", async () => {
  assert.equal((await request(`/api/analytics/dashboard?date=${D}`)).status, 401);
  assert.equal((await dashboard(`?date=${D}`, patientCookie)).response.status, 403);
});

test("the payload carries no patient-identifying field", async () => {
  const { body } = await dashboard();
  const text = JSON.stringify(body);
  const patient = await prisma.patient.findUniqueOrThrow({ where: { patient_id: patientId } });
  for (const value of [patient.patient_id, patient.full_name, patient.email, patient.phone_number]) {
    assert.ok(!text.includes(value), `payload leaked ${value}`);
  }
  for (const key of ["patient_id", "full_name", "email", "phone", "ic_number", "ocr_id_number"]) {
    assert.ok(!text.includes(`"${key}"`), `payload has key ${key}`);
  }
});
