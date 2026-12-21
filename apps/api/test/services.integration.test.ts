import assert from "node:assert/strict";
import { createServer, Server } from "node:http";
import { after, before, mock, test } from "node:test";
import { AppointmentStatus, QueueStatus, StaffRole } from "@prisma/client";
import { createApp } from "../src/app";
import { hashPassword } from "../src/auth/security";
import { prisma } from "../src/db";

// Some tests deactivate every other service, so test:unit runs this file after the others, not beside them.
const marker = `f04-services-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
const AM_NOW = "2030-04-11T03:00:00.000Z"; // 11:00 Asia/Kuala_Lumpur
const TODAY = new Date("2030-04-11T00:00:00.000Z"); // queue_date of 11 April, the clinic day
const UPCOMING = "2030-04-20T05:00:00.000Z";
const EARLIER = "2030-04-01T05:00:00.000Z";
const UNKNOWN_ID = "99999999-0000-4000-8000-000000000001";

type Service = {
  appointment_type_id: string;
  appointment_type: string;
  default_duration_minutes: number;
  is_active: boolean;
};
type Payload = {
  error?: string;
  blocking?: Record<string, number>;
  appointment_type?: Service;
  appointment_types?: Service[];
};

let server: Server;
let baseUrl: string;
let adminCookie: string;
let patientCookie: string;
let adminId: string;
let patientId: string;
let doctorId: string;
let sequence = 0;

function uniqueName(label = "service"): string {
  sequence += 1;
  return `${marker} ${label} ${sequence}`;
}

async function call(method: string, path: string, cookie?: string, body?: unknown) {
  const response = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Payload };
}

async function login(email: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, "expected a session cookie");
  return cookie;
}

function add(name: unknown, minutes: unknown = 30, cookie: string | undefined = adminCookie) {
  return call("POST", "/appointment-types", cookie, { appointment_type: name, default_duration_minutes: minutes });
}

function patch(id: string, changes: unknown, cookie: string | undefined = adminCookie) {
  return call("PATCH", `/appointment-types/${id}`, cookie, changes);
}

async function addService(name = uniqueName(), minutes = 30): Promise<Service> {
  const result = await add(name, minutes);
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return result.body.appointment_type!;
}

async function activeIds(): Promise<string[]> {
  const { status, body } = await call("GET", "/appointment-types", patientCookie);
  assert.equal(status, 200);
  return body.appointment_types!.map((row) => row.appointment_type_id);
}

/** Leaves only the given services active while `run` works, then restores the others. */
async function withOnlyActive(ids: string[], run: () => Promise<void>): Promise<void> {
  const others = await prisma.appointmentType.findMany({
    where: { is_active: true, appointment_type_id: { notIn: ids } },
  });
  const where = { appointment_type_id: { in: others.map((row) => row.appointment_type_id) } };
  await prisma.appointmentType.updateMany({ where, data: { is_active: false } });
  try {
    await run();
  } finally {
    await prisma.appointmentType.updateMany({ where, data: { is_active: true } });
  }
}

async function book(serviceId: string, status: AppointmentStatus, scheduled: string) {
  // Cancelled rows must carry an actor and a reason (database constraints).
  const cancellation = status === AppointmentStatus.cancelled
    ? {
        cancelled_by_patient_id: patientId,
        cancellation_reason_id: (await prisma.cancellationReason.findFirstOrThrow()).reason_id,
      }
    : {};
  return prisma.appointment.create({
    data: {
      ...cancellation,
      patient_id: patientId,
      appointment_type_id: serviceId,
      doctor_id: doctorId,
      scheduled_datetime: new Date(scheduled),
      booking_channel: "online",
      status,
    },
  });
}

before(async () => {
  process.env.CLINIC_MOCK_NOW = AM_NOW;
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;

  const contact = { phone_number: "0123456789", password_hash: await hashPassword(password) };
  const admin = await prisma.staff.create({
    data: { ...contact, full_name: `${marker} admin`, email: `${marker}-admin@example.com`, role: StaffRole.admin },
  });
  const patient = await prisma.patient.create({
    data: {
      ...contact,
      full_name: `${marker} patient`,
      email: `${marker}-patient@example.com`,
      date_of_birth: new Date("1995-01-01"),
    },
  });
  adminId = admin.staff_id;
  patientId = patient.patient_id;
  doctorId = (await prisma.doctor.create({ data: { full_name: `${marker} doctor` } })).doctor_id;
  adminCookie = await login(admin.email);
  patientCookie = await login(patient.email);
});

after(async () => {
  delete process.env.CLINIC_MOCK_NOW;
  await prisma.appointment.deleteMany({ where: { doctor_id: doctorId } }); // cascades to tickets
  await prisma.doctor.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.appointmentType.deleteMany({ where: { appointment_type: { contains: marker, mode: "insensitive" } } });
  await prisma.auditLog.deleteMany({ where: { user_id: adminId } });
  await prisma.session.deleteMany({ where: { OR: [{ staff_id: adminId }, { patient_id: patientId }] } });
  await prisma.patient.deleteMany({ where: { patient_id: patientId } });
  await prisma.staff.deleteMany({ where: { staff_id: adminId } });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

test("an admin adds, edits, deactivates and reactivates a service", async () => {
  const name = uniqueName();
  const created = await add(`  ${name}  `, 60);
  assert.equal(created.status, 201);
  const service = created.body.appointment_type!;
  assert.deepEqual(service, {
    appointment_type_id: service.appointment_type_id,
    appointment_type: name,
    default_duration_minutes: 60,
    is_active: true,
  });
  assert.ok((await activeIds()).includes(service.appointment_type_id));

  const renamed = uniqueName("renamed");
  const edited = await patch(service.appointment_type_id, { appointment_type: renamed, default_duration_minutes: 90 });
  assert.equal(edited.status, 200);
  assert.deepEqual(edited.body.appointment_type, { ...service, appointment_type: renamed, default_duration_minutes: 90 });

  assert.equal((await patch(service.appointment_type_id, { is_active: false })).status, 200);
  assert.ok(!(await activeIds()).includes(service.appointment_type_id), "inactive services are not offered");
  const all = await call("GET", "/appointment-types/all", adminCookie);
  assert.equal(all.status, 200);
  const listed = all.body.appointment_types!.find((row) => row.appointment_type_id === service.appointment_type_id);
  assert.equal(listed?.is_active, false);

  assert.equal((await patch(service.appointment_type_id, { is_active: true })).status, 200);
  assert.ok((await activeIds()).includes(service.appointment_type_id));
});

test("management routes are admin-only", async () => {
  const service = await addService();
  const denied = uniqueName("denied");
  for (const [cookie, expected] of [[patientCookie, 403], ["", 401]] as const) {
    assert.equal((await call("GET", "/appointment-types/all", cookie)).status, expected);
    assert.equal((await add(denied, 30, cookie)).status, expected);
    assert.equal((await patch(service.appointment_type_id, { appointment_type: denied }, cookie)).status, expected);
  }
  assert.equal(await prisma.appointmentType.count({ where: { appointment_type: denied } }), 0);
});

test("names and durations are validated", async () => {
  for (const name of ["", "   ", "x".repeat(101), 42, undefined]) {
    assert.equal((await add(name)).status, 400, `name ${String(name)}`);
  }
  for (const minutes of [0, 15, 45, 330, -30, 30.5, "60", undefined]) {
    assert.equal((await call("POST", "/appointment-types", adminCookie, {
      appointment_type: uniqueName(),
      default_duration_minutes: minutes,
    })).status, 400, `duration ${String(minutes)}`);
  }
  assert.equal((await add(uniqueName().padEnd(100, "x"), 300)).status, 201);

  const service = await addService();
  for (const changes of [{}, { is_active: "no" }, { default_duration_minutes: 45 }, { appointment_type: " " }]) {
    assert.equal((await patch(service.appointment_type_id, changes)).status, 400, JSON.stringify(changes));
  }
  assert.equal((await patch("not-a-uuid", { is_active: true })).status, 400);
  assert.equal((await patch(UNKNOWN_ID, { is_active: true })).status, 404);
});

test("names are unique ignoring case, across inactive services too", async () => {
  const name = uniqueName("check_up");
  const first = await addService(name);
  await patch(first.appointment_type_id, { is_active: false });
  assert.equal((await add(` ${name.toUpperCase()} `)).status, 409);
  // "_" must not act as a wildcard.
  assert.equal((await add(name.replace("check_up", "checkXup"))).status, 201);

  const other = await addService();
  assert.equal((await patch(other.appointment_type_id, { appointment_type: name.toUpperCase() })).status, 409);
  const recased = await patch(first.appointment_type_id, { appointment_type: name.toUpperCase() });
  assert.equal(recased.status, 200, "a service may change the case of its own name");
});

test("parallel requests cannot create the same name twice", async () => {
  for (let round = 0; round < 5; round += 1) {
    const name = uniqueName("race");
    const results = await Promise.all([add(name), add(name.toUpperCase())]);
    assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
  }
});

test("upcoming appointments block a duration change, but not a rename or deactivation", async () => {
  const service = await addService();
  const id = service.appointment_type_id;
  await book(id, AppointmentStatus.confirmed, EARLIER);
  await book(id, AppointmentStatus.completed, UPCOMING);
  await book(id, AppointmentStatus.cancelled, UPCOMING);
  assert.equal((await patch(id, { default_duration_minutes: 60 })).status, 200, "past and closed work is ignored");

  await book(id, AppointmentStatus.pending, UPCOMING);
  await book(id, AppointmentStatus.confirmed, "2030-04-21T05:00:00.000Z");
  const blocked = await patch(id, { default_duration_minutes: 30, appointment_type: uniqueName("blocked") });
  assert.equal(blocked.status, 409);
  assert.deepEqual(blocked.body.blocking, { active_tickets: 0, upcoming_appointments: 2 });
  const stored = await prisma.appointmentType.findUniqueOrThrow({ where: { appointment_type_id: id } });
  assert.deepEqual(stored, { ...service, default_duration_minutes: 60 }, "a refused request changes nothing");

  const renamed = { appointment_type: uniqueName("renamed"), default_duration_minutes: 60 };
  assert.equal((await patch(id, renamed)).status, 200, "an unchanged duration is not a change");
  assert.equal((await patch(id, { is_active: false })).status, 200);
});

test("active tickets today block a duration change", async () => {
  const service = await addService();
  const id = service.appointment_type_id;
  const appointment = await book(id, AppointmentStatus.checked_in, AM_NOW);
  const ticket = await prisma.queueTicket.create({
    data: {
      appointment_id: appointment.appointment_id,
      patient_id: patientId,
      doctor_id: doctorId,
      queue_date: TODAY,
      queue_number: "B-001",
      original_position: 1,
      current_position: 1,
      checkin_method: "manual",
    },
  });
  for (const status of [QueueStatus.waiting, QueueStatus.called, QueueStatus.in_progress]) {
    await prisma.queueTicket.update({ where: { ticket_id: ticket.ticket_id }, data: { queue_status: status } });
    const blocked = await patch(id, { default_duration_minutes: 60 });
    assert.equal(blocked.status, 409, status);
    assert.deepEqual(blocked.body.blocking, { active_tickets: 1, upcoming_appointments: 0 });
  }
  await prisma.queueTicket.update({ where: { ticket_id: ticket.ticket_id }, data: { queue_status: "completed" } });
  assert.equal((await patch(id, { default_duration_minutes: 60 })).status, 200);
});

test("the last active service cannot be deactivated", async () => {
  const service = await addService();
  const id = service.appointment_type_id;
  await withOnlyActive([id], async () => {
    assert.equal((await patch(id, { is_active: false })).status, 409);
    assert.deepEqual(await activeIds(), [id]);
  });
});

test("two parallel requests cannot deactivate both remaining services", async () => {
  const ids = [(await addService()).appointment_type_id, (await addService()).appointment_type_id];
  await withOnlyActive(ids, async () => {
    for (let round = 0; round < 10; round += 1) {
      await prisma.appointmentType.updateMany({
        where: { appointment_type_id: { in: ids } },
        data: { is_active: true },
      });
      const results = await Promise.all(ids.map((id) => patch(id, { is_active: false })));
      assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
      assert.equal((await activeIds()).length, 1);
    }
  });
});

test("changes are audited, refusals are not, and an audit failure does not fail a change", async () => {
  const service = await addService();
  const id = service.appointment_type_id;
  await patch(id, { is_active: false });
  await patch(id, { default_duration_minutes: 45 });
  const logs = await prisma.auditLog.findMany({ where: { details: { path: ["id"], equals: id } } });
  assert.deepEqual(logs.map((log) => `${log.action} ${log.resource}`).sort(), [
    `PATCH /appointment-types/${id}`,
    "POST /appointment-types",
  ]);
  assert.ok(logs.every((log) => log.user_id === adminId));

  // Prisma delegates are proxies, which mock.method cannot patch.
  const originalCreate = prisma.auditLog.create;
  const failingSink = mock.fn(() => Promise.reject(new Error("audit sink down")));
  prisma.auditLog.create = failingSink as unknown as typeof originalCreate;
  const errorLog = mock.method(console, "error", () => undefined);
  try {
    const unaudited = await addService();
    assert.equal((await patch(unaudited.appointment_type_id, { is_active: false })).status, 200);
    assert.equal(failingSink.mock.callCount(), 2);
  } finally {
    prisma.auditLog.create = originalCreate;
    errorLog.mock.restore();
  }
});
