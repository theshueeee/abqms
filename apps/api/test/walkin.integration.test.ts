import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import { StaffRole } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/db";
import { hashPassword } from "../src/auth/security";

const marker = `walkin-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
let server: Server | undefined;
let baseUrl: string;
let staffCookie: string;
let doctorId: string;
let appointmentTypeId: string;

function cookieFrom(response: Response): string {
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, "expected a session cookie");
  return cookie;
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${baseUrl}${path}`, init);
}

before(async () => {
  process.env.CLINIC_MOCK_NOW = "2030-02-10T03:00:00.000Z";
  const activeServer = createServer(createApp());
  server = activeServer;
  await new Promise<void>((resolve) => activeServer.listen(0, "127.0.0.1", resolve));
  const address = activeServer.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;

  const doctor = await prisma.staff.create({
    data: {
      full_name: "Walk-in Doctor",
      email: `${marker}-doctor@example.com`,
      phone_number: "0123456789",
      role: StaffRole.dental_assistant,
      password_hash: await hashPassword(password),
    },
  });
  doctorId = doctor.staff_id;

  const login = await request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: doctor.email, password }),
  });
  staffCookie = cookieFrom(login);

  const appointmentType = await prisma.appointmentType.create({
    data: {
      appointment_type: "Walk-in Checkup",
      default_duration_minutes: 30,
      is_active: true,
    },
  });
  appointmentTypeId = appointmentType.appointment_type_id;
});

after(async () => {
  delete process.env.CLINIC_MOCK_NOW;
  try {
    if (doctorId) {
      await prisma.queueTicket.deleteMany({ where: { doctor_staff_id: doctorId } });
      await prisma.appointment.deleteMany({ where: { doctor_staff_id: doctorId } });
      await prisma.patient.deleteMany({ where: { email: { startsWith: "walkin-" } } });
      await prisma.patient.deleteMany({ where: { email: { startsWith: marker } } });
      await prisma.auditLog.deleteMany({ where: { resource: "/walkin/register" } });
      await prisma.session.deleteMany({ where: { staff_id: doctorId } });
      await prisma.staff.deleteMany({ where: { staff_id: doctorId } });
    }
    if (appointmentTypeId) {
      await prisma.appointmentType.deleteMany({ where: { appointment_type_id: appointmentTypeId } });
    }
  } finally {
    try {
      await prisma.$disconnect();
    } finally {
      const activeServer = server;
      if (activeServer?.listening) {
        await new Promise<void>((resolve, reject) => activeServer.close((error) => (error ? reject(error) : resolve())));
      }
    }
  }
});

test("staff can register a guest walk-in atomically", async () => {
  const response = await request("/api/walkin/register", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: staffCookie },
    body: JSON.stringify({
      doctor_staff_id: doctorId,
      appointment_type_id: appointmentTypeId,
      full_name: "Walk-in Guest",
      phone_number: "0112345678",
      date_of_birth: "1995-04-10",
      id_type: "ic",
      id_number: "950410-14-1234",
      checkin_method: "manual",
      is_checkin_verified: false,
    }),
  });
  assert.equal(response.status, 201);
  const body = (await response.json()) as {
    appointment: { appointment_id: string; status: string };
    queue_ticket: {
      ticket_id: string;
      queue_number: string;
      queue_status: string;
      checkin_method: string;
      is_checkin_verified: boolean;
    };
  };
  assert.equal(body.appointment.status, "checked_in");
  assert.equal(body.queue_ticket.queue_number, "B-001");
  assert.equal(body.queue_ticket.queue_status, "waiting");
  assert.equal(body.queue_ticket.checkin_method, "manual");
  assert.equal(body.queue_ticket.is_checkin_verified, false);

  const appointment = await prisma.appointment.findUniqueOrThrow({
    where: { appointment_id: body.appointment.appointment_id },
  });
  assert.equal(appointment.booking_channel, "walk_in");
  const ticket = await prisma.queueTicket.findUniqueOrThrow({
    where: { ticket_id: body.queue_ticket.ticket_id },
  });
  assert.equal(ticket.appointment_id, appointment.appointment_id);
  assert.equal(ticket.checkin_method, "manual");
  assert.equal(ticket.is_checkin_verified, false);
});

test("walk-in registration is refused in PM mode", async () => {
  process.env.CLINIC_MOCK_NOW = "2030-02-10T04:00:00.000Z";
  try {
    const response = await request("/api/walkin/register", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: staffCookie },
      body: JSON.stringify({
        doctor_staff_id: doctorId,
        appointment_type_id: appointmentTypeId,
        full_name: "PM Guest",
        phone_number: "0112345678",
        id_type: "ic",
        id_number: "950410-14-9999",
        checkin_method: "manual",
      }),
    });
    assert.equal(response.status, 409);
  } finally {
    process.env.CLINIC_MOCK_NOW = "2030-02-10T03:00:00.000Z";
  }
});
