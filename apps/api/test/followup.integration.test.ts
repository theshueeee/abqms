import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { AppointmentStatus, StaffRole } from "@prisma/client";
import { createApp } from "../src/app";
import { hashPassword } from "../src/auth/security";
import { prisma } from "../src/db";

// F-16: an admin books a follow-up to a completed visit.
const marker = `followup-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
const VISIT_DAY = "2031-06-09";
const DAY = "2031-06-10";
const at = (hhmm: string, date = DAY) => new Date(`${date}T${hhmm}:00+08:00`);
const NOW = at("10:00").toISOString();

let server: Server;
let baseUrl: string;
let adminId: string;
let adminCookie: string;
let patientId: string;
let patientCookie: string;
let doctorId: string;
let otherDoctorId: string;
let typeId: string;

type Appointment = {
  appointment_id: string;
  patient_id: string;
  doctor_id: string;
  appointment_type_id: string;
  status: string;
  booking_channel: string;
  is_follow_up: boolean;
  parent_appointment_id: string | null;
  patient: Record<string, unknown>;
};

function cookieFrom(response: Response): string {
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, "expected a session cookie");
  return cookie;
}

async function visit(status: AppointmentStatus = "completed", options: { doctor?: string; parent?: string } = {}) {
  return prisma.appointment.create({
    data: {
      patient_id: patientId,
      appointment_type_id: typeId,
      doctor_id: options.doctor ?? doctorId,
      scheduled_datetime: at("15:00", VISIT_DAY),
      booking_channel: "walk_in",
      status,
      ...(options.parent ? { is_follow_up: true, parent_appointment_id: options.parent } : {}),
      ...(status === "cancelled" ? {
        cancelled_by_staff_id: adminId,
        cancellation_reason_id: (await prisma.cancellationReason.findFirstOrThrow()).reason_id,
      } : {}),
    },
  });
}

function followUp(parentId: string, body: Record<string, unknown>, cookie = adminCookie): Promise<Response> {
  return fetch(`${baseUrl}/api/appointments/${parentId}/follow-up`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function created(response: Response): Promise<Appointment> {
  assert.equal(response.status, 201);
  return (await response.json() as { appointment: Appointment }).appointment;
}

before(async () => {
  process.env.CLINIC_MOCK_NOW = NOW;
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;

  const passwordHash = await hashPassword(password);
  const login = (email: string) => fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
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
  adminCookie = cookieFrom(await login(admin.email));
  const patient = await prisma.patient.create({
    data: {
      full_name: `${marker} Patient`,
      email: `${marker}-patient@example.com`,
      phone_number: "0177001234",
      password_hash: passwordHash,
      date_of_birth: new Date("1990-01-01"),
    },
  });
  patientId = patient.patient_id;
  patientCookie = cookieFrom(await login(patient.email));
  doctorId = (await prisma.doctor.create({ data: { full_name: `${marker} Doctor` } })).doctor_id;
  otherDoctorId = (await prisma.doctor.create({ data: { full_name: `${marker} Other` } })).doctor_id;
  typeId = (await prisma.appointmentType.create({
    data: { appointment_type: `${marker} Review`, default_duration_minutes: 30, is_active: true },
  })).appointment_type_id;
});

beforeEach(async () => {
  process.env.CLINIC_MOCK_NOW = NOW;
  const doctors = { doctor_id: { in: [doctorId, otherDoctorId] } };
  // Unlink first: a follow-up references its parent.
  await prisma.appointment.updateMany({ where: doctors, data: { parent_appointment_id: null } });
  await prisma.appointment.deleteMany({ where: doctors });
  await prisma.timeBlock.deleteMany({ where: doctors });
  await prisma.doctor.updateMany({ where: { doctor_id: { in: [doctorId, otherDoctorId] } }, data: { deleted_at: null } });
  await prisma.patient.update({ where: { patient_id: patientId }, data: { account_status: "active" } });
});

after(async () => {
  delete process.env.CLINIC_MOCK_NOW;
  const doctors = { doctor_id: { in: [doctorId, otherDoctorId] } };
  await prisma.appointment.updateMany({ where: doctors, data: { parent_appointment_id: null } });
  await prisma.appointment.deleteMany({ where: doctors });
  await prisma.timeBlock.deleteMany({ where: doctors });
  await prisma.auditLog.deleteMany({ where: { user_id: adminId } });
  await prisma.session.deleteMany({ where: { OR: [{ staff_id: adminId }, { patient_id: patientId }] } });
  await prisma.patient.deleteMany({ where: { patient_id: patientId } });
  await prisma.staff.deleteMany({ where: { staff_id: adminId } });
  await prisma.doctor.deleteMany({ where: doctors });
  await prisma.appointmentType.deleteMany({ where: { appointment_type_id: typeId } });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

test("a follow-up to a completed visit is confirmed, linked, for that patient and doctor, and audited", async () => {
  const parent = await visit();
  const appointment = await created(await followUp(parent.appointment_id, {
    appointment_type_id: typeId,
    scheduled_datetime: at("14:30").toISOString(),
  }));
  assert.equal(appointment.status, "confirmed");
  assert.equal(appointment.booking_channel, "online");
  assert.equal(appointment.is_follow_up, true);
  assert.equal(appointment.parent_appointment_id, parent.appointment_id);
  assert.equal(appointment.patient_id, patientId);
  assert.equal(appointment.doctor_id, doctorId, "defaults to the visit's doctor");
  assert.equal("password_hash" in appointment.patient, false);

  const audits = await prisma.auditLog.findMany({
    where: { user_id: adminId, resource: `/appointments/${parent.appointment_id}/follow-up` },
  });
  assert.equal(audits.length, 1);
  assert.deepEqual(audits[0].details, {
    appointment_id: appointment.appointment_id,
    parent_appointment_id: parent.appointment_id,
    patient_id: patientId,
    on_behalf: true,
  });
});

test("another doctor can be chosen, and a visit can have several follow-ups", async () => {
  const parent = await visit();
  const first = await created(await followUp(parent.appointment_id, { scheduled_datetime: at("13:00").toISOString() }));
  const second = await created(await followUp(parent.appointment_id, {
    doctor_id: otherDoctorId,
    appointment_type_id: typeId,
    scheduled_datetime: at("13:00").toISOString(),
  }));
  assert.equal(second.doctor_id, otherDoctorId);
  assert.equal(first.parent_appointment_id, parent.appointment_id);
  assert.equal(second.parent_appointment_id, parent.appointment_id);
});

test("a completed follow-up can have its own follow-up, which points at it", async () => {
  const original = await visit();
  const middle = await visit("completed", { parent: original.appointment_id });
  const next = await created(await followUp(middle.appointment_id, {
    appointment_type_id: typeId,
    scheduled_datetime: at("16:00").toISOString(),
  }));
  assert.equal(next.parent_appointment_id, middle.appointment_id);
});

test("only a completed visit can be followed up", async () => {
  for (const status of ["pending", "confirmed", "checked_in", "cancelled", "no_show"] as const) {
    const parent = await visit(status);
    const response = await followUp(parent.appointment_id, { scheduled_datetime: at("14:00").toISOString() });
    assert.equal(response.status, 409, status);
    assert.deepEqual(await response.json(), { error: "Only a completed visit can have a follow-up" });
  }
  assert.equal(await prisma.appointment.count({ where: { doctor_id: doctorId, is_follow_up: true } }), 0);
});

test("unknown and malformed visits, bad bodies and a patient are refused", async () => {
  const slot = { scheduled_datetime: at("14:00").toISOString() };
  assert.equal((await followUp("00000000-0000-4000-8000-000000000000", slot)).status, 404);
  assert.equal((await followUp("not-a-uuid", slot)).status, 400);
  const parent = await visit();
  assert.equal((await followUp(parent.appointment_id, {})).status, 400);
  assert.equal((await followUp(parent.appointment_id, slot, patientCookie)).status, 403);
});

test("every booking rule applies: taken, blocked, past, off-grid and outside PM slots", async () => {
  const parent = await visit();
  await created(await followUp(parent.appointment_id, { appointment_type_id: typeId, scheduled_datetime: at("14:00").toISOString() }));
  const cases: Array<[string, number, string]> = [
    [at("14:00").toISOString(), 409, "Time slot is already taken"],
    [at("09:00").toISOString(), 409, "Scheduled time must be within PM hours"],
    [at("14:15").toISOString(), 400, "Scheduled time must use the 30-minute slot grid"],
    [at("14:00", VISIT_DAY).toISOString(), 400, "Scheduled time must be in the future"],
  ];
  await prisma.timeBlock.create({
    data: { doctor_id: doctorId, blocked_by_staff_id: adminId, start_datetime: at("16:00"), end_datetime: at("17:00"), block_reason: "Leave" },
  });
  cases.push([at("16:00").toISOString(), 409, "Time slot overlaps an active time block"]);
  for (const [scheduled, status, error] of cases) {
    const response = await followUp(parent.appointment_id, { appointment_type_id: typeId, scheduled_datetime: scheduled });
    assert.equal(response.status, status, scheduled);
    assert.deepEqual(await response.json(), { error }, scheduled);
  }
});

test("a suspended patient and a removed doctor are refused", async () => {
  const parent = await visit();
  const slot = { appointment_type_id: typeId, scheduled_datetime: at("15:00").toISOString() };
  await prisma.patient.update({ where: { patient_id: patientId }, data: { account_status: "suspended" } });
  assert.equal((await followUp(parent.appointment_id, slot)).status, 403);
  await prisma.patient.update({ where: { patient_id: patientId }, data: { account_status: "flagged" } });
  await prisma.doctor.update({ where: { doctor_id: doctorId }, data: { deleted_at: new Date() } });
  const gone = await followUp(parent.appointment_id, slot);
  assert.equal(gone.status, 404);
  assert.deepEqual(await gone.json(), { error: "Doctor not found" });
  // A flagged patient can still be booked, with a doctor who is still here.
  await created(await followUp(parent.appointment_id, { ...slot, doctor_id: otherDoctorId }));
});

test("the schedule and the patient's records show the link both ways", async () => {
  const parent = await visit();
  const child = await created(await followUp(parent.appointment_id, {
    appointment_type_id: typeId,
    scheduled_datetime: at("14:30").toISOString(),
  }));

  const schedule = await fetch(`${baseUrl}/api/appointments/schedule?date=${DAY}`, { headers: { cookie: adminCookie } });
  const body = await schedule.json() as {
    doctors: Array<{ doctor_id: string; appointments: Array<{ appointment_id: string; is_follow_up: boolean; parent: unknown }> }>;
  };
  const card = body.doctors.find((doctor) => doctor.doctor_id === doctorId)!.appointments
    .find((entry) => entry.appointment_id === child.appointment_id)!;
  assert.equal(card.is_follow_up, true);
  assert.deepEqual(card.parent, { appointment_id: parent.appointment_id, scheduled_datetime: parent.scheduled_datetime.toISOString() });

  const response = await fetch(`${baseUrl}/api/patients/me/records`, { headers: { cookie: patientCookie } });
  const { records } = await response.json() as {
    records: Array<{ appointment_id: string; parent: unknown; follow_ups: Array<Record<string, unknown>> }>;
  };
  const mine = Object.fromEntries(records.map((record) => [record.appointment_id, record]));
  assert.deepEqual(mine[child.appointment_id].parent, {
    appointment_id: parent.appointment_id,
    scheduled_datetime: parent.scheduled_datetime.toISOString(),
  });
  assert.deepEqual(mine[parent.appointment_id].follow_ups, [
    { appointment_id: child.appointment_id, scheduled_datetime: at("14:30").toISOString(), status: "confirmed" },
  ]);
  assert.equal(mine[parent.appointment_id].parent, null);
});
