import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { SuspensionOutcome, StaffRole } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/db";
import { consent, createDoctorWithId } from "./fixtures";
import { hashPassword } from "../src/auth/security";
import { OUTCOME_TO_STATUS, mapStatusFromOutcome } from "../src/moderation/mapping";

const marker = `accounts-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
const NOW = "2030-04-01T02:00:00.000Z"; // 10:00 Asia/Kuala_Lumpur
const TARGET_SLOT = "2030-04-10T05:00:00.000Z"; // 13:00 Asia/Kuala_Lumpur

let server: Server;
let baseUrl: string;
let adminCookie: string;
let adminId: string;
let doctorId: string;
let suggestedPatientId: string;
let patientId: string;
let appointmentTypeId: string;

function email(label: string): string {
  return `${marker}-${label}@example.com`;
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${baseUrl}${path}`, init);
}

function cookieFrom(response: Response): string {
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, "expected a session cookie");
  return cookie;
}

async function createStaff(
  emailAddress: string,
  role: StaffRole,
): Promise<{ id: string; cookie: string }> {
  const staff = await prisma.staff.create({
    data: {
      full_name: `${role} Staff`,
      email: emailAddress,
      phone_number: "0123456789",
      role,
      password_hash: await hashPassword(password),
    },
  });
  const login = await request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: emailAddress, password }),
  });
  return { id: staff.staff_id, cookie: cookieFrom(login) };
}

// FR-AIR-02: three recent no-shows put an account in Suggested.
async function seedSuggested(patientUuid: string): Promise<void> {
  await prisma.appointment.createMany({
    data: [1, 2, 3].map((days) => ({
      patient_id: patientUuid, appointment_type_id: appointmentTypeId, doctor_id: doctorId, booking_channel: "online" as const,
      status: "no_show" as const, scheduled_datetime: new Date(Date.parse(NOW) - days * 24 * 60 * 60 * 1000),
    })),
  });
}

async function createPatient(label: string): Promise<string> {
  const emailAddress = email(label);
  const signup = await request("/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...consent, full_name: `${label} Patient`,
      email: emailAddress,
      phone_number: "0123456789",
      date_of_birth: "1992-06-15",
      password,
    }),
  });
  assert.equal(signup.status, 201);
  const patient = await prisma.patient.findUniqueOrThrow({ where: { email: emailAddress } });
  return patient.patient_id;
}

