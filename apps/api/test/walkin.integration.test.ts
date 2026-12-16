import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import { StaffRole } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/db";
import { createDoctorWithId } from "./fixtures";
import { hashPassword } from "../src/auth/security";

const marker = `walkin-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
let server: Server | undefined;
let baseUrl: string;
let staffCookie: string;
let doctorId: string;
let roomId: string;
let appointmentTypeId: string;

function cookieFrom(response: Response): string {
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, "expected a session cookie");
  return cookie;
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${baseUrl}${path}`, init);
}

function expandedWalkinInput(overrides: Record<string, unknown> = {}) {
  return {
    doctor_id: doctorId,
    room_id: roomId,
    appointment_type_id: appointmentTypeId,
    full_name: "Expanded Walk-in Patient",
    date_of_birth: "1995-04-10",
    id_type: "ic",
    id_number: "950410-14-1234",
    checkin_method: "manual",
    is_checkin_verified: false,
    auto_rn: true,
    use_parent_id_number: false,
    is_external_patient: false,
    gender: "Female",
    home_address: "10 Jalan Mawar",
    home_state: "Selangor",
    home_office_phone: "0387654321",
    mobile_phone: "0112345678",
    next_of_kin_name: "Next of Kin",
    next_of_kin_contact: "0123456789",
    ...overrides,
  };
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
  await createDoctorWithId(doctorId, marker);
  roomId = (await prisma.room.create({ data: { name: `${marker} room` } })).room_id;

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
      const registered = await prisma.appointment.findMany({
        where: { doctor_id: doctorId },
        select: { patient_id: true },
      });
      await prisma.queueTicket.deleteMany({ where: { doctor_id: doctorId } });
      await prisma.appointment.deleteMany({ where: { doctor_id: doctorId } });
      await prisma.patient.deleteMany({ where: { patient_id: { in: registered.map((row) => row.patient_id) } } });
      await prisma.patient.deleteMany({ where: { email: { startsWith: marker } } });
      await prisma.auditLog.deleteMany({ where: { resource: "/walkin/register", user_id: doctorId } });
      await prisma.session.deleteMany({ where: { staff_id: doctorId } });
      await prisma.doctor.deleteMany({ where: { doctor_id: doctorId } });
      await prisma.room.deleteMany({ where: { room_id: roomId } });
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
      doctor_id: doctorId,
      room_id: roomId,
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
        doctor_id: doctorId,
        room_id: roomId,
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

test("expanded walk-in details are persisted and parent ID matching reuses the patient", async () => {
  const firstResponse = await request("/api/walkin/register", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: staffCookie },
    body: JSON.stringify(expandedWalkinInput({
      use_parent_id_number: true,
      email: `${marker}-expanded@example.com`,
      title: "Ms",
      race: "Malay",
      nationality: "Malaysian",
      marital_status: "Single",
      religion: "Islam",
      educational_level: "Tertiary",
      occupation_status: "Employed",
      occupation: "Engineer",
      referred_by: "Clinic",
      oku_no: "OKU-123",
      pensioner_no: "PEN-123",
      home_postcode: "43000",
      home_city: "Kajang",
      office_address: "20 Jalan Office",
      office_postcode: "43000",
      office_city: "Kajang",
      office_state: "Selangor",
      next_of_kin_relationship: "Parent",
      next_of_kin_email: "kin@example.com",
      next_of_kin_address: "10 Jalan Mawar",
      matric_no: "A12345",
      matric_year: 2020,
      faculty: "Dentistry",
    })),
  });
  assert.equal(firstResponse.status, 201);
  const firstBody = (await firstResponse.json()) as {
    patient: { patient_id: string; registration_no: string; age: number };
  };
  assert.match(firstBody.patient.registration_no, /^RN-20300210-[A-F0-9]{8}$/);
  assert.equal(firstBody.patient.age, 34);

  const patient = await prisma.patient.findUniqueOrThrow({
    where: { patient_id: firstBody.patient.patient_id },
    include: { next_of_kin: true },
  });
  assert.equal(patient.registration_date?.toISOString().slice(0, 10), "2030-02-10");
  assert.equal(patient.auto_rn, true);
  assert.equal(patient.use_parent_id_number, true);
  assert.equal(patient.is_external_patient, false);
  assert.equal(patient.home_address, "10 Jalan Mawar");
  assert.equal(patient.home_office_phone, "0387654321");
  assert.equal(patient.mobile_phone, "0112345678");
  assert.equal(patient.matric_year, 2020);
  assert.equal(patient.next_of_kin?.name, "Next of Kin");
  assert.equal(patient.next_of_kin?.contact, "0123456789");

  const secondResponse = await request("/api/walkin/register", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: staffCookie },
    body: JSON.stringify(expandedWalkinInput({
      full_name: "Same Parent ID Patient",
      use_parent_id_number: true,
      is_external_patient: true,
    })),
  });
  assert.equal(secondResponse.status, 201);
  const secondBody = (await secondResponse.json()) as {
    patient: { patient_id: string; registration_no: string };
  };
  assert.equal(secondBody.patient.patient_id, firstBody.patient.patient_id);
  assert.equal(secondBody.patient.registration_no, firstBody.patient.registration_no);
  const updatedPatient = await prisma.patient.findUniqueOrThrow({
    where: { patient_id: firstBody.patient.patient_id },
  });
  assert.equal(updatedPatient.full_name, "Same Parent ID Patient");
  assert.equal(updatedPatient.is_external_patient, true);
});

test("manual registration numbers are required and must be unique", async () => {
  const firstResponse = await request("/api/walkin/register", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: staffCookie },
    body: JSON.stringify(expandedWalkinInput({
      auto_rn: false,
      registration_no: "MANUAL-RN-001",
      id_number: "900101-14-3001",
    })),
  });
  assert.equal(firstResponse.status, 201);
  const firstBody = (await firstResponse.json()) as {
    patient: { registration_no: string };
  };
  assert.equal(firstBody.patient.registration_no, "MANUAL-RN-001");

  const duplicateResponse = await request("/api/walkin/register", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: staffCookie },
    body: JSON.stringify(expandedWalkinInput({
      auto_rn: false,
      registration_no: "MANUAL-RN-001",
      id_number: "900101-14-3002",
    })),
  });
  assert.equal(duplicateResponse.status, 409);

  const missingNumberResponse = await request("/api/walkin/register", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: staffCookie },
    body: JSON.stringify(expandedWalkinInput({
      auto_rn: false,
      id_number: "900101-14-3003",
      registration_no: undefined,
    })),
  });
  assert.equal(missingNumberResponse.status, 400);
});

test("expanded walk-in requests require marked patient and next-of-kin fields", async () => {
  const response = await request("/api/walkin/register", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: staffCookie },
    body: JSON.stringify({
      doctor_id: doctorId,
      room_id: roomId,
      appointment_type_id: appointmentTypeId,
      full_name: "Incomplete Patient",
      date_of_birth: "1995-04-10",
      id_type: "ic",
      id_number: "950410-14-5555",
      auto_rn: true,
      gender: "Female",
    }),
  });
  assert.equal(response.status, 400);
});
