import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import { StaffRole } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/db";
import { consent, createDoctorWithId } from "./fixtures";
import { hashPassword } from "../src/auth/security";

const marker = `appointment-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
const DEFAULT_APPOINTMENT_TYPE_ID = "10000000-0000-4000-8000-000000000001";
const DEFAULT_DOCTOR_ID = "20000000-0000-4000-8000-000000000001";
let server: Server;
let baseUrl: string;
let doctorId: string;
let patientId: string;
let appointmentTypeId: string;
let patientCookie: string;
let staffCookie: string;
let otherPatientId: string;
let otherPatientCookie: string;
let cancellationReasonId: string;

const CHECKIN_SLOT = "2030-02-10T05:00:00.000Z"; // 13:00 Asia/Kuala_Lumpur

function email(label: string): string {
  return `${marker}-${label}@example.com`;
}

// Runs a block against a fixed clinic clock and restores the previous value.
const queueDoctorIds: string[] = [];

async function withClinicNow<T>(iso: string, run: () => Promise<T>): Promise<T> {
  const previous = process.env.CLINIC_MOCK_NOW;
  process.env.CLINIC_MOCK_NOW = iso;
  try {
    return await run();
  } finally {
    if (previous === undefined) {
      delete process.env.CLINIC_MOCK_NOW;
    } else {
      process.env.CLINIC_MOCK_NOW = previous;
    }
  }
}

// Creates an appointment directly so check-in tests control the exact schedule.
// A `cancelled` row must satisfy the cancel contract (OQ-09): a reason and
// exactly one actor are enforced by database CHECK constraints.
async function createAppointment(
  scheduledDatetime: string,
  ownerPatientId: string,
  status = "confirmed",
): Promise<string> {
  const appointment = await prisma.appointment.create({
    data: {
      patient_id: ownerPatientId,
      appointment_type_id: appointmentTypeId,
      doctor_id: doctorId,
      scheduled_datetime: new Date(scheduledDatetime),
      booking_channel: "online",
      status: status as never,
      ...(status === "cancelled"
        ? {
            cancellation_reason_id: cancellationReasonId,
            cancelled_by_patient_id: ownerPatientId,
          }
        : {}),
    },
  });
  return appointment.appointment_id;
}

async function checkin(
  appointmentId: string,
  cookie: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await request(`/api/appointments/${appointmentId}/checkin`, {
    method: "POST",
    headers: { cookie },
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

function cookieFrom(response: Response): string {
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, "expected a session cookie");
  return cookie;
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${baseUrl}${path}`, init);
}

// The patient row is embedded in these responses; its password hash must not be.
function assertNoPasswordHash(body: unknown): void {
  const json = JSON.stringify(body);
  assert.match(json, /"patient":\{/, "expected the response to embed a patient");
  assert.doesNotMatch(json, /password_hash/);
}

before(async () => {
  process.env.CLINIC_MOCK_NOW = "2029-01-10T07:00:00.000Z";
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;

  const doctor = await prisma.staff.create({
    data: {
      full_name: "Appointment Doctor",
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
      ...consent, full_name: "Appointment Patient",
      email: email("patient"),
      phone_number: "0123456789",
      date_of_birth: "1998-01-01",
      password,
    }),
  });
  patientCookie = cookieFrom(patientSignup);
  const patient = await prisma.patient.findUniqueOrThrow({ where: { email: email("patient") } });
  patientId = patient.patient_id;

  const otherSignup = await request("/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...consent, full_name: "Other Patient",
      email: email("other"),
      phone_number: "0123456789",
      date_of_birth: "1995-05-05",
      password,
    }),
  });
  otherPatientCookie = cookieFrom(otherSignup);
  const other = await prisma.patient.findUniqueOrThrow({ where: { email: email("other") } });
  otherPatientId = other.patient_id;

  const appointmentType = await prisma.appointmentType.create({
    data: {
      appointment_type: "General Checkup",
      default_duration_minutes: 30,
      is_active: true,
    },
  });
  appointmentTypeId = appointmentType.appointment_type_id;

  // Seeded by the F-06 migration; used to satisfy the cancel contract (OQ-09).
  const cancellationReason = await prisma.cancellationReason.findFirstOrThrow({
    where: { is_active: true, is_system: false },
  });
  cancellationReasonId = cancellationReason.reason_id;
});