async function suspend(
  patientUuid: string,
  cookie: string,
  body: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await request(`/api/accounts/${patientUuid}/suspend`, {
    method: "PATCH",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function reinstate(
  patientUuid: string,
  cookie: string,
  body: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await request(`/api/accounts/${patientUuid}/reinstate`, {
    method: "PATCH",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

before(async () => {
  process.env.CLINIC_MOCK_NOW = NOW;
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;

  const admin = await createStaff(email("admin"), StaffRole.admin);
  adminCookie = admin.cookie;
  adminId = admin.id;

  const doctor = await prisma.staff.create({
    data: {
      full_name: "Compliance Doctor",
      email: email("doctor"),
      phone_number: "0123456789",
      role: StaffRole.admin,
      password_hash: await hashPassword(password),
    },
  });
  doctorId = doctor.staff_id;
  await createDoctorWithId(doctorId, marker);

  suggestedPatientId = await createPatient("flagged");
  patientId = await createPatient("regular");

  const appointmentType = await prisma.appointmentType.create({
    data: { appointment_type: "Compliance Checkup", default_duration_minutes: 30, is_active: true },
  });
  appointmentTypeId = appointmentType.appointment_type_id;
});

beforeEach(async () => {
  await prisma.moderationAction.deleteMany({ where: { patient_id: { in: [suggestedPatientId, patientId] } } });
  await prisma.appointment.deleteMany({ where: { patient_id: { in: [suggestedPatientId, patientId] } } });
  await prisma.suspensionRecord.deleteMany({ where: { patient_id: { in: [suggestedPatientId, patientId] } } });
  await prisma.auditLog.deleteMany({ where: { resource: { startsWith: "/accounts/" } } });
  await prisma.patient.updateMany({
    where: { patient_id: { in: [suggestedPatientId, patientId] } },
    data: { account_status: "active", suspension_reason: null },
  });
});

after(async () => {
  await prisma.moderationAction.deleteMany({ where: { patient_id: { in: [suggestedPatientId, patientId] } } });
  await prisma.suspensionRecord.deleteMany({ where: { patient_id: { in: [suggestedPatientId, patientId] } } });
  await prisma.appointment.deleteMany({ where: { patient_id: { in: [suggestedPatientId, patientId] } } });
  await prisma.appointmentType.deleteMany({ where: { appointment_type_id: appointmentTypeId } });
  await prisma.auditLog.deleteMany({ where: { resource: { startsWith: "/accounts/" } } });
  await prisma.session.deleteMany({ where: { staff_id: { in: [adminId, doctorId] } } });
  await prisma.patient.deleteMany({ where: { patient_id: { in: [suggestedPatientId, patientId] } } });
  await prisma.doctor.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.staff.deleteMany({ where: { staff_id: { in: [adminId, doctorId] } } });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

test("OQ-10 maps each review outcome to the account status it produces", () => {
  assert.deepEqual(OUTCOME_TO_STATUS, {
    [SuspensionOutcome.pending]: "flagged",
    [SuspensionOutcome.suspended]: "suspended",
    [SuspensionOutcome.reinstated]: "active",
    [SuspensionOutcome.warned]: "active",
  });
  assert.equal(mapStatusFromOutcome(SuspensionOutcome.pending), "flagged");
  assert.equal(mapStatusFromOutcome(SuspensionOutcome.suspended), "suspended");
  assert.equal(mapStatusFromOutcome(SuspensionOutcome.reinstated), "active");
});

test("the suspended queue is inaccessible to patients and unauthenticated callers", async () => {
  const login = await request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: email("regular"), password }),
  });
  assert.equal((await request("/api/accounts/suspended", { headers: { cookie: cookieFrom(login) } })).status, 403);
  assert.equal((await request("/api/accounts/suspended")).status, 401);
});

test("suspended accounts are listed for reinstate review and clean ones are hidden", async () => {
  await seedSuggested(suggestedPatientId);
  await suspend(suggestedPatientId, adminCookie, { reason: "Active for review" });

  const response = await request("/api/accounts/suspended", { headers: { cookie: adminCookie } });
  assert.equal(response.status, 200);
  const body = (await response.json()) as {
    suspended: Array<{ patient: { patient_id: string }; record: { flagging_reason: string } }>;
  };
  assert.ok(body.suspended.some((row) => row.patient.patient_id === suggestedPatientId), JSON.stringify(body));
  assert.ok(!body.suspended.some((row) => row.patient.patient_id === patientId), JSON.stringify(body));
  const suspendedRow = body.suspended.find((row) => row.patient.patient_id === suggestedPatientId)!;
  assert.ok(suspendedRow.record?.flagging_reason, "expected the suspending record");
});

test("suspend records the counts as the reason and ignores notes, audited", async () => {
  await seedSuggested(suggestedPatientId);
  const result = await suspend(suggestedPatientId, adminCookie, { reason: "typed", admin_notes: "typed" });
  assert.equal(result.status, 200, JSON.stringify(result.body));

  const stored = await prisma.patient.findUniqueOrThrow({ where: { patient_id: suggestedPatientId } });
  assert.equal(stored.account_status, "suspended");
  assert.equal(stored.suspension_reason, "3 no-shows in 90 days");

  const record = await prisma.suspensionRecord.findFirstOrThrow({ where: { patient_id: suggestedPatientId } });
  assert.deepEqual([record.outcome, record.flagging_reason, record.reviewed_by_staff_id, record.admin_notes], ["suspended", "3 no-shows in 90 days", adminId, null]);
  assert.ok(record.reviewed_at);
  assert.ok(await prisma.auditLog.findFirst({ where: { resource: `/accounts/${suggestedPatientId}/suspend` } }), "expected a suspend audit row");
});

test("reinstate returns a suspended account to active, audited", async () => {
  await seedSuggested(suggestedPatientId);
  await suspend(suggestedPatientId, adminCookie, {});
  const result = await reinstate(suggestedPatientId, adminCookie, {});
  assert.equal(result.status, 200, JSON.stringify(result.body));

  const stored = await prisma.patient.findUniqueOrThrow({ where: { patient_id: suggestedPatientId } });
  assert.deepEqual([stored.account_status, stored.suspension_reason], ["active", null]);
  const record = await prisma.suspensionRecord.findFirstOrThrow({ where: { patient_id: suggestedPatientId } });
  assert.equal(record.outcome, "reinstated");
  assert.ok(await prisma.auditLog.findFirst({ where: { resource: `/accounts/${suggestedPatientId}/reinstate` } }), "expected a reinstate audit row");
});

test("a patient cannot suspend or reinstate (BR-07: admin only)", async () => {
  await seedSuggested(suggestedPatientId);
  const login = await request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: email("regular"), password }),
  });
  const patientCookie = cookieFrom(login);

  const suspendResult = await suspend(suggestedPatientId, patientCookie, { reason: "attempt" });
  assert.equal(suspendResult.status, 403, JSON.stringify(suspendResult.body));

  const reinstateResult = await reinstate(suggestedPatientId, patientCookie, {});
  assert.equal(reinstateResult.status, 403, JSON.stringify(reinstateResult.body));
});


