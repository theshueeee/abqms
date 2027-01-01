import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import { StaffRole } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/db";
import { consent, createDoctorWithId } from "./fixtures";
import { hashPassword } from "../src/auth/security";

const marker = `timeblock-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
let server: Server;
let baseUrl: string;
let doctorId: string;
let staffCookie: string;
let patientCookie: string;
let patientId: string;
const extraDoctorIds: string[] = [];

function email(label: string): string {
  return `${marker}-${label}@example.com`;
}

function cookieFrom(response: Response): string {
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, "expected a session cookie");
  return cookie;
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${baseUrl}${path}`, init);
}

/** A doctor with an empty calendar, so these tests don't depend on each other. */
async function createCalendarDoctor(): Promise<string> {
  const doctor = await prisma.doctor.create({ data: { full_name: `${marker} ${extraDoctorIds.length}` } });
  extraDoctorIds.push(doctor.doctor_id);
  return doctor.doctor_id;
}

async function createAppointment(forDoctor: string, start: string, status: "confirmed" | "checked_in" = "confirmed") {
  await prisma.appointment.create({
    data: {
      patient_id: patientId,
      appointment_type_id: "10000000-0000-4000-8000-000000000001",
      doctor_id: forDoctor,
      scheduled_datetime: new Date(start),
      booking_channel: "online",
      status,
    },
  });
}

async function addBlock(forDoctor: string, start: string, end: string): Promise<Response> {
  return request("/api/timeblocks", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: staffCookie },
    body: JSON.stringify({
      doctor_id: forDoctor,
      start_datetime: start,
      end_datetime: end,
      block_reason: "Medical leave",
      notes: "Private note",
    }),
  });
}

before(async () => {
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;

  const doctor = await prisma.staff.create({
    data: {
      full_name: "Time Block Admin",
      email: email("doctor"),
      phone_number: "0123456789",
      role: StaffRole.admin,
      password_hash: await hashPassword(password),
    },
  });
  doctorId = doctor.staff_id;
  await createDoctorWithId(doctorId, marker);
  const staffLogin = await request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: doctor.email, password }),
  });
  staffCookie = cookieFrom(staffLogin);

  const patientSignup = await request("/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...consent, full_name: "Time Block Patient",
      email: email("patient"),
      phone_number: "0123456789",
      date_of_birth: "1998-01-01",
      password,
    }),
  });
  patientCookie = cookieFrom(patientSignup);
  patientId = (await prisma.patient.findUniqueOrThrow({ where: { email: email("patient") } })).patient_id;
});

after(async () => {
  const doctorIds = [doctorId, ...extraDoctorIds];
  await prisma.appointment.deleteMany({ where: { doctor_id: { in: doctorIds } } });
  await prisma.timeBlock.deleteMany({ where: { doctor_id: { in: doctorIds } } });
  await prisma.doctor.deleteMany({ where: { doctor_id: { in: doctorIds } } });
  await prisma.auditLog.deleteMany({ where: { resource: { contains: "/timeblocks" } } });
  const staff = await prisma.staff.findMany({ where: { email: { startsWith: marker } }, select: { staff_id: true } });
  const patients = await prisma.patient.findMany({ where: { email: { startsWith: marker } }, select: { patient_id: true } });
  await prisma.session.deleteMany({
    where: { OR: [{ staff_id: { in: staff.map(({ staff_id }) => staff_id) } }, { patient_id: { in: patients.map(({ patient_id }) => patient_id) } }] },
  });
  await prisma.staff.deleteMany({ where: { staff_id: { in: staff.map(({ staff_id }) => staff_id) } } });
  await prisma.patient.deleteMany({ where: { patient_id: { in: patients.map(({ patient_id }) => patient_id) } } });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

test("staff can create, list, and release time blocks with half-open overlap rules", async () => {
  const create = await request("/api/timeblocks", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: staffCookie },
    body: JSON.stringify({
      doctor_id: doctorId,
      start_datetime: "2030-01-10T09:00:00.000Z",
      end_datetime: "2030-01-10T12:00:00.000Z",
      block_reason: "Annual leave",
    }),
  });
  assert.equal(create.status, 201);
  const block = (await create.json() as { timeblock: { block_id: string } }).timeblock;

  const touching = await request("/api/timeblocks", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: staffCookie },
    body: JSON.stringify({
      doctor_id: doctorId,
      start_datetime: "2030-01-10T12:00:00.000Z",
      end_datetime: "2030-01-10T13:00:00.000Z",
      block_reason: "Academic duty",
    }),
  });
  assert.equal(touching.status, 201);

  const overlapping = await request("/api/timeblocks", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: staffCookie },
    body: JSON.stringify({
      doctor_id: doctorId,
      start_datetime: "2030-01-10T11:00:00.000Z",
      end_datetime: "2030-01-10T13:00:00.000Z",
      block_reason: "Conflicting duty",
    }),
  });
  assert.equal(overlapping.status, 409);

  const release = await request(`/api/timeblocks/${block.block_id}`, {
    method: "DELETE",
    headers: { "content-type": "application/json", cookie: staffCookie },
    body: JSON.stringify({ confirm: true }),
  });
  assert.equal(release.status, 204);

  const repeatedRelease = await request(`/api/timeblocks/${block.block_id}`, {
    method: "DELETE",
    headers: { "content-type": "application/json", cookie: staffCookie },
    body: JSON.stringify({ confirm: true }),
  });
  assert.equal(repeatedRelease.status, 404);

  const audit = await prisma.auditLog.findMany({ where: { resource: `/timeblocks/${block.block_id}` } });
  assert.equal(audit.length, 1);
});