after(async () => {
  delete process.env.CLINIC_MOCK_NOW;
  await prisma.queueTicket.deleteMany({
    where: { patient_id: { in: [patientId, otherPatientId] } },
  });
  await prisma.appointment.deleteMany({
    where: { patient_id: { in: [patientId, otherPatientId] } },
  });
  await prisma.timeBlock.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.appointmentType.deleteMany({ where: { appointment_type_id: appointmentTypeId } });
  await prisma.auditLog.deleteMany({ where: { resource: "/appointments" } });
  await prisma.auditLog.deleteMany({ where: { resource: { startsWith: "/appointments/" } } });
  await prisma.session.deleteMany({
    where: {
      OR: [{ patient_id: patientId }, { patient_id: otherPatientId }, { staff_id: doctorId }],
    },
  });
  await prisma.patient.deleteMany({
    where: { patient_id: { in: [patientId, otherPatientId] } },
  });
  await prisma.doctor.deleteMany({ where: { doctor_id: { in: [doctorId, ...queueDoctorIds] } } });
  await prisma.staff.deleteMany({ where: { staff_id: doctorId } });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

test("availability excludes occupied and blocked PM slots", async () => {
  const scheduled = "2030-01-10T05:00:00.000Z";
  const booking = await request("/api/appointments", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: patientCookie },
    body: JSON.stringify({
      appointment_type_id: appointmentTypeId,
      doctor_id: doctorId,
      scheduled_datetime: scheduled,
    }),
  });
  assert.equal(booking.status, 201);

  const conflictingBlock = await request("/api/timeblocks", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: staffCookie },
    body: JSON.stringify({
      doctor_id: doctorId,
      start_datetime: "2030-01-10T05:00:00.000Z",
      end_datetime: "2030-01-10T06:00:00.000Z",
      block_reason: "Conflicts with appointment",
    }),
  });
  assert.equal(conflictingBlock.status, 409);

  const block = await request("/api/timeblocks", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: staffCookie },
    body: JSON.stringify({
      doctor_id: doctorId,
      start_datetime: "2030-01-10T05:30:00.000Z",
      end_datetime: "2030-01-10T06:30:00.000Z",
      block_reason: "Academic duty",
    }),
  });
  if (block.status !== 201) {
    throw new Error(`allowed block failed: ${block.status} ${await block.text()}`);
  }

  const availability = await request(
    `/api/appointments/availability?date=2030-01-10&doctor_id=${doctorId}&appointment_type_id=${appointmentTypeId}`,
    { headers: { cookie: patientCookie } },
  );
  assert.equal(availability.status, 200);
  const payload = await availability.json() as { slots: Array<{ scheduled_datetime: string }> };
  assert.equal(payload.slots.some((slot) => slot.scheduled_datetime === scheduled), false);

  const repeated = await request("/api/appointments", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: patientCookie },
    body: JSON.stringify({
      appointment_type_id: appointmentTypeId,
      doctor_id: doctorId,
      scheduled_datetime: scheduled,
    }),
  });
  assert.equal(repeated.status, 409);
});

test("patients list only their own appointments and reference data is readable", async () => {
  const own = await request("/api/appointments", { headers: { cookie: patientCookie } });
  assert.equal(own.status, 200);
  const ownPayload = await own.json() as { appointments: Array<{ patient_id: string }> };
  assert.ok(ownPayload.appointments.every((appointment) => appointment.patient_id === patientId));

  const types = await request("/api/appointment-types", { headers: { cookie: patientCookie } });
  assert.equal(types.status, 200);
  const doctors = await request("/api/doctors", { headers: { cookie: patientCookie } });
  assert.equal(doctors.status, 200);
});

