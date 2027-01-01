import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { QueueStatus, StaffRole } from "@prisma/client";
import { createApp } from "../src/app";
import { hashPassword } from "../src/auth/security";
import { prisma } from "../src/db";
import { consent } from "./fixtures";

const marker = `queue-master-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
const clinicNow = "2030-03-11T02:00:00.000Z"; // 10:00 clinic time
const queueDate = new Date(Date.UTC(2030, 2, 11)); // 11 Mar, the clinic day
let server: Server;
let baseUrl: string;
let adminId: string;
let adminCookie: string;
let patientId: string;
let patientCookie: string;
let doctorId: string;
let roomId: string;
let appointmentTypeId: string;

type Ticket = {
  ticket_id: string;
  queue_number: string;
  status: string;
  patient_name: string;
  service: string;
  doctor_name: string;
  room_name: string | null;
  completed_at: string | null;
  called_at: string | null;
};
type DoctorView = {
  doctor_id: string;
  doctor_name: string;
  current_ticket_id: string | null;
  waiting: Ticket[];
  in_progress: Ticket[];
  completed: Ticket[];
};

function cookieFrom(response: Response): string {
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, "expected a session cookie");
  return cookie;
}

function request(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${baseUrl}${path}`, init);
}

async function masterView(cookie = adminCookie): Promise<DoctorView> {
  const response = await request(`/api/queue/master-view?doctor_id=${doctorId}`, { headers: { cookie } });
  assert.equal(response.status, 200);
  const body = await response.json() as { queue_date: string; doctors: DoctorView[] };
  assert.equal(body.queue_date, "2030-03-11");
  assert.equal(body.doctors.length, 1);
  return body.doctors[0];
}

function callNext(expected: string | null, cookie = adminCookie): Promise<Response> {
  return request("/api/queue/call-next", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ doctor_id: doctorId, expected_current_ticket_id: expected }),
  });
}

let ticketCounter = 0;
async function addTicket(status: QueueStatus = "waiting", position?: number): Promise<string> {
  ticketCounter += 1;
  const appointment = await prisma.appointment.create({
    data: {
      patient_id: patientId,
      appointment_type_id: appointmentTypeId,
      doctor_id: doctorId,
      scheduled_datetime: new Date(clinicNow),
      booking_channel: "walk_in",
      status: status === "completed" ? "completed" : status === "no_show" ? "no_show" : "checked_in",
    },
  });
  const ticket = await prisma.queueTicket.create({
    data: {
      appointment_id: appointment.appointment_id,
      patient_id: patientId,
      doctor_id: doctorId,
      room_id: roomId,
      queue_date: queueDate,
      queue_number: `A-${String(ticketCounter).padStart(3, "0")}`,
      queue_status: status,
      original_position: position ?? ticketCounter,
      current_position: position ?? ticketCounter,
      checkin_method: "manual",
      created_at: new Date(Date.parse(clinicNow) - 60_000 * (100 - ticketCounter)),
    },
  });
  return ticket.ticket_id;
}

async function statusOf(ticketId: string) {
  const ticket = await prisma.queueTicket.findUniqueOrThrow({
    where: { ticket_id: ticketId },
    include: { appointment: true },
  });
  return { queue: ticket.queue_status, appointment: ticket.appointment.status };
}

before(async () => {
  process.env.CLINIC_MOCK_NOW = clinicNow;
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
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
  adminId = admin.staff_id;
  adminCookie = cookieFrom(await request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: admin.email, password }),
  }));

  const email = `${marker}-patient@example.com`;
  const signup = await request("/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...consent, full_name: `${marker} Patient`,
      email,
      phone_number: "0129998888",
      date_of_birth: "1990-01-01",
      password,
    }),
  });
  assert.equal(signup.status, 201);
  patientCookie = cookieFrom(signup);
  patientId = (await prisma.patient.findUniqueOrThrow({ where: { email } })).patient_id;

  doctorId = (await prisma.doctor.create({ data: { full_name: `${marker} Doctor` } })).doctor_id;
  roomId = (await prisma.room.create({ data: { name: `${marker} Room` } })).room_id;
  appointmentTypeId = (await prisma.appointmentType.create({
    data: { appointment_type: `${marker} Scaling`, default_duration_minutes: 20, is_active: true },
  })).appointment_type_id;
});

beforeEach(async () => {
  await prisma.queueTicket.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.appointment.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.doctor.update({ where: { doctor_id: doctorId }, data: { deleted_at: null } });
  await prisma.room.update({ where: { room_id: roomId }, data: { deleted_at: null } });
});

