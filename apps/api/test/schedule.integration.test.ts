import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { AppointmentStatus, StaffRole } from "@prisma/client";
import { createApp } from "../src/app";
import { hashPassword } from "../src/auth/security";
import { prisma } from "../src/db";

// F-18: the schedule grid, patient search and booking on a patient's behalf.
const marker = `schedule-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
const DAY = "2031-05-20";
/** A UTC instant for a clinic (UTC+8) wall-clock time on DAY. */
const at = (hhmm: string) => new Date(`${DAY}T${hhmm}:00+08:00`);

let server: Server;
let baseUrl: string;
let adminId: string;
let adminCookie: string;
let patientId: string;
let patientCookie: string;
let suspendedId: string;
let doctorA: string; // named "b…" so sorting is tested against creation order
let doctorB: string;
let deletedDoctor: string;
let typeId: string;

type ScheduleDoctor = {
  doctor_id: string;
  full_name: string;
  status: string | null;
  appointments: Array<{
    appointment_id: string;
    scheduled_datetime: string;
    end_datetime: string;
    status: string;
    appointment_type: Record<string, unknown>;
    patient: Record<string, unknown>;
  }>;
  blocks: Array<{ block_id: string; start_datetime: string; end_datetime: string; block_reason: string }>;
};

function cookieFrom(response: Response): string {
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, "expected a session cookie");
  return cookie;
}

function get(path: string, cookie = adminCookie): Promise<Response> {
  return fetch(`${baseUrl}/api${path}`, { headers: { cookie } });
}

async function schedule(date = DAY): Promise<{ body: { date: string; window: unknown }; mine: ScheduleDoctor[] }> {
  const response = await get(`/appointments/schedule?date=${date}`);
  assert.equal(response.status, 200);
  const body = await response.json() as { date: string; window: unknown; doctors: ScheduleDoctor[] };
  const ids = [doctorA, doctorB, deletedDoctor];
  return { body, mine: body.doctors.filter((doctor) => ids.includes(doctor.doctor_id)) };
}

function withNow<T>(iso: string, run: () => Promise<T>): Promise<T> {
  const previous = process.env.CLINIC_MOCK_NOW;
  process.env.CLINIC_MOCK_NOW = iso;
  return run().finally(() => {
    if (previous === undefined) delete process.env.CLINIC_MOCK_NOW;
    else process.env.CLINIC_MOCK_NOW = previous;
  });
}

async function book(doctorId: string, hhmm: string, status: AppointmentStatus = "confirmed") {
  return prisma.appointment.create({
    data: {
      patient_id: patientId,
      appointment_type_id: typeId,
      doctor_id: doctorId,
      scheduled_datetime: at(hhmm),
      booking_channel: "online",
      status,
      // A cancelled row must name who cancelled it.
      ...(status === "cancelled" ? {
        cancelled_by_staff_id: adminId,
        cancellation_reason_id: (await prisma.cancellationReason.findFirstOrThrow()).reason_id,
      } : {}),
    },
  });
}

async function block(doctorId: string, start: Date, end: Date, reason = "Dept Meeting") {
  return prisma.timeBlock.create({
    data: { doctor_id: doctorId, blocked_by_staff_id: adminId, start_datetime: start, end_datetime: end, block_reason: reason },
  });
}

before(async () => {
  delete process.env.CLINIC_MOCK_NOW;
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;

  const passwordHash = await hashPassword(password);
  const admin = await prisma.staff.create({
    data: {
      full_name: `${marker} Admin`,
      email: `${marker}-admin@example.com`,
      phone_number: "0123456789",
      role: StaffRole.admin,
      password_hash: passwordHash,
    },
  });
  adminId = admin.staff_id;
  const login = (email: string) => fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  adminCookie = cookieFrom(await login(admin.email));

  const patient = await prisma.patient.create({
    data: {
      full_name: `${marker} Alina Patient`,
      email: `${marker}-patient@example.com`,
      phone_number: "0177001234",
      password_hash: passwordHash,
      date_of_birth: new Date("1990-01-01"),
      last_known_id_type: "MyKad",
      last_known_id_number: "900101145678",
    },
  });
  patientId = patient.patient_id;
  patientCookie = cookieFrom(await login(patient.email));
  suspendedId = (await prisma.patient.create({
    data: {
      full_name: `${marker} Suspended Patient`,
      email: `${marker}-suspended@example.com`,
      phone_number: "0177005555",
      password_hash: passwordHash,
      date_of_birth: new Date("1990-01-01"),
      account_status: "suspended",
      suspension_reason: "secret reason",
    },
  })).patient_id;

  doctorA = (await prisma.doctor.create({ data: { full_name: `${marker} b doctor` } })).doctor_id;
  doctorB = (await prisma.doctor.create({ data: { full_name: `${marker} A doctor` } })).doctor_id;
  deletedDoctor = (await prisma.doctor.create({
    data: { full_name: `${marker} deleted`, deleted_at: new Date() },
  })).doctor_id;
  typeId = (await prisma.appointmentType.create({
    data: { appointment_type: `${marker} Scaling`, default_duration_minutes: 60, is_active: true },
  })).appointment_type_id;
});

beforeEach(async () => {
  const doctors = { doctor_id: { in: [doctorA, doctorB, deletedDoctor] } };
  await prisma.appointment.deleteMany({ where: doctors });
  await prisma.timeBlock.deleteMany({ where: doctors });
});

after(async () => {
  delete process.env.CLINIC_MOCK_NOW;
  const doctors = { doctor_id: { in: [doctorA, doctorB, deletedDoctor] } };
  await prisma.appointment.deleteMany({ where: doctors });
  await prisma.timeBlock.deleteMany({ where: doctors });
  await prisma.auditLog.deleteMany({ where: { user_id: adminId } });
  await prisma.session.deleteMany({ where: { OR: [{ staff_id: adminId }, { patient_id: patientId }] } });
  await prisma.patient.deleteMany({ where: { email: { startsWith: marker } } });
  await prisma.staff.deleteMany({ where: { staff_id: adminId } });
  await prisma.doctor.deleteMany(({ where: doctors }));
  await prisma.appointmentType.deleteMany({ where: { appointment_type_id: typeId } });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

test("schedule lists active doctors by name, ignoring case, and leaves deleted ones out", async () => {
  const { body, mine } = await schedule();
  assert.equal(body.date, DAY);
  assert.deepEqual(body.window, { start: at("12:00").toISOString(), end: at("17:00").toISOString() });
  assert.deepEqual(mine.map((doctor) => doctor.doctor_id), [doctorB, doctorA]);
  assert.ok(mine.every((doctor) => doctor.status === null), "no status on a day that is not today");
});

test("schedule shows the day's appointments with end times and hides cancelled ones", async () => {
  const confirmed = await book(doctorA, "15:00");
  await book(doctorA, "13:00", "cancelled");
  const noShow = await book(doctorA, "12:00", "no_show");
  await book(deletedDoctor, "14:00");

  const { mine } = await schedule();
  const doctor = mine.find((entry) => entry.doctor_id === doctorA)!;
  assert.deepEqual(doctor.appointments.map((entry) => entry.appointment_id), [noShow.appointment_id, confirmed.appointment_id]);
  const card = doctor.appointments[1];
  assert.equal(card.scheduled_datetime, at("15:00").toISOString());
  assert.equal(card.end_datetime, at("16:00").toISOString());
  assert.equal(card.status, "confirmed");
  assert.deepEqual(card.appointment_type, { appointment_type_id: typeId, appointment_type: `${marker} Scaling` });
  assert.deepEqual(Object.keys(card.patient).sort(), ["email", "full_name", "patient_id", "phone_number"]);
});

test("schedule returns only blocks that overlap the PM window, with their real times", async () => {
  const meeting = await block(doctorA, at("14:00"), at("15:00"));
  const allDay = await block(doctorB, at("00:00"), new Date(at("00:00").getTime() + 24 * 3600_000), "Leave");
  await block(doctorA, at("08:00"), at("12:00"), "Morning only");
  await block(doctorA, at("17:00"), at("19:00"), "Evening only");
  await prisma.timeBlock.update({
    where: { block_id: (await block(doctorA, at("12:00"), at("12:30"), "Removed")).block_id },
    data: { deleted_at: new Date() },
  });

  const { mine } = await schedule();
  const a = mine.find((entry) => entry.doctor_id === doctorA)!;
  const b = mine.find((entry) => entry.doctor_id === doctorB)!;
  assert.deepEqual(a.blocks.map((entry) => entry.block_id), [meeting.block_id]);
  assert.equal(a.blocks[0].block_reason, "Dept Meeting");
  assert.deepEqual(b.blocks.map((entry) => entry.block_id), [allDay.block_id]);
  assert.equal(b.blocks[0].start_datetime, at("00:00").toISOString());
});

test("on today's date a doctor is away exactly while time off covers the current time", async () => {
  await block(doctorA, at("14:00"), at("15:00"));
  await block(doctorB, at("09:00"), at("10:00"), "Morning");

  const statusAt = async (hhmm: string) => withNow(at(hhmm).toISOString(), async () => {
    const { mine } = await schedule();
    return Object.fromEntries(mine.map((doctor) => [doctor.doctor_id, doctor.status]));
  });
  assert.deepEqual(await statusAt("13:59"), { [doctorA]: "available", [doctorB]: "available" });
  assert.deepEqual(await statusAt("14:00"), { [doctorA]: "away", [doctorB]: "available" });
  assert.deepEqual(await statusAt("14:10"), { [doctorA]: "away", [doctorB]: "available" });
  assert.deepEqual(await statusAt("15:00"), { [doctorA]: "available", [doctorB]: "available" });
  // A morning block that misses the PM grid still makes the doctor away while it runs.
  assert.deepEqual(await statusAt("09:30"), { [doctorA]: "available", [doctorB]: "away" });
});

test("schedule refuses a missing or impossible date and a patient", async () => {
  for (const query of ["", "?date=", "?date=2031-5-20", "?date=2031-02-30", "?date=tomorrow"]) {
    const response = await get(`/appointments/schedule${query}`);
    assert.equal(response.status, 400, query);
    assert.deepEqual(await response.json(), { error: "Invalid date" });
  }
  assert.equal((await get(`/appointments/schedule?date=${DAY}`, patientCookie)).status, 403);
});

type Found = { patient_id: string; account_status: string; id_type: string | null; id_last4: string | null } & Record<string, unknown>;
async function search(q: string): Promise<Found[]> {
  const response = await get(`/patients/search?q=${encodeURIComponent(q)}`);
  assert.equal(response.status, 200, q);
  return (await response.json() as { patients: Found[] }).patients;
}

test("patient search matches name, email, phone and ID number, case-insensitively", async () => {
  for (const q of [`${marker} ALINA`, `${marker}-patient@EXAMPLE`, "0177001234", "0101145678"]) {
    assert.ok((await search(q)).some((patient) => patient.patient_id === patientId), q);
  }
  const [found] = (await search(`${marker} alina`));
  assert.equal(found.id_type, "MyKad");
  assert.equal(found.id_last4, "5678");
  assert.deepEqual(Object.keys(found).sort(), [
    "account_status", "date_of_birth", "email", "full_name", "id_last4", "id_type", "patient_id", "phone_number",
  ]);
});

test("patient search includes suspended patients without their reason, and returns at most 10", async () => {
  const results = await search(marker);
  const suspended = results.find((patient) => patient.patient_id === suspendedId);
  assert.equal(suspended?.account_status, "suspended");
  assert.equal(JSON.stringify(results).includes("secret reason"), false);

  await prisma.patient.createMany({
    data: Array.from({ length: 11 }, (_, index) => ({
      full_name: `${marker} Extra ${index}`,
      email: `${marker}-extra-${index}@example.com`,
      phone_number: "0100000000",
      password_hash: "unused",
      date_of_birth: new Date("1990-01-01"),
    })),
  });
  assert.equal((await search(marker)).length, 10);
});

test("patient search needs 2 to 100 characters and an admin", async () => {
  for (const q of ["", " a ", "x".repeat(101)]) {
    const response = await get(`/patients/search?q=${encodeURIComponent(q)}`);
    assert.equal(response.status, 400, JSON.stringify(q));
    assert.deepEqual(await response.json(), { error: "Search must be 2 to 100 characters" });
  }
  assert.equal((await get("/patients/search?q=ali", patientCookie)).status, 403);
});

function staffBook(body: Record<string, unknown>): Promise<Response> {
  return fetch(`${baseUrl}/api/appointments`, {
    method: "POST",
    headers: { cookie: adminCookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("an admin books for a patient: confirmed, owned by the patient, audited on behalf", async () => {
  await withNow(at("10:00").toISOString(), async () => {
    const response = await staffBook({
      patient_id: patientId,
      doctor_id: doctorA,
      appointment_type_id: typeId,
      scheduled_datetime: at("14:30").toISOString(),
    });
    assert.equal(response.status, 201);
    const { appointment } = await response.json() as { appointment: { appointment_id: string; status: string; patient_id: string; booking_channel: string; patient: Record<string, unknown> } };
    assert.equal(appointment.status, "confirmed");
    assert.equal(appointment.patient_id, patientId);
    assert.equal(appointment.booking_channel, "online");
    assert.equal("password_hash" in appointment.patient, false);

    const audits = await prisma.auditLog.findMany({
      where: { user_id: adminId, resource: "/appointments", details: { path: ["appointment_id"], equals: appointment.appointment_id } },
    });
    assert.equal(audits.length, 1);
    assert.deepEqual(audits[0].details, { appointment_id: appointment.appointment_id, patient_id: patientId, on_behalf: true });

    const { mine } = await schedule();
    assert.ok(mine.find((doctor) => doctor.doctor_id === doctorA)!.appointments
      .some((entry) => entry.appointment_id === appointment.appointment_id));
  });
});

test("staff booking needs a patient_id and refuses a suspended patient", async () => {
  await withNow(at("10:00").toISOString(), async () => {
    const slot = { doctor_id: doctorA, appointment_type_id: typeId, scheduled_datetime: at("13:00").toISOString() };
    const missing = await staffBook(slot);
    assert.equal(missing.status, 400);
    assert.deepEqual(await missing.json(), { error: "patient_id is required for staff bookings" });
    assert.equal((await staffBook({ ...slot, patient_id: suspendedId })).status, 403);
    assert.equal(await prisma.appointment.count({ where: { doctor_id: doctorA } }), 0);
  });
});