test("availability resolves default resources and excludes elapsed PM slots", async () => {
  const previousMockNow = process.env.CLINIC_MOCK_NOW;
  process.env.CLINIC_MOCK_NOW = "2030-01-10T05:30:00.000Z"; // 13:30 Asia/Kuala_Lumpur
  try {
    const availability = await request("/api/appointments/availability?date=2030-01-10", {
      headers: { cookie: patientCookie },
    });
    assert.equal(availability.status, 200);
    const payload = await availability.json() as {
      slots: Array<{ scheduled_datetime: string }>;
      appointment_type: { appointment_type_id: string };
      doctor: { doctor_id: string };
    };
    assert.equal(payload.appointment_type.appointment_type_id, DEFAULT_APPOINTMENT_TYPE_ID);
    assert.equal(payload.doctor.doctor_id, DEFAULT_DOCTOR_ID);
    assert.deepEqual(
      payload.slots.map((slot) => slot.scheduled_datetime),
      [
        "2030-01-10T06:00:00.000Z",
        "2030-01-10T06:30:00.000Z",
        "2030-01-10T07:00:00.000Z",
        "2030-01-10T07:30:00.000Z",
        "2030-01-10T08:00:00.000Z",
        "2030-01-10T08:30:00.000Z",
      ],
    );
  } finally {
    if (previousMockNow === undefined) {
      delete process.env.CLINIC_MOCK_NOW;
    } else {
      process.env.CLINIC_MOCK_NOW = previousMockNow;
    }
  }
});

test("booking resolves defaults and is not gated by the current PM clock", async () => {
  const previousMockNow = process.env.CLINIC_MOCK_NOW;
  process.env.CLINIC_MOCK_NOW = "2030-01-11T15:00:00.000Z"; // 23:00 Asia/Kuala_Lumpur
  try {
    const booking = await request("/api/appointments", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: patientCookie },
      body: JSON.stringify({ scheduled_datetime: "2030-01-14T04:00:00.000Z" }),
    });
    if (booking.status !== 201) {
      throw new Error(`default booking failed: ${booking.status} ${await booking.text()}`);
    }
    const payload = await booking.json() as {
      appointment: {
        appointment_type_id: string;
        doctor_id: string;
        scheduled_datetime: string;
        status: string;
      };
    };
    assert.equal(payload.appointment.appointment_type_id, DEFAULT_APPOINTMENT_TYPE_ID);
    assert.equal(payload.appointment.doctor_id, DEFAULT_DOCTOR_ID);
    assert.equal(payload.appointment.scheduled_datetime, "2030-01-14T04:00:00.000Z");
    assert.equal(payload.appointment.status, "confirmed");
  } finally {
    if (previousMockNow === undefined) {
      delete process.env.CLINIC_MOCK_NOW;
    } else {
      process.env.CLINIC_MOCK_NOW = previousMockNow;
    }
  }
});

test("patients cannot book, move to, or see slots on a weekend; staff still can", async () => {
  const headers = (cookie: string) => ({ "content-type": "application/json", cookie });
  const book = (cookie: string, scheduled: string, extra = {}) =>
    request("/api/appointments", {
      method: "POST",
      headers: headers(cookie),
      body: JSON.stringify({
        appointment_type_id: appointmentTypeId, doctor_id: doctorId, scheduled_datetime: scheduled, ...extra,
      }),
    });
  const slotsOn = async (cookie: string, date: string) => {
    const response = await request(`/api/appointments/availability?date=${date}&doctor_id=${doctorId}`, {
      headers: { cookie },
    });
    assert.equal(response.status, 200);
    return ((await response.json()) as { slots: unknown[] }).slots.length;
  };
  const saturday = "2030-01-19";
  const sunday = "2030-01-20";
  const visitId = await createAppointment("2030-01-18T05:00:00.000Z", patientId);

  for (const day of [saturday, sunday]) {
    assert.equal(await slotsOn(patientCookie, day), 0);
    assert.ok((await slotsOn(staffCookie, day)) > 0);

    const moved = await request(`/api/appointments/${visitId}/reschedule`, {
      method: "PATCH",
      headers: headers(patientCookie),
      body: JSON.stringify({ scheduled_datetime: `${day}T05:00:00.000Z` }),
    });
    for (const refused of [await book(patientCookie, `${day}T05:00:00.000Z`), moved]) {
      assert.equal(refused.status, 409);
      assert.deepEqual(await refused.json(), { error: "Appointments cannot be booked on weekends" });
    }
  }
  const visit = await prisma.appointment.findUniqueOrThrow({ where: { appointment_id: visitId } });
  assert.equal(visit.scheduled_datetime.toISOString(), "2030-01-18T05:00:00.000Z");

  assert.ok((await slotsOn(patientCookie, "2030-01-21")) > 0);
  assert.equal((await book(patientCookie, "2030-01-21T05:00:00.000Z")).status, 201);
  assert.equal((await book(staffCookie, `${saturday}T05:00:00.000Z`, { patient_id: patientId })).status, 201);
});