after(async () => {
  delete process.env.CLINIC_MOCK_NOW;
  await prisma.queueTicket.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.appointment.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.auditLog.deleteMany({ where: { user_id: { in: [adminId, patientId] } } });
  await prisma.session.deleteMany({ where: { OR: [{ staff_id: adminId }, { patient_id: patientId }] } });
  await prisma.patient.deleteMany({ where: { patient_id: patientId } });
  await prisma.staff.deleteMany({ where: { staff_id: adminId } });
  await prisma.doctor.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.room.deleteMany({ where: { room_id: roomId } });
  await prisma.appointmentType.deleteMany({ where: { appointment_type_id: appointmentTypeId } });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

test("master view groups today's tickets and names the doctor, room, patient and service", async () => {
  const done = await addTicket("completed");
  const serving = await addTicket("in_progress");
  const first = await addTicket("waiting");
  const called = await addTicket("called");
  await addTicket("no_show");

  const view = await masterView();
  assert.equal(view.doctor_name, `${marker} Doctor`);
  assert.equal(view.current_ticket_id, serving);
  assert.deepEqual(view.waiting.map((t) => t.ticket_id), [first, called]);
  assert.deepEqual(view.in_progress.map((t) => t.ticket_id), [serving]);
  assert.deepEqual(view.completed.map((t) => t.ticket_id), [done]);
  const [ticket] = view.in_progress;
  assert.equal(ticket.patient_name, `${marker} Patient`);
  assert.equal(ticket.service, `${marker} Scaling`);
  assert.equal(ticket.doctor_name, `${marker} Doctor`);
  assert.equal(ticket.room_name, `${marker} Room`);
});

test("a patient's check-in is listed in master view at the back of the queue (FR-CHKIN-05)", async () => {
  const walkIn = await addTicket("waiting", 1); // the first arrival of the day
  // An online booking at 09:55; it is 10:00, inside the 15-minute check-in window.
  const booking = await prisma.appointment.create({
    data: {
      patient_id: patientId,
      appointment_type_id: appointmentTypeId,
      doctor_id: doctorId,
      scheduled_datetime: new Date(Date.parse(clinicNow) - 5 * 60_000),
      booking_channel: "online",
      status: "confirmed",
    },
  });
  assert.equal((await masterView()).waiting.length, 1, "no ticket before check-in");

  const checkin = await request(`/api/appointments/${booking.appointment_id}/checkin`, {
    method: "POST",
    headers: { cookie: patientCookie },
  });
  assert.equal(checkin.status, 200);

  const view = await masterView();
  assert.equal(view.waiting.length, 2);
  assert.equal(view.waiting[0].ticket_id, walkIn);
  const ticket = view.waiting[1];
  assert.equal(ticket.status, "waiting");
  assert.equal(ticket.patient_name, `${marker} Patient`);
  assert.equal(ticket.service, `${marker} Scaling`);
  assert.equal(ticket.doctor_name, `${marker} Doctor`);
  assert.equal(ticket.queue_number, "B-002");
  const stored = await prisma.queueTicket.findUniqueOrThrow({ where: { ticket_id: ticket.ticket_id } });
  assert.equal(stored.appointment_id, booking.appointment_id);
  assert.equal(stored.checkin_method, "manual");
  assert.equal((await statusOf(ticket.ticket_id)).appointment, "checked_in");
});

test("master view keeps the names of a deleted doctor and room", async () => {
  await addTicket("waiting");
  await prisma.doctor.update({ where: { doctor_id: doctorId }, data: { deleted_at: new Date() } });
  await prisma.room.update({ where: { room_id: roomId }, data: { deleted_at: new Date() } });
  const [ticket] = (await masterView()).waiting;
  assert.equal(ticket.doctor_name, `${marker} Doctor`);
  assert.equal(ticket.room_name, `${marker} Room`);

  const all = await request("/api/queue/master-view", { headers: { cookie: adminCookie } });
  const body = await all.json() as { doctors: DoctorView[] };
  assert.ok(body.doctors.some((doctor) => doctor.doctor_id === doctorId), "deleted doctor with tickets is listed");
});

test("master view validates and checks the doctor", async () => {
  const invalid = await request("/api/queue/master-view?doctor_id=nope", { headers: { cookie: adminCookie } });
  assert.equal(invalid.status, 400);
  const unknown = await request("/api/queue/master-view?doctor_id=00000000-0000-4000-8000-000000000000", {
    headers: { cookie: adminCookie },
  });
  assert.equal(unknown.status, 404);
});

test("call next completes the current visit and starts the next, in queue order", async () => {
  const serving = await addTicket("in_progress");
  const later = await addTicket("waiting", 5);
  const sooner = await addTicket("waiting", 2);

  const response = await callNext(serving);
  assert.equal(response.status, 200);
  const body = await response.json() as {
    advanced: boolean;
    completed_ticket_id: string;
    called_ticket_id: string;
    doctor: DoctorView;
  };
  assert.equal(body.advanced, true);
  assert.equal(body.completed_ticket_id, serving);
  assert.equal(body.called_ticket_id, sooner);
  assert.equal(body.doctor.current_ticket_id, sooner);

  assert.deepEqual(await statusOf(serving), { queue: "completed", appointment: "completed" });
  assert.deepEqual(await statusOf(sooner), { queue: "in_progress", appointment: "checked_in" });
  assert.deepEqual(await statusOf(later), { queue: "waiting", appointment: "checked_in" });
  const stamps = await prisma.queueTicket.findMany({ where: { ticket_id: { in: [serving, sooner] } } });
  assert.ok(stamps.find((t) => t.ticket_id === serving)?.completed_at);
  assert.ok(stamps.find((t) => t.ticket_id === sooner)?.called_at);

  const audit = await prisma.auditLog.findFirst({
    where: { user_id: adminId, resource: "/queue/call-next" },
    orderBy: { created_at: "desc" },
  });
  assert.deepEqual(audit?.details, { doctor_id: doctorId, completed_ticket_id: serving, called_ticket_id: sooner });
});

test("call next starts the first patient when nobody is in consultation, and finishes the last", async () => {
  const only = await addTicket("waiting");
  const start = await (await callNext(null)).json() as { completed_ticket_id: string | null; called_ticket_id: string };
  assert.equal(start.completed_ticket_id, null);
  assert.equal(start.called_ticket_id, only);

  const finish = await (await callNext(only)).json() as {
    advanced: boolean;
    called_ticket_id: string | null;
    doctor: DoctorView;
  };
  assert.equal(finish.advanced, true);
  assert.equal(finish.called_ticket_id, null);
  assert.equal(finish.doctor.current_ticket_id, null);
  assert.deepEqual(await statusOf(only), { queue: "completed", appointment: "completed" });
});

test("call next with an empty queue is a no-op", async () => {
  await addTicket("completed");
  const response = await callNext(null);
  assert.equal(response.status, 200);
  const body = await response.json() as { advanced: boolean };
  assert.equal(body.advanced, false);
});

test("a stale press is refused without changing anything", async () => {
  const serving = await addTicket("in_progress");
  const waiting = await addTicket("waiting");
  const response = await callNext(null);
  assert.equal(response.status, 409);
  const body = await response.json() as { error: string; doctor: DoctorView };
  assert.equal(body.error, "Queue already advanced");
  assert.equal(body.doctor.current_ticket_id, serving);
  assert.deepEqual(await statusOf(serving), { queue: "in_progress", appointment: "checked_in" });
  assert.deepEqual(await statusOf(waiting), { queue: "waiting", appointment: "checked_in" });
});

test("two simultaneous presses advance exactly one ticket", async () => {
  const serving = await addTicket("in_progress");
  const tickets = [await addTicket(), await addTicket(), await addTicket()];
  const responses = await Promise.all([callNext(serving), callNext(serving), callNext(serving)]);
  const statuses = responses.map((response) => response.status).sort();
  assert.deepEqual(statuses, [200, 409, 409]);

  const view = await masterView();
  assert.equal(view.current_ticket_id, tickets[0]);
  assert.deepEqual(view.completed.map((t) => t.ticket_id), [serving]);
  assert.deepEqual(view.waiting.map((t) => t.ticket_id), tickets.slice(1));
});

test("the patient's live queue reflects call next", async () => {
  const live = async () => {
    const response = await request(`/api/queue/live/${doctorId}`, { headers: { cookie: patientCookie } });
    return response.status === 200 ? (await response.json() as { now_serving: string | null }).now_serving : null;
  };
  const first = await addTicket("waiting");
  const second = await addTicket("waiting");
  const numberOf = async (ticketId: string) =>
    (await prisma.queueTicket.findUniqueOrThrow({ where: { ticket_id: ticketId } })).queue_number;
  assert.equal(await live(), null);
  await callNext(null);
  assert.equal(await live(), await numberOf(first));
  await callNext(first);
  assert.equal(await live(), await numberOf(second));
});

test("only admins may read master view or call next", async () => {
  assert.equal((await request("/api/queue/master-view")).status, 401);
  assert.equal((await request("/api/queue/master-view", { headers: { cookie: patientCookie } })).status, 403);
  assert.equal((await callNext(null, patientCookie)).status, 403);
  const bad = await request("/api/queue/call-next", {
    method: "POST",
    headers: { cookie: adminCookie, "content-type": "application/json" },
    body: JSON.stringify({ doctor_id: doctorId }),
  });
  assert.equal(bad.status, 400);
});
