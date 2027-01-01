import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import { QueueStatus, StaffRole } from "@prisma/client";
import { createApp } from "../src/app";
import { hashPassword } from "../src/auth/security";
import { prisma } from "../src/db";
import { consent, createDoctorWithId } from "./fixtures";

const marker = `queue-live-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
const clinicNow = "2030-02-10T03:00:00.000Z";
const queueDate = new Date(Date.UTC(2030, 1, 10)); // 10 Feb, the clinic day
const previousQueueDate = new Date(Date.UTC(2030, 1, 9));
let server: Server;
let baseUrl: string;
let doctorId: string;
let otherDoctorId: string;
let staffCookie: string;
let patientId: string;
let patientCookie: string;
let aheadPatientId: string;
let strangerPatientId: string;
let strangerCookie: string;
let appointmentTypeIds: string[];

function cookieFrom(response: Response): string {
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, "expected a session cookie");
  return cookie;
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${baseUrl}${path}`, init);
}

async function createPatient(label: string): Promise<{ id: string; cookie: string }> {
  const email = `${marker}-${label}@example.com`;
  const response = await request("/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...consent, full_name: `${marker} ${label}`,
      email,
      phone_number: `012${label === "ahead" ? "111" : label === "owner" ? "222" : "333"}4567`,
      date_of_birth: "1990-01-01",
      password,
    }),
  });
  assert.equal(response.status, 201);
  return {
    id: (await prisma.patient.findUniqueOrThrow({ where: { email } })).patient_id,
    cookie: cookieFrom(response),
  };
}

async function createTicket(options: {
  ticketId: string;
  patientId: string;
  doctorId: string;
  date: Date;
  queueNumber: string;
  position: number;
  createdAt: Date;
  appointmentTypeId: string;
  status?: QueueStatus;
}) {
  const appointment = await prisma.appointment.create({
    data: {
      patient_id: options.patientId,
      appointment_type_id: options.appointmentTypeId,
      doctor_id: options.doctorId,
      scheduled_datetime: new Date(clinicNow),
      booking_channel: "walk_in",
      status: "checked_in",
    },
  });
  return prisma.queueTicket.create({
    data: {
      ticket_id: options.ticketId,
      appointment_id: appointment.appointment_id,
      patient_id: options.patientId,
      doctor_id: options.doctorId,
      queue_date: options.date,
      queue_number: options.queueNumber,
      queue_status: options.status ?? "waiting",
      is_emergency_override: false,
      original_position: options.position,
      current_position: options.position,
      checkin_method: "manual",
      created_at: options.createdAt,
      updated_at: options.createdAt,
    },
  });
}

before(async () => {
  process.env.CLINIC_MOCK_NOW = clinicNow;
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;

  const doctor = await prisma.staff.create({
    data: {
      full_name: "Queue Live Doctor",
      email: `${marker}-doctor@example.com`,
      phone_number: "0123456789",
      role: StaffRole.admin,
      password_hash: await hashPassword(password),
    },
  });
  doctorId = doctor.staff_id;
  await createDoctorWithId(doctorId, marker);
  const otherDoctor = await prisma.staff.create({
    data: {
      full_name: "Other Queue Doctor",
      email: `${marker}-other-doctor@example.com`,
      phone_number: "0123456788",
      role: StaffRole.admin,
      password_hash: await hashPassword(password),
    },
  });
  otherDoctorId = otherDoctor.staff_id;
  await createDoctorWithId(otherDoctorId, marker);

  const staffLogin = await request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: doctor.email, password }),
  });
  staffCookie = cookieFrom(staffLogin);

  const patient = await createPatient("owner");
  patientId = patient.id;
  patientCookie = patient.cookie;
  aheadPatientId = (await createPatient("ahead")).id;
  const stranger = await createPatient("stranger");
  strangerPatientId = stranger.id;
  strangerCookie = stranger.cookie;

  const durations = [20, 15, 30];
  appointmentTypeIds = [];
  for (const [index, duration] of durations.entries()) {
    const appointmentType = await prisma.appointmentType.create({
      data: {
        appointment_type: `${marker} Type ${index}`,
        default_duration_minutes: duration,
        is_active: true,
      },
    });
    appointmentTypeIds.push(appointmentType.appointment_type_id);
  }
});