test("check-in succeeds inside the window and records the transition", async () => {
  const appointmentId = await createAppointment(CHECKIN_SLOT, patientId);
  // 13:10 Asia/Kuala_Lumpur — ten minutes after the slot time.
  const result = await withClinicNow("2030-02-10T05:10:00.000Z", () =>
    checkin(appointmentId, patientCookie),
  );
  assert.equal(result.status, 200);
  const appointment = result.body.appointment as { status: string };
  assert.equal(appointment.status, "checked_in");

  const audit = await prisma.auditLog.findFirst({
    where: { resource: `/appointments/${appointmentId}/checkin` },
  });
  assert.ok(audit, "expected a check-in audit row");
  const details = audit.details as { outcome?: string };
  assert.equal(details.outcome, "checked_in");
  const ticket = await prisma.queueTicket.findUnique({
    where: { appointment_id: appointmentId },
  });
  assert.ok(ticket, "expected a queue ticket projection");
  assert.equal(ticket.queue_status, "waiting");
  assert.equal(ticket.checkin_method, "manual");
  // The DATE column holds the clinic's calendar day of the slot, not the day before.
  const [stored] = await prisma.$queryRaw<{ day: string }[]>`
    SELECT "queue_date"::text AS day FROM "QueueTicket" WHERE "ticket_id" = ${ticket.ticket_id}::uuid`;
  assert.equal(stored.day, "2030-02-10");
});

test("check-in window boundary is inclusive at exactly 15 minutes", async () => {
  const appointmentId = await createAppointment(CHECKIN_SLOT, patientId);
  // 13:15 Asia/Kuala_Lumpur — exactly 15 minutes after the slot time.
  const result = await withClinicNow("2030-02-10T05:15:00.000Z", () =>
    checkin(appointmentId, patientCookie),
  );
  assert.equal(result.status, 200);
  const appointment = result.body.appointment as { status: string };
  assert.equal(appointment.status, "checked_in");
});

test("check-in one millisecond past the window marks a no-show and prompts a reschedule", async () => {
  const appointmentId = await createAppointment(CHECKIN_SLOT, patientId);
  const result = await withClinicNow("2030-02-10T05:15:00.001Z", () =>
    checkin(appointmentId, patientCookie),
  );
  assert.equal(result.status, 409);
  assert.equal(result.body.reschedule_required, true);
  const appointment = result.body.appointment as { status: string };
  assert.equal(appointment.status, "no_show");

  const audit = await prisma.auditLog.findFirst({
    where: { resource: `/appointments/${appointmentId}/checkin` },
  });
  assert.ok(audit, "expected a no-show audit row");
  const details = audit.details as { outcome?: string };
  assert.equal(details.outcome, "no_show");
});

test("check-in opens exactly 15 minutes before the scheduled time", async () => {
  const appointmentId = await createAppointment(CHECKIN_SLOT, patientId);
  // 12:45 Asia/Kuala_Lumpur.
  const result = await withClinicNow("2030-02-10T04:45:00.000Z", () =>
    checkin(appointmentId, patientCookie),
  );
  assert.equal(result.status, 200);
  assert.equal((result.body.appointment as { status: string }).status, "checked_in");
  const ticket = await prisma.queueTicket.findUniqueOrThrow({ where: { appointment_id: appointmentId } });
  assert.equal(ticket.queue_status, "waiting");
  assert.equal(ticket.arrived_at?.toISOString(), "2030-02-10T04:45:00.000Z");
});