test("a suspended patient cannot log in and existing sessions are blocked (FR-MOD-06)", async () => {
  // Obtain a session while the account is still active.
  const activeLogin = await request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: email("flagged"), password }),
  });
  const activeCookie = cookieFrom(activeLogin);

  await seedSuggested(suggestedPatientId);
  await suspend(suggestedPatientId, adminCookie, { reason: "Active suspension" });

  // A fresh login attempt is refused once the account is suspended.
  const suspendedLogin = await request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: email("flagged"), password }),
  });
  assert.equal(suspendedLogin.status, 401);

  // A session created before the suspension is blocked by the middleware.
  const booking = await request("/api/appointments", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: activeCookie },
    body: JSON.stringify({
      appointment_type_id: appointmentTypeId,
      doctor_id: doctorId,
      scheduled_datetime: TARGET_SLOT,
    }),
  });
  assert.equal(booking.status, 403, JSON.stringify(await booking.json()));
});
test("suspend on an account that is not suggested is refused", async () => {
  const result = await suspend(patientId, adminCookie, { reason: "Not warranted" });
  assert.equal(result.status, 409, JSON.stringify(result.body));
  assert.equal(result.body.error, "Account is not suggested for review");
});

test("suspend on an already-suspended account is refused", async () => {
  await seedSuggested(suggestedPatientId);
  await suspend(suggestedPatientId, adminCookie, { reason: "First suspension" });

  const second = await suspend(suggestedPatientId, adminCookie, { reason: "Second suspension" });
  assert.equal(second.status, 409, JSON.stringify(second.body));
  assert.equal(second.body.error, "Account is already suspended");
});

test("reinstate without an active suspension is refused (no record / double reinstate)", async () => {
  const first = await reinstate(patientId, adminCookie, {});
  assert.equal(first.status, 409, JSON.stringify(first.body));
  assert.equal(first.body.error, "Account is not suspended");

  await seedSuggested(suggestedPatientId);
  await suspend(suggestedPatientId, adminCookie, { reason: "Temporary" });
  await reinstate(suggestedPatientId, adminCookie, {});
  const second = await reinstate(suggestedPatientId, adminCookie, {});
  assert.equal(second.status, 409, JSON.stringify(second.body));
});

