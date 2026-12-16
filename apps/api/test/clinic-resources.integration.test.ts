import assert from "node:assert/strict";
import { createServer, Server } from "node:http";
import { after, before, mock, test } from "node:test";
import { AppointmentStatus, QueueStatus, StaffRole } from "@prisma/client";
import { createApp } from "../src/app";
import { hashPassword } from "../src/auth/security";
import { lockActiveDoctor } from "../src/clinic-resources/locks";
import { prisma } from "../src/db";

const marker = `f17-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
const AM_NOW = "2030-03-11T03:00:00.000Z"; // 11:00 Asia/Kuala_Lumpur
const UPCOMING_SLOT = "2030-03-20T05:00:00.000Z"; // 13:00 Asia/Kuala_Lumpur
const UNKNOWN_ID = "99999999-0000-4000-8000-000000000001";
const DAY_MS = 24 * 60 * 60 * 1000;

type Kind = "doctor" | "room";
type Payload = {
  error?: string;
  blocking?: Record<string, number>;
  doctor?: { doctor_id: string; full_name: string };
  room?: { room_id: string; name: string };
  doctors?: Array<{ doctor_id: string; full_name: string }>;
  rooms?: Array<{ room_id: string; name: string }>;
  queue_ticket?: { ticket_id: string; doctor_id: string; room_id: string };
  appointment?: { appointment_id: string; doctor: { doctor_id: string; full_name: string } };
  appointments?: Array<{ appointment_id: string; doctor: { doctor_id: string; full_name: string } }>;
};
type Result = { status: number; body: Payload };

const KINDS: Kind[] = ["doctor", "room"];
const NAME_FIELD = { doctor: "full_name", room: "name" } as const;

let server: Server;
let baseUrl: string;
let adminCookie: string;
let assistantCookie: string;
let patientCookie: string;
let patientId: string;
let appointmentTypeId: string;
let sequence = 0;

function uniqueName(label: string): string {
  sequence += 1;
  return `${marker} ${label} ${sequence}`;
}

async function call(method: string, path: string, cookie?: string, body?: unknown): Promise<Result> {
  const response = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) as Payload : {} };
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

function create(kind: Kind, name: string, cookie = adminCookie): Promise<Result> {
  return call("POST", `/${kind}s`, cookie, { [NAME_FIELD[kind]]: name });
}

async function createId(kind: Kind, name = uniqueName(kind)): Promise<string> {
  const result = await create(kind, name);
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return kind === "doctor" ? result.body.doctor!.doctor_id : result.body.room!.room_id;
}

async function listNames(kind: Kind): Promise<string[]> {
  const { status, body } = await call("GET", `/${kind}s`, patientCookie);
  assert.equal(status, 200);
  return kind === "doctor" ? body.doctors!.map((row) => row.full_name) : body.rooms!.map((row) => row.name);
}

function register(doctorId: unknown, roomId: unknown): Promise<Result> {
  sequence += 1;
  return call("POST", "/walkin/register", assistantCookie, {
    doctor_id: doctorId,
    room_id: roomId,
    appointment_type_id: appointmentTypeId,
    full_name: `${marker} guest`,
    phone_number: "0112345678",
    id_type: "passport",
    id_number: `${marker}-${sequence}`,
  });
}

async function createAppointment(doctorId: string, status: AppointmentStatus, scheduled: string): Promise<string> {
  // Cancelled rows must carry an actor and a reason (database constraints).
  const cancellation = status === AppointmentStatus.cancelled
    ? {
        cancelled_by_patient_id: patientId,
        cancellation_reason_id: (await prisma.cancellationReason.findFirstOrThrow()).reason_id,
      }
    : {};
  const row = await prisma.appointment.create({
    data: {
      ...cancellation,
      patient_id: patientId,
      appointment_type_id: appointmentTypeId,
      doctor_id: doctorId,
      scheduled_datetime: new Date(scheduled),
      booking_channel: "online",
      status,
    },
  });
  return row.appointment_id;
}

async function workCounts(doctorId: string): Promise<[number, number]> {
  return Promise.all([
    prisma.appointment.count({ where: { doctor_id: doctorId } }),
    prisma.queueTicket.count({ where: { doctor_id: doctorId } }),
  ]);
}

before(async () => {
  process.env.CLINIC_MOCK_NOW = AM_NOW;
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;

  const password_hash = await hashPassword(password);
  const contact = { phone_number: "0123456789", password_hash };
  for (const role of [StaffRole.admin, StaffRole.dental_assistant]) {
    await prisma.staff.create({
      data: { ...contact, full_name: `${marker} ${role}`, email: `${marker}-${role}@example.com`, role },
    });
  }
  const patient = await prisma.patient.create({
    data: {
      ...contact,
      full_name: `${marker} patient`,
      email: `${marker}-patient@example.com`,
      date_of_birth: new Date("1995-01-01"),
    },
  });
  patientId = patient.patient_id;
  adminCookie = await login(`${marker}-admin@example.com`);
  assistantCookie = await login(`${marker}-dental_assistant@example.com`);
  patientCookie = await login(patient.email);

  const type = await prisma.appointmentType.create({
    data: { appointment_type: `${marker} type`, default_duration_minutes: 30 },
  });
  appointmentTypeId = type.appointment_type_id;
});

after(async () => {
  delete process.env.CLINIC_MOCK_NOW;
  const named = { startsWith: marker, mode: "insensitive" as const };
  const staff = await prisma.staff.findMany({ where: { full_name: named } });
  const staffIds = staff.map((row) => row.staff_id);
  await prisma.appointment.deleteMany({ where: { doctor: { full_name: named } } }); // cascades to tickets
  await prisma.timeBlock.deleteMany({ where: { doctor: { full_name: named } } });
  await prisma.doctor.deleteMany({ where: { full_name: named } });
  await prisma.room.deleteMany({ where: { name: named } });
  await prisma.appointmentType.deleteMany({ where: { appointment_type_id: appointmentTypeId } });
  await prisma.auditLog.deleteMany({ where: { user_id: { in: [...staffIds, patientId] } } });
  await prisma.session.deleteMany({ where: { OR: [{ staff_id: { in: staffIds } }, { patient_id: patientId }] } });
  await prisma.patient.deleteMany({ where: { full_name: named } });
  await prisma.staff.deleteMany({ where: { staff_id: { in: staffIds } } });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

for (const kind of KINDS) {
  const field = NAME_FIELD[kind];

  test(`FR-CLIN-01/02/04/05/09: admin creates and renames a ${kind}, everyone signed in can list it`, async () => {
    const name = uniqueName(kind);
    const created = await create(kind, `  ${name}  `);
    assert.equal(created.status, 201);
    const row = created.body[kind] as Record<string, string>;
    assert.deepEqual(row, { [`${kind}_id`]: row[`${kind}_id`], [field]: name });

    const renamed = uniqueName(`${kind} renamed`);
    const update = await call("PATCH", `/${kind}s/${row[`${kind}_id`]}`, adminCookie, { [field]: renamed });
    assert.equal(update.status, 200);
    assert.deepEqual(update.body[kind], { ...row, [field]: renamed });

    const names = await listNames(kind);
    assert.ok(names.includes(renamed));
    assert.ok(!names.includes(name));
  });

  test(`FR-CLIN-09: ${kind} writes are admin-only and every route needs a session`, async () => {
    const name = uniqueName(kind);
    const id = await createId(kind, name);
    const denied = uniqueName(`${kind} denied`);
    for (const [cookie, expected] of [[assistantCookie, 403], [patientCookie, 403], [undefined, 401]] as const) {
      const body = { [field]: denied };
      assert.equal((await call("POST", `/${kind}s`, cookie, body)).status, expected);
      assert.equal((await call("PATCH", `/${kind}s/${id}`, cookie, body)).status, expected);
      assert.equal((await call("DELETE", `/${kind}s/${id}`, cookie)).status, expected);
    }
    assert.equal((await call("GET", `/${kind}s`)).status, 401);
    const names = await listNames(kind);
    assert.ok(names.includes(name));
    assert.ok(!names.includes(denied));
  });

  test(`FR-CLIN-07: ${kind} names are bounded and unique ignoring case among active rows`, async () => {
    for (const invalid of ["", "   ", "x".repeat(101), 42, undefined]) {
      const result = await call("POST", `/${kind}s`, adminCookie, { [field]: invalid });
      assert.equal(result.status, 400, `expected ${String(invalid)} to be refused`);
    }
    assert.equal((await create(kind, uniqueName(kind).padEnd(100, "x"))).status, 201);

    const name = uniqueName(kind);
    const id = await createId(kind, name);
    assert.equal((await create(kind, `${name.toUpperCase()} `)).status, 409);

    const otherId = await createId(kind);
    const clash = await call("PATCH", `/${kind}s/${otherId}`, adminCookie, { [field]: name.toUpperCase() });
    assert.equal(clash.status, 409);
    const recased = await call("PATCH", `/${kind}s/${id}`, adminCookie, { [field]: name.toUpperCase() });
    assert.equal(recased.status, 200, "a row may change the case of its own name");

    assert.equal((await call("DELETE", `/${kind}s/${id}`, adminCookie)).status, 204);
    assert.equal((await create(kind, name)).status, 201, "a deleted name can be reused");
  });

  test(`${kind} ids are validated, and unknown or deleted ids return 404`, async () => {
    const deletedId = await createId(kind);
    assert.equal((await call("DELETE", `/${kind}s/${deletedId}`, adminCookie)).status, 204);
    for (const [id, expected] of [["not-a-uuid", 400], [UNKNOWN_ID, 404], [deletedId, 404]] as const) {
      const body = { [field]: uniqueName(kind) };
      assert.equal((await call("PATCH", `/${kind}s/${id}`, adminCookie, body)).status, expected);
      assert.equal((await call("DELETE", `/${kind}s/${id}`, adminCookie)).status, expected);
    }
  });

  test(`FR-CLIN-08: an active ticket today blocks deleting its ${kind}`, async () => {
    const ids = { doctor: await createId("doctor"), room: await createId("room") };
    const registered = await register(ids.doctor, ids.room);
    assert.equal(registered.status, 201);
    const ticketId = registered.body.queue_ticket!.ticket_id;
    const remove = () => call("DELETE", `/${kind}s/${ids[kind]}`, adminCookie);

    for (const status of [QueueStatus.waiting, QueueStatus.called, QueueStatus.in_progress]) {
      await prisma.queueTicket.update({ where: { ticket_id: ticketId }, data: { queue_status: status } });
      const blocked = await remove();
      assert.equal(blocked.status, 409, status);
      assert.deepEqual(
        blocked.body.blocking,
        kind === "doctor" ? { active_tickets: 1, upcoming_appointments: 0 } : { active_tickets: 1 },
      );
    }

    const stored = await prisma[kind as "doctor"].findFirstOrThrow({ where: { [`${kind}_id`]: ids[kind] } });
    assert.equal(stored.deleted_at, null);
    await prisma.queueTicket.update({ where: { ticket_id: ticketId }, data: { queue_status: "completed" } });
    assert.equal((await remove()).status, 204);
  });

  test(`FR-CLIN-08: a ticket left open on an earlier day does not block deleting its ${kind}`, async () => {
    const ids = { doctor: await createId("doctor"), room: await createId("room") };
    assert.equal((await register(ids.doctor, ids.room)).status, 201);
    process.env.CLINIC_MOCK_NOW = new Date(Date.parse(AM_NOW) + DAY_MS).toISOString();
    try {
      assert.equal((await call("DELETE", `/${kind}s/${ids[kind]}`, adminCookie)).status, 204);
    } finally {
      process.env.CLINIC_MOCK_NOW = AM_NOW;
    }
  });

  test(`FR-CLIN-11: ${kind} writes are audited, and an audit failure does not fail them`, async () => {
    const id = await createId(kind);
    await call("PATCH", `/${kind}s/${id}`, adminCookie, { [field]: uniqueName(kind) });
    await call("DELETE", `/${kind}s/${id}`, adminCookie);
    const logs = await prisma.auditLog.findMany({ where: { details: { path: ["id"], equals: id } } });
    assert.deepEqual(logs.map((log) => `${log.action} ${log.resource}`).sort(), [
      `DELETE /${kind}s/${id}`,
      `PATCH /${kind}s/${id}`,
      `POST /${kind}s`,
    ]);

    // Prisma delegates are proxies, which mock.method cannot patch.
    const originalCreate = prisma.auditLog.create;
    const failingSink = mock.fn(() => Promise.reject(new Error("audit sink down")));
    prisma.auditLog.create = failingSink as unknown as typeof originalCreate;
    const errorLog = mock.method(console, "error", () => undefined);
    try {
      const unauditedId = await createId(kind);
      const rename = { [field]: uniqueName(kind) };
      assert.equal((await call("PATCH", `/${kind}s/${unauditedId}`, adminCookie, rename)).status, 200);
      assert.equal((await call("DELETE", `/${kind}s/${unauditedId}`, adminCookie)).status, 204);
      assert.equal(failingSink.mock.callCount(), 3);
    } finally {
      prisma.auditLog.create = originalCreate;
      errorLog.mock.restore();
    }
  });

  test(`FR-CLIN-10: deleting a ${kind} and registering a walk-in never both succeed`, async () => {
    for (let round = 0; round < 10; round += 1) {
      const ids = { doctor: await createId("doctor"), room: await createId("room") };
      const [removed, registered] = await Promise.all([
        call("DELETE", `/${kind}s/${ids[kind]}`, adminCookie),
        register(ids.doctor, ids.room),
      ]);
      const outcome = `${removed.status}/${registered.status}`;
      assert.ok(["204/404", "409/201"].includes(outcome), `unexpected outcome ${outcome}`);
      const expected = registered.status === 201 ? 1 : 0;
      assert.deepEqual(await workCounts(ids.doctor), [expected, expected]);
    }
  });
}

test("FR-CLIN-08: only pending or confirmed future appointments block deleting a doctor", async () => {
  for (const status of [AppointmentStatus.pending, AppointmentStatus.confirmed]) {
    const doctorId = await createId("doctor");
    await createAppointment(doctorId, status, UPCOMING_SLOT);
    const blocked = await call("DELETE", `/doctors/${doctorId}`, adminCookie);
    assert.equal(blocked.status, 409, status);
    assert.deepEqual(blocked.body.blocking, { active_tickets: 0, upcoming_appointments: 1 });
  }

  const freeDoctorId = await createId("doctor");
  await createAppointment(freeDoctorId, AppointmentStatus.cancelled, UPCOMING_SLOT);
  await createAppointment(freeDoctorId, AppointmentStatus.confirmed, "2030-03-01T05:00:00.000Z");
  assert.equal((await call("DELETE", `/doctors/${freeDoctorId}`, adminCookie)).status, 204);
});

test("FR-CLIN-10: deleting a doctor waits for a booking on another day and is then refused", async () => {
  const doctorId = await createId("doctor");
  let removal: Promise<Result> | undefined;
  let settled = false;
  await prisma.$transaction(async (transaction) => {
    assert.equal(await lockActiveDoctor(transaction, doctorId), true);
    removal = call("DELETE", `/doctors/${doctorId}`, adminCookie).finally(() => { settled = true; });
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(settled, false, "the delete must wait for the open booking");
    await transaction.appointment.create({
      data: {
        patient_id: patientId,
        appointment_type_id: appointmentTypeId,
        doctor_id: doctorId,
        scheduled_datetime: new Date(UPCOMING_SLOT),
        booking_channel: "online",
      },
    });
  });
  assert.equal((await removal!).status, 409);
});

test("FR-CLIN-03/06: history keeps the names of a deleted doctor and room", async () => {
  const doctorName = uniqueName("doctor");
  const roomName = uniqueName("room");
  const doctorId = await createId("doctor", doctorName);
  const roomId = await createId("room", roomName);
  const appointmentId = await createAppointment(doctorId, AppointmentStatus.completed, "2030-03-01T05:00:00.000Z");
  const ticketId = (await register(doctorId, roomId)).body.queue_ticket!.ticket_id;
  await prisma.queueTicket.update({ where: { ticket_id: ticketId }, data: { queue_status: "completed" } });
  assert.equal((await call("DELETE", `/doctors/${doctorId}`, adminCookie)).status, 204);
  assert.equal((await call("DELETE", `/rooms/${roomId}`, adminCookie)).status, 204);

  assert.ok(!(await listNames("doctor")).includes(doctorName));
  assert.ok(!(await listNames("room")).includes(roomName));
  const history = await call("GET", "/appointments", patientCookie);
  const past = history.body.appointments!.find((row) => row.appointment_id === appointmentId);
  assert.deepEqual(past?.doctor, { doctor_id: doctorId, full_name: doctorName });
  const ticket = await prisma.queueTicket.findUniqueOrThrow({
    where: { ticket_id: ticketId },
    include: { doctor: true, room: true },
  });
  assert.equal(ticket.doctor.full_name, doctorName);
  assert.equal(ticket.room?.name, roomName);
});

test("FR-WALKIN-15: registration stores the chosen doctor and room independently", async () => {
  const doctorIds = [await createId("doctor"), await createId("doctor")];
  const roomId = await createId("room");
  for (const doctorId of doctorIds) {
    const { status, body } = await register(doctorId, roomId);
    assert.equal(status, 201);
    assert.equal(body.queue_ticket!.doctor_id, doctorId);
    assert.equal(body.queue_ticket!.room_id, roomId);
  }
});

test("FR-WALKIN-15: a missing, malformed, unknown or deleted doctor or room creates nothing", async () => {
  const doctorId = await createId("doctor");
  const roomId = await createId("room");
  const deleted = { doctor: await createId("doctor"), room: await createId("room") };
  for (const kind of KINDS) {
    assert.equal((await call("DELETE", `/${kind}s/${deleted[kind]}`, adminCookie)).status, 204);
  }
  const patientsBefore = await prisma.patient.count({ where: { full_name: `${marker} guest` } });

  const cases: Array<[unknown, unknown, number]> = [
    [undefined, roomId, 400],
    [doctorId, undefined, 400],
    ["not-a-uuid", roomId, 400],
    [doctorId, "not-a-uuid", 400],
    [UNKNOWN_ID, roomId, 404],
    [doctorId, UNKNOWN_ID, 404],
    [deleted.doctor, roomId, 404],
    [doctorId, deleted.room, 404],
  ];
  for (const [doctor, room, expected] of cases) {
    assert.equal((await register(doctor, room)).status, expected, `doctor ${doctor}, room ${room}`);
  }
  assert.deepEqual(await workCounts(doctorId), [0, 0]);
  assert.deepEqual(await workCounts(deleted.doctor), [0, 0]);
  assert.equal(await prisma.patient.count({ where: { full_name: `${marker} guest` } }), patientsBefore);
});

test("a deleted doctor cannot receive bookings, time blocks or rescheduled appointments", async () => {
  const doctorId = await createId("doctor");
  const overdueId = await createAppointment(doctorId, AppointmentStatus.confirmed, "2030-03-01T05:00:00.000Z");
  assert.equal((await call("DELETE", `/doctors/${doctorId}`, adminCookie)).status, 204);

  const booking = await call("POST", "/appointments", patientCookie, {
    doctor_id: doctorId,
    appointment_type_id: appointmentTypeId,
    scheduled_datetime: UPCOMING_SLOT,
  });
  assert.equal(booking.status, 404);
  const block = await call("POST", "/timeblocks", assistantCookie, {
    doctor_id: doctorId,
    start_datetime: "2030-03-20T05:00:00.000Z",
    end_datetime: "2030-03-20T06:00:00.000Z",
    block_reason: "Leave",
  });
  assert.equal(block.status, 404);
  const reschedule = await call("PATCH", `/appointments/${overdueId}/reschedule`, patientCookie, {
    scheduled_datetime: UPCOMING_SLOT,
  });
  assert.equal(reschedule.status, 409);
});

test("BR-08: staff accounts are not doctors, and bookings expose only the doctor's id and name", async () => {
  const assistant = await prisma.staff.findFirstOrThrow({
    where: { full_name: `${marker} ${StaffRole.dental_assistant}` },
  });
  assert.ok(!(await listNames("doctor")).includes(assistant.full_name));
  assert.equal((await register(assistant.staff_id, await createId("room"))).status, 404);

  const doctorName = uniqueName("doctor");
  const doctorId = await createId("doctor", doctorName);
  const booking = await call("POST", "/appointments", patientCookie, {
    doctor_id: doctorId,
    appointment_type_id: appointmentTypeId,
    scheduled_datetime: UPCOMING_SLOT,
  });
  assert.equal(booking.status, 201);
  assert.deepEqual(booking.body.appointment!.doctor, { doctor_id: doctorId, full_name: doctorName });
});