test("check-in is refused one millisecond before it opens", async () => {
  const appointmentId = await createAppointment(CHECKIN_SLOT, patientId);
  const result = await withClinicNow("2030-02-10T04:44:59.999Z", () =>
    checkin(appointmentId, patientCookie),
  );
  assert.equal(result.status, 409);
  assert.match(String(result.body.error), /Check-in opens 15 minutes before the scheduled time/);
  const stored = await prisma.appointment.findUniqueOrThrow({
    where: { appointment_id: appointmentId },
  });
  assert.equal(stored.status, "confirmed");
});

test("check-in is refused for terminal appointment statuses", async () => {
  for (const status of ["cancelled", "no_show", "completed"]) {
    const appointmentId = await createAppointment(CHECKIN_SLOT, patientId, status);
    const result = await withClinicNow("2030-02-10T05:05:00.000Z", () =>
      checkin(appointmentId, patientCookie),
    );
    assert.equal(result.status, 409, `expected ${status} to be refused`);
    assert.match(String(result.body.error), /cannot be checked in from status/);
    const stored = await prisma.appointment.findUniqueOrThrow({
      where: { appointment_id: appointmentId },
    });
    assert.equal(stored.status, status);
  }
});

test("repeat check-in on a checked-in appointment is refused", async () => {
  const appointmentId = await createAppointment(CHECKIN_SLOT, patientId);
  const first = await withClinicNow("2030-02-10T05:05:00.000Z", () =>
    checkin(appointmentId, patientCookie),
  );
  assert.equal(first.status, 200);

  const second = await withClinicNow("2030-02-10T05:06:00.000Z", () =>
    checkin(appointmentId, patientCookie),
  );
  assert.equal(second.status, 409);
  assert.match(String(second.body.error), /already checked in/);
});

/** A doctor with an empty queue, holding today's appointments for the test patient. */
async function createQueueDay(count: number): Promise<{ doctor: string; ids: string[] }> {
  const { doctor_id } = await prisma.doctor.create({ data: { full_name: `${marker} queue ${queueDoctorIds.length}` } });
  queueDoctorIds.push(doctor_id);
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const appointment = await prisma.appointment.create({
      data: {
        patient_id: patientId,
        appointment_type_id: appointmentTypeId,
        doctor_id,
        scheduled_datetime: new Date(CHECKIN_SLOT),
        booking_channel: "online",
      },
    });
    ids.push(appointment.appointment_id);
  }
  return { doctor: doctor_id, ids };
}

test("a failed queue ticket leaves the visit confirmed with no ticket", async () => {
  const { doctor, ids: [first, second] } = await createQueueDay(2);
  const attempt = (id: string) => withClinicNow(CHECKIN_SLOT, () => checkin(id, patientCookie));
  assert.equal((await attempt(first)).status, 200);
  // The first ticket takes B-002, so the next check-in fails on the unique queue number.
  await prisma.queueTicket.update({ where: { appointment_id: first }, data: { queue_number: "B-002" } });

  assert.equal((await attempt(second)).status, 500);
  const appointment = await prisma.appointment.findUniqueOrThrow({ where: { appointment_id: second } });
  assert.equal(appointment.status, "confirmed");
  assert.equal(await prisma.queueTicket.count({ where: { doctor_id: doctor } }), 1);
});

test("parallel check-ins receive different queue numbers", async () => {
  const { doctor, ids } = await createQueueDay(5);
  const results = await withClinicNow(CHECKIN_SLOT, () => Promise.all(ids.map((id) => checkin(id, patientCookie))));
  assert.deepEqual(results.map((result) => result.status), [200, 200, 200, 200, 200]);
  const tickets = await prisma.queueTicket.findMany({ where: { doctor_id: doctor } });
  assert.deepEqual(
    tickets.map((ticket) => ticket.queue_number).sort(),
    ["B-001", "B-002", "B-003", "B-004", "B-005"],
  );
});

