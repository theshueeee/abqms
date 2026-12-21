import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import { createApp } from "../src/app";
import { hashPassword } from "../src/auth/security";
import { prisma } from "../src/db";

const marker = `records-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
const idNumber = "900101145678";
let server: Server;
let baseUrl: string;
let ownerCookie: string;
let emptyCookie: string;
let adminCookie: string;
let pastId: string;
let upcomingId: string;

async function signIn(email: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, "expected a session cookie");
  return cookie;
}

function records(cookie?: string, query = ""): Promise<Response> {
  return fetch(`${baseUrl}/api/patients/me/records${query}`, { headers: cookie ? { cookie } : {} });
}

before(async () => {
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;

  const password_hash = await hashPassword(password);
  const createPatient = (label: string) =>
    prisma.patient.create({
      data: {
        full_name: `${marker} ${label}`,
        email: `${marker}-${label}@example.com`,
        phone_number: "0123456789",
        date_of_birth: new Date("1990-01-01"),
        password_hash,
        last_known_id_type: "ic",
        last_known_id_number: idNumber,
      },
    });
  const owner = await createPatient("owner");
  const other = await createPatient("other");
  await createPatient("empty");
  const admin = await prisma.staff.create({
    data: {
      full_name: `${marker} Admin Person`,
      email: `${marker}-admin@example.com`,
      phone_number: "0123456789",
      role: "admin",
      password_hash,
    },
  });
  const doctor = await prisma.doctor.create({ data: { full_name: `${marker} Dr Gone`, deleted_at: new Date() } });
  const type = await prisma.appointmentType.create({
    data: { appointment_type: `${marker} Scaling`, default_duration_minutes: 30 },
  });
  const reason = await prisma.cancellationReason.create({
    data: { reason_text: `${marker} Feeling better`, is_active: false },
  });
  const visit = { appointment_type_id: type.appointment_type_id, doctor_id: doctor.doctor_id };

  const past = await prisma.appointment.create({
    data: {
      ...visit,
      patient_id: owner.patient_id,
      scheduled_datetime: new Date("2026-03-02T05:00:00.000Z"),
      booking_channel: "walk_in",
      status: "cancelled",
      cancellation_reason_id: reason.reason_id,
      cancelled_by_staff_id: admin.staff_id,
      queue_ticket: {
        create: {
          patient_id: owner.patient_id,
          doctor_id: doctor.doctor_id,
          queue_date: new Date("2026-03-02T00:00:00.000Z"),
          queue_number: "B-007",
          queue_status: "no_show",
          original_position: 1,
          current_position: 1,
          checkin_method: "ocr",
          ocr_id_type: "ic",
          ocr_id_number: idNumber,
          override_reason: `${marker} staff note`,
          override_by_staff_id: admin.staff_id,
        },
      },
    },
  });
  pastId = past.appointment_id;
  const upcoming = await prisma.appointment.create({
    data: {
      ...visit,
      patient_id: owner.patient_id,
      scheduled_datetime: new Date("2030-03-05T06:00:00.000Z"),
      booking_channel: "online",
      reschedule_logs: {
        create: [
          {
            patient_id: owner.patient_id,
            old_scheduled_datetime: new Date("2030-03-01T05:00:00.000Z"),
            new_scheduled_datetime: new Date("2030-03-03T05:00:00.000Z"),
            reason: "Exam",
            rescheduled_at: new Date("2026-02-01T00:00:00.000Z"),
          },
          {
            patient_id: owner.patient_id,
            old_scheduled_datetime: new Date("2030-03-03T05:00:00.000Z"),
            new_scheduled_datetime: new Date("2030-03-05T06:00:00.000Z"),
            reason: "Travel",
            rescheduled_at: new Date("2026-02-02T00:00:00.000Z"),
          },
        ],
      },
    },
  });
  upcomingId = upcoming.appointment_id;
  await prisma.appointment.create({
    data: {
      ...visit,
      patient_id: other.patient_id,
      scheduled_datetime: new Date("2030-03-06T05:00:00.000Z"),
      booking_channel: "online",
    },
  });

  ownerCookie = await signIn(owner.email);
  emptyCookie = await signIn(`${marker}-empty@example.com`);
  adminCookie = await signIn(admin.email);
});

after(async () => {
  const mine = { email: { startsWith: marker } };
  const appointments = { patient: mine };
  await prisma.queueTicket.deleteMany({ where: { patient: mine } });
  await prisma.appointment.deleteMany({ where: appointments });
  await prisma.session.deleteMany({ where: { OR: [{ patient: mine }, { staff: mine }] } });
  await prisma.patient.deleteMany({ where: mine });
  await prisma.doctor.deleteMany({ where: { full_name: { startsWith: marker } } });
  await prisma.appointmentType.deleteMany({ where: { appointment_type: { startsWith: marker } } });
  await prisma.cancellationReason.deleteMany({ where: { reason_text: { startsWith: marker } } });
  await prisma.staff.deleteMany({ where: mine });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

test("a patient reads only their own records, newest first, with nothing private", async () => {
  const response = await records(ownerCookie);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  // The exact body: no password, ID number, patient, staff or ticket ids, or other patient's visit.
  assert.deepEqual(await response.json(), {
    records: [
      {
        appointment_id: upcomingId,
        scheduled_datetime: "2030-03-05T06:00:00.000Z",
        status: "confirmed",
        booking_channel: "online",
        appointment_type: { appointment_type: `${marker} Scaling` },
        doctor: { full_name: `${marker} Dr Gone` },
        cancellation_reason: null,
        queue_ticket: null,
        parent: null,
        follow_ups: [],
        reschedule_logs: [
          {
            old_scheduled_datetime: "2030-03-03T05:00:00.000Z",
            new_scheduled_datetime: "2030-03-05T06:00:00.000Z",
            reason: "Travel",
            rescheduled_at: "2026-02-02T00:00:00.000Z",
          },
          {
            old_scheduled_datetime: "2030-03-01T05:00:00.000Z",
            new_scheduled_datetime: "2030-03-03T05:00:00.000Z",
            reason: "Exam",
            rescheduled_at: "2026-02-01T00:00:00.000Z",
          },
        ],
      },
      {
        appointment_id: pastId,
        scheduled_datetime: "2026-03-02T05:00:00.000Z",
        status: "cancelled",
        booking_channel: "walk_in",
        appointment_type: { appointment_type: `${marker} Scaling` },
        doctor: { full_name: `${marker} Dr Gone` },
        cancellation_reason: { reason_text: `${marker} Feeling better` },
        queue_ticket: { queue_number: "B-007", queue_status: "no_show" },
        parent: null,
        follow_ups: [],
        reschedule_logs: [],
      },
    ],
  });
});

test("the request cannot choose another patient, and a new patient has no records", async () => {
  const other = await prisma.patient.findUniqueOrThrow({ where: { email: `${marker}-other@example.com` } });
  const response = await records(emptyCookie, `?patient_id=${other.patient_id}`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { records: [] });
});

test("records refuse a missing session and an admin", async () => {
  assert.equal((await records()).status, 401);
  assert.equal((await records(adminCookie)).status, 403);
});