after(async () => {
  delete process.env.CLINIC_MOCK_NOW;
  const patientIds = [patientId, aheadPatientId, strangerPatientId].filter(Boolean);
  const doctorIds = [doctorId, otherDoctorId].filter(Boolean);
  await prisma.queueTicket.deleteMany({
    where: { OR: [{ doctor_id: { in: doctorIds } }, { patient_id: { in: patientIds } }] },
  });
  await prisma.appointment.deleteMany({
    where: { OR: [{ doctor_id: { in: doctorIds } }, { patient_id: { in: patientIds } }] },
  });
  await prisma.session.deleteMany({
    where: {
      OR: [
        { patient_id: { in: patientIds } },
        { staff_id: { in: doctorIds } },
      ],
    },
  });
  await prisma.patient.deleteMany({ where: { patient_id: { in: patientIds } } });
  await prisma.doctor.deleteMany({ where: { doctor_id: { in: doctorIds } } });
  await prisma.staff.deleteMany({ where: { staff_id: { in: doctorIds } } });
  await prisma.appointmentType.deleteMany({
    where: { appointment_type_id: { in: appointmentTypeIds ?? [] } },
  });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

test("live queue is patient-scoped, day-scoped, privacy-safe, and reflects overrides", async () => {
  const sameTieTime = new Date("2030-02-10T00:00:00.000Z");
  await createTicket({
    ticketId: "30000000-0000-4000-8000-000000000001",
    patientId: aheadPatientId,
    doctorId,
    date: queueDate,
    queueNumber: "B-001",
    position: 1,
    createdAt: sameTieTime,
    appointmentTypeId: appointmentTypeIds[0],
  });
  await createTicket({
    ticketId: "30000000-0000-4000-8000-000000000002",
    patientId,
    doctorId,
    date: queueDate,
    queueNumber: "B-002",
    position: 1,
    createdAt: sameTieTime,
    appointmentTypeId: appointmentTypeIds[2],
  });
  await createTicket({
    ticketId: "30000000-0000-4000-8000-000000000003",
    patientId: aheadPatientId,
    doctorId,
    date: queueDate,
    queueNumber: "B-003",
    position: 1,
    createdAt: new Date("2030-02-10T00:01:00.000Z"),
    appointmentTypeId: appointmentTypeIds[1],
    status: "called",
  });
  await createTicket({
    ticketId: "30000000-0000-4000-8000-000000000004",
    patientId,
    doctorId,
    date: previousQueueDate,
    queueNumber: "B-001",
    position: 0,
    createdAt: new Date("2030-02-09T00:00:00.000Z"),
    appointmentTypeId: appointmentTypeIds[0],
  });
  await createTicket({
    ticketId: "30000000-0000-4000-8000-000000000005",
    patientId,
    doctorId: otherDoctorId,
    date: queueDate,
    queueNumber: "B-001",
    position: 0,
    createdAt: sameTieTime,
    appointmentTypeId: appointmentTypeIds[0],
  });

  const initialResponse = await request(`/api/queue/live/${doctorId}`, {
    headers: { cookie: patientCookie },
  });
  assert.equal(initialResponse.status, 200);
  const initialBody = await initialResponse.json() as {
    queue_date: string;
    active_ticket_count: number;
    now_serving: string | null;
    up_next: { queue_number: string; status: string; is_you: boolean }[];
    ticket: {
      room: string | null;
      queue_number: string;
      status: string;
      position: number;
      distance_to_turn: number;
      estimated_wait_minutes: number;
      is_emergency_override: boolean;
    };
  };
  assert.deepEqual(initialBody, {
    queue_date: "2030-02-10",
    active_ticket_count: 3,
    now_serving: "B-003",
    up_next: [
      { queue_number: "B-001", status: "waiting", is_you: false },
      { queue_number: "B-002", status: "waiting", is_you: true },
    ],
    ticket: {
      room: null,
      queue_number: "B-002",
      status: "waiting",
      position: 2,
      distance_to_turn: 1,
      estimated_wait_minutes: 20,
      is_emergency_override: false,
    },
  });
  assert.equal(initialResponse.headers.get("cache-control"), "no-store");

  await prisma.queueTicket.update({
    where: { ticket_id: "30000000-0000-4000-8000-000000000003" },
    data: { current_position: 0, is_emergency_override: true },
  });
  const updatedResponse = await request(`/api/queue/live/${doctorId}`, {
    headers: { cookie: patientCookie },
  });
  assert.equal(updatedResponse.status, 200);
  const updatedBody = await updatedResponse.json() as typeof initialBody;
  assert.equal(updatedBody.ticket.position, 3);
  assert.equal(updatedBody.ticket.distance_to_turn, 2);
  assert.equal(updatedBody.ticket.estimated_wait_minutes, 35);

  const serialized = JSON.stringify(updatedBody);
  assert.equal(serialized.includes(`${marker} ahead`), false);
  assert.equal(serialized.includes(`${marker} owner`), false);
  assert.equal(serialized.includes(aheadPatientId), false);
  assert.equal(serialized.includes(patientId), false);
  assert.deepEqual(Object.keys(updatedBody).sort(), [
    "active_ticket_count",
    "now_serving",
    "queue_date",
    "ticket",
    "up_next",
  ]);
  for (const entry of updatedBody.up_next) {
    assert.deepEqual(Object.keys(entry).sort(), ["is_you", "queue_number", "status"]);
  }

  await prisma.queueTicket.update({
    where: { ticket_id: "30000000-0000-4000-8000-000000000002" },
    data: { current_position: 0 },
  });
  const noTicketsAheadResponse = await request(`/api/queue/live/${doctorId}`, {
    headers: { cookie: patientCookie },
  });
  assert.equal(noTicketsAheadResponse.status, 200);
  const noTicketsAheadBody = await noTicketsAheadResponse.json() as typeof initialBody;
  assert.equal(noTicketsAheadBody.ticket.position, 1);
  assert.equal(noTicketsAheadBody.ticket.distance_to_turn, 0);
  assert.equal(noTicketsAheadBody.ticket.estimated_wait_minutes, 0);
});

test("live queue requires a patient session and returns 404 for no active ticket", async () => {
  const unauthenticated = await request(`/api/queue/live/${doctorId}`);
  assert.equal(unauthenticated.status, 401);

  const staffResponse = await request(`/api/queue/live/${doctorId}`, {
    headers: { cookie: staffCookie },
  });
  assert.equal(staffResponse.status, 403);

  const missingTicketResponse = await request(`/api/queue/live/${doctorId}`, {
    headers: { cookie: strangerCookie },
  });
  assert.equal(missingTicketResponse.status, 404);
});

test("live queue validates the doctor identifier", async () => {
  const response = await request("/api/queue/live/not-a-uuid", {
    headers: { cookie: patientCookie },
  });
  assert.equal(response.status, 400);
});

async function createOtherDoctorQueue(statuses: { owner: QueueStatus; ahead: QueueStatus[] }) {
  await prisma.queueTicket.deleteMany({ where: { doctor_id: otherDoctorId } });
  const entries = [
    ...statuses.ahead.map((status) => ({ patientId: aheadPatientId, status })),
    { patientId, status: statuses.owner },
  ];
  for (const [index, entry] of entries.entries()) {
    await createTicket({
      ticketId: `40000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      patientId: entry.patientId,
      doctorId: otherDoctorId,
      date: queueDate,
      queueNumber: `B-${String(index + 1).padStart(3, "0")}`,
      position: index + 1,
      createdAt: new Date("2030-02-10T00:00:00.000Z"),
      appointmentTypeId: appointmentTypeIds[0],
      status: entry.status,
    });
  }
}

function fetchOtherDoctorQueue(cookie = patientCookie) {
  return request(`/api/queue/live/${otherDoctorId}`, { headers: { cookie } });
}

test("live queue does not count completed or no-show tickets ahead", async () => {
  await createOtherDoctorQueue({ owner: "waiting", ahead: ["completed", "no_show", "waiting"] });
  const response = await fetchOtherDoctorQueue();
  assert.equal(response.status, 200);
  const body = await response.json() as {
    active_ticket_count: number;
    ticket: { position: number; distance_to_turn: number; estimated_wait_minutes: number };
  };
  assert.equal(body.active_ticket_count, 2);
  assert.equal(body.ticket.position, 2);
  assert.equal(body.ticket.distance_to_turn, 1);
  assert.equal(body.ticket.estimated_wait_minutes, 20);
});

test("live queue returns 404 once the patient's own ticket is finished", async () => {
  for (const status of ["completed", "no_show"] as const) {
    await createOtherDoctorQueue({ owner: status, ahead: ["waiting"] });
    assert.equal((await fetchOtherDoctorQueue()).status, 404, status);
  }
});

test("live queue serves the in-progress ticket before a called one, and none while all wait", async () => {
  const served = async () =>
    (await (await fetchOtherDoctorQueue()).json() as { now_serving: string | null }).now_serving;
  await createOtherDoctorQueue({ owner: "waiting", ahead: ["waiting"] });
  assert.equal(await served(), null);
  await createOtherDoctorQueue({ owner: "waiting", ahead: ["called", "in_progress"] });
  assert.equal(await served(), "B-002");
});

test("live queue returns the name of the patient's room, even after the room is deleted", async () => {
  await createOtherDoctorQueue({ owner: "waiting", ahead: [] });
  const room = await prisma.room.create({ data: { name: `${marker} Room` } });
  try {
    await prisma.queueTicket.updateMany({
      where: { doctor_id: otherDoctorId },
      data: { room_id: room.room_id },
    });
    await prisma.room.update({ where: { room_id: room.room_id }, data: { deleted_at: new Date() } });
    const body = await (await fetchOtherDoctorQueue()).json() as { ticket: { room: string | null } };
    assert.equal(body.ticket.room, `${marker} Room`);
  } finally {
    await prisma.queueTicket.deleteMany({ where: { room_id: room.room_id } });
    await prisma.room.delete({ where: { room_id: room.room_id } });
  }
});

test("live queue reports the patient's own called and in-progress status", async () => {
  for (const status of ["called", "in_progress"] as const) {
    await createOtherDoctorQueue({ owner: status, ahead: [] });
    const response = await fetchOtherDoctorQueue();
    assert.equal(response.status, 200);
    const body = await response.json() as { ticket: { status: string; distance_to_turn: number } };
    assert.equal(body.ticket.status, status);
    assert.equal(body.ticket.distance_to_turn, 0);
  }
});

test("live queue refuses a suspended patient", async () => {
  await prisma.patient.update({
    where: { patient_id: strangerPatientId },
    data: { account_status: "suspended" },
  });
  try {
    assert.equal((await fetchOtherDoctorQueue(strangerCookie)).status, 403);
  } finally {
    await prisma.patient.update({
      where: { patient_id: strangerPatientId },
      data: { account_status: "active" },
    });
  }
});