test("two check-ins of one visit at once create one ticket", async () => {
  const { doctor, ids: [only] } = await createQueueDay(1);
  const results = await withClinicNow(CHECKIN_SLOT, () =>
    Promise.all([checkin(only, patientCookie), checkin(only, staffCookie)]));
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
  assert.equal(await prisma.queueTicket.count({ where: { doctor_id: doctor } }), 1);
});

test("a patient cannot check in another patient's appointment", async () => {
  const appointmentId = await createAppointment(CHECKIN_SLOT, patientId);
  const result = await withClinicNow("2030-02-10T05:05:00.000Z", () =>
    checkin(appointmentId, otherPatientCookie),
  );
  assert.equal(result.status, 403);
  const stored = await prisma.appointment.findUniqueOrThrow({
    where: { appointment_id: appointmentId },
  });
  assert.equal(stored.status, "confirmed");
});

test("staff can check in any patient's appointment", async () => {
  const appointmentId = await createAppointment(CHECKIN_SLOT, otherPatientId);
  const result = await withClinicNow("2030-02-10T05:05:00.000Z", () =>
    checkin(appointmentId, staffCookie),
  );
  assert.equal(result.status, 200);
  const appointment = result.body.appointment as { status: string; patient_id: string };
  assert.equal(appointment.status, "checked_in");
  assert.equal(appointment.patient_id, otherPatientId);
});

test("list and booking responses never include the patient's password hash", async () => {
  const booking = await request("/api/appointments", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: patientCookie },
    body: JSON.stringify({
      appointment_type_id: appointmentTypeId,
      doctor_id: doctorId,
      scheduled_datetime: "2030-02-11T05:00:00.000Z",
    }),
  });
  assert.equal(booking.status, 201);
  assertNoPasswordHash(await booking.json());

  for (const cookie of [patientCookie, staffCookie]) {
    const list = await request("/api/appointments", { headers: { cookie } });
    assert.equal(list.status, 200);
    assertNoPasswordHash(await list.json());
  }
});

test("check-in responses never include the patient's password hash", async () => {
  const appointmentId = await createAppointment(CHECKIN_SLOT, patientId);
  const attempt = (iso: string) => withClinicNow(iso, () => checkin(appointmentId, patientCookie));

  const early = await attempt("2030-02-10T04:44:00.000Z");
  assert.equal(early.status, 409);
  assertNoPasswordHash(early.body);

  const success = await attempt("2030-02-10T05:05:00.000Z");
  assert.equal(success.status, 200);
  assertNoPasswordHash(success.body);

  const repeat = await attempt("2030-02-10T05:06:00.000Z");
  assert.equal(repeat.status, 409);
  assertNoPasswordHash(repeat.body);

  const lateId = await createAppointment(CHECKIN_SLOT, patientId);
  const late = await withClinicNow("2030-02-10T05:16:00.000Z", () => checkin(lateId, patientCookie));
  assert.equal(late.status, 409);
  assert.equal(late.body.reschedule_required, true);
  assertNoPasswordHash(late.body);

  // The late attempt left it no_show, which is refused as a terminal status.
  const terminal = await withClinicNow("2030-02-10T05:17:00.000Z", () => checkin(lateId, staffCookie));
  assert.equal(terminal.status, 409);
  assertNoPasswordHash(terminal.body);
});

test("check-in on an unknown appointment is refused", async () => {
  const response = await request("/api/appointments/00000000-0000-4000-8000-000000000099/checkin", {
    method: "POST",
    headers: { cookie: patientCookie },
  });
  assert.equal(response.status, 404);
});

test("the appointment list carries the clinic clock", async () => {
  const now = "2030-02-10T04:50:00.000Z";
  const response = await withClinicNow(now, () =>
    request("/api/appointments", { headers: { cookie: patientCookie } }));
  assert.equal(response.status, 200);
  assert.equal(((await response.json()) as { now: string }).now, now);
});