test("patients can read active blocks but cannot create or release them", async () => {
  const list = await request(`/api/timeblocks?doctor_id=${doctorId}`, { headers: { cookie: patientCookie } });
  assert.equal(list.status, 200);

  const create = await request("/api/timeblocks", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: patientCookie },
    body: JSON.stringify({
      doctor_id: doctorId,
      start_datetime: "2030-02-10T09:00:00.000Z",
      end_datetime: "2030-02-10T10:00:00.000Z",
      block_reason: "Unauthorized",
    }),
  });
  assert.equal(create.status, 403);
});

test("time off is refused over a booking even when an older confirmed appointment exists", async () => {
  const doctor = await createCalendarDoctor();
  await createAppointment(doctor, "2030-03-01T06:00:00.000Z");
  await createAppointment(doctor, "2030-03-20T06:00:00.000Z");

  const response = await addBlock(doctor, "2030-03-20T05:00:00.000Z", "2030-03-20T08:00:00.000Z");
  assert.equal(response.status, 409);
  assert.equal(await prisma.timeBlock.count({ where: { doctor_id: doctor } }), 0);

  // An appointment that ends exactly when the time off starts does not conflict.
  const after = await addBlock(doctor, "2030-03-20T06:30:00.000Z", "2030-03-20T08:00:00.000Z");
  assert.equal(after.status, 201);
});

test("time off locks the clinic-local day that booking and walk-ins lock", async () => {
  const doctor = await createCalendarDoctor();
  let pending: Promise<Response> | undefined;
  await prisma.$transaction(async (transaction) => {
    // 07:00 on 2 April in the clinic is still 1 April in UTC.
    await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${doctor}:2030-04-02`}))`;
    pending = addBlock(doctor, "2030-04-01T23:00:00.000Z", "2030-04-01T23:30:00.000Z");
    const first = await Promise.race([
      pending.then(() => "saved"),
      new Promise<string>((resolve) => setTimeout(resolve, 500, "waiting")),
    ]);
    assert.equal(first, "waiting");
  });
  assert.equal((await pending!).status, 201);
});

test("patients see only when a doctor is away, admins also see why", async () => {
  const doctor = await createCalendarDoctor();
  assert.equal((await addBlock(doctor, "2030-05-01T01:00:00.000Z", "2030-05-01T02:00:00.000Z")).status, 201);
  const list = async (cookie: string) => {
    const response = await request(`/api/timeblocks?doctor_id=${doctor}`, { headers: { cookie } });
    return (await response.json() as { timeblocks: Array<Record<string, unknown>> }).timeblocks[0];
  };

  assert.deepEqual(Object.keys(await list(patientCookie)).sort(), ["block_id", "doctor_id", "end_datetime", "start_datetime"]);
  const full = await list(staffCookie);
  assert.equal(full.block_reason, "Medical leave");
  assert.equal(full.notes, "Private note");
});

test("time off can start while checked-in patients are still waiting", async () => {
  const doctor = await createCalendarDoctor();
  await createAppointment(doctor, "2030-06-01T03:00:00.000Z", "checked_in");

  assert.equal((await addBlock(doctor, "2030-06-01T03:10:00.000Z", "2030-06-01T05:00:00.000Z")).status, 201);
  assert.equal(await prisma.appointment.count({ where: { doctor_id: doctor, status: "checked_in" } }), 1);
});
