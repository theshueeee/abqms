import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, test } from "node:test";
import { Prisma, StaffRole } from "@prisma/client";
import { createApp } from "../src/app";
import { createToken, hashPassword, hashToken } from "../src/auth/security";
import { prisma } from "../src/db";
import { ERASED_NAME } from "../src/patients/erase";
import { consent } from "./fixtures";

// F-23: a patient sees, corrects and deletes their own data; an admin deletes it for those who cannot sign in.

const marker = `mydata-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
const NOW = new Date("2030-02-11T03:00:00.000Z"); // Monday, 11:00 in the clinic
const TYPE_ID = "10000000-0000-4000-8000-000000000001";

let server: Server;
let baseUrl: string;
let password_hash: string;
let admin: { staff_id: string; cookie: string };
let doctorId: string;
let roomId: string;
let seq = 0;
const patientIds: string[] = [];

async function call(method: string, path: string, cookie = "", body?: unknown) {
  const response = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: { "content-type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: response.status,
    cookie: response.headers.get("set-cookie")?.split(";", 1)[0] ?? "",
    body: (await response.json().catch(() => ({}))) as Record<string, any>,
  };
}

const newEmail = () => `${marker}-${(seq += 1)}@example.com`;

async function signIn(email: string, secret = password) {
  const response = await call("POST", "/auth/login", "", { email, password: secret });
  assert.equal(response.status, 200);
  return response.cookie;
}

async function createPatient(extra: Partial<Prisma.PatientUncheckedCreateInput> = {}) {
  const email = newEmail();
  const patient = await prisma.patient.create({
    data: {
      full_name: `${marker} patient`, email, phone_number: "0123456789", date_of_birth: new Date("1990-05-05T00:00:00.000Z"),
      password_hash, privacy_notice_version: consent.privacy_notice_version, privacy_consent_at: NOW, ...extra,
    },
  });
  patientIds.push(patient.patient_id);
  return { id: patient.patient_id, email };
}

const appointment = (patient_id: string, scheduled: string, status: Prisma.AppointmentUncheckedCreateInput["status"] = "confirmed") =>
  prisma.appointment.create({
    data: { patient_id, doctor_id: doctorId, appointment_type_id: TYPE_ID, scheduled_datetime: new Date(scheduled), booking_channel: "online", status },
  });

const stored = (patient_id: string) => prisma.patient.findUniqueOrThrow({ where: { patient_id }, include: { next_of_kin: true } });

before(async () => {
  process.env.CLINIC_MOCK_NOW = NOW.toISOString();
  password_hash = await hashPassword(password);
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;
  const email = newEmail();
  const staff = await prisma.staff.create({ data: { full_name: marker, email, phone_number: "0123456789", role: StaffRole.admin, password_hash } });
  admin = { staff_id: staff.staff_id, cookie: await signIn(email) };
  doctorId = (await prisma.doctor.create({ data: { full_name: marker } })).doctor_id;
  roomId = (await prisma.room.create({ data: { name: marker } })).room_id;
});

after(async () => {
  delete process.env.CLINIC_MOCK_NOW;
  const owned = { patient_id: { in: patientIds } };
  await prisma.auditLog.deleteMany({ where: { user_id: { in: [...patientIds, admin.staff_id] } } });
  await prisma.queueTicket.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.appointment.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.session.deleteMany({ where: { OR: [owned, { staff_id: admin.staff_id }] } });
  await prisma.passwordResetToken.deleteMany({ where: owned });
  await prisma.patient.deleteMany({ where: owned });
  await prisma.staff.deleteMany({ where: { full_name: marker } });
  await prisma.room.deleteMany({ where: { room_id: roomId } });
  await prisma.doctor.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.loginAttempt.deleteMany({ where: { attempt_key: { contains: marker } } });
  await prisma.$disconnect();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("a patient sees their own data and nobody else's (FR-DATA-01)", async () => {
  const patient = await createPatient({
    last_known_id_type: "ic", last_known_id_number: "900505101234", home_address: "1 Jalan Satu",
    next_of_kin: { create: { name: "Kin One", contact: "0198765432" } },
  } as Partial<Prisma.PatientUncheckedCreateInput>);
  const { status, body } = await call("GET", "/patients/me", await signIn(patient.email));
  assert.equal(status, 200);
  assert.equal(body.patient.email, patient.email);
  assert.equal(body.patient.last_known_id_number, "900505101234");
  assert.equal(body.patient.next_of_kin.name, "Kin One");
  assert.equal(body.patient.account_status, "active");
  assert.ok(!("password_hash" in body.patient));

  assert.equal((await call("GET", "/patients/me")).status, 401);
  for (const [method, path, sent] of [
    ["GET", "/patients/me", undefined], ["PATCH", "/patients/me", { full_name: "No One" }],
    ["PUT", "/patients/me/ai-consent", { ai_consent: true }], ["POST", "/patients/me/erase", { password }],
  ] as const) assert.equal((await call(method, path, admin.cookie, sent)).status, 403, `${method} ${path}`);
});

test("a patient corrects their details and next of kin (FR-DATA-02)", async () => {
  const other = await createPatient();
  const patient = await createPatient({ mobile_phone: "0123456789", home_city: "Kajang" });
  const cookie = await signIn(patient.email);
  const saved = await call("PATCH", "/patients/me", cookie, {
    full_name: "New Name", phone_number: "0111111111", date_of_birth: "1991-06-06", home_address: "2 Jalan Dua", home_city: "",
    next_of_kin: { name: "Kin Two", relationship: "", contact: "0198765432", email: "", address: "" },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const row = await stored(patient.id);
  assert.equal(row.full_name, "New Name");
  assert.equal(row.phone_number, "0111111111");
  assert.equal(row.mobile_phone, "0111111111");
  assert.equal(row.date_of_birth.toISOString(), "1991-06-06T00:00:00.000Z");
  assert.equal(row.home_address, "2 Jalan Dua");
  assert.equal(row.home_city, null);
  assert.deepEqual([row.next_of_kin?.name, row.next_of_kin?.relationship], ["Kin Two", null]);
  assert.equal((await stored(other.id)).full_name, `${marker} patient`);

  const audit = await prisma.auditLog.findFirstOrThrow({ where: { user_id: patient.id, event: "privacy.update" } });
  assert.doesNotMatch(JSON.stringify(audit.details), /New Name|0111111111|Jalan/);

  assert.equal((await call("PATCH", "/patients/me", cookie, { next_of_kin: null })).status, 200);
  assert.equal((await stored(patient.id)).next_of_kin, null);

  for (const bad of [
    {}, { current_password: password }, { full_name: "" }, { date_of_birth: "2030-02-12" }, { date_of_birth: "2001-02-30" },
    { account_status: "active" }, { last_known_id_number: "1" }, { email: "nope" },
  ]) assert.equal((await call("PATCH", "/patients/me", cookie, bad)).status, 400, JSON.stringify(bad));
});

test("changing the email needs the password and an unused address (FR-DATA-02)", async () => {
  const other = await createPatient();
  const patient = await createPatient();
  const cookie = await signIn(patient.email);
  const staffEmail = (await prisma.staff.findUniqueOrThrow({ where: { staff_id: admin.staff_id } })).email;
  const next = newEmail();
  const change = (email: string, current_password?: string) => call("PATCH", "/patients/me", cookie, { email, current_password });

  assert.equal((await change(next)).status, 403);
  assert.equal((await change(next, "wrong password")).status, 403);
  assert.equal((await change(other.email.toUpperCase(), password)).status, 409);
  assert.equal((await change(staffEmail, password)).status, 409);
  assert.equal((await stored(patient.id)).email, patient.email);

  const token = createToken();
  await prisma.passwordResetToken.create({ data: { token_hash: hashToken(token), patient_id: patient.id, expires_at: new Date(Date.now() + 60_000) } });
  assert.equal((await change(next, password)).status, 200);
  await signIn(next);
  // A link already sent to the old address no longer works.
  assert.equal((await call("POST", "/auth/reset-password", "", { token, password: "another long password" })).status, 400);
  // The same address again is not a change, so it needs no password.
  assert.equal((await change(next)).status, 200);
});

test("turning AI consent off deletes the summaries (FR-DATA-03)", async () => {
  const patient = await createPatient({ ai_consent_at: NOW });
  const cookie = await signIn(patient.email);
  await prisma.aiReviewSummary.create({
    data: { patient_id: patient.id, requested_by_staff_id: admin.staff_id, facts: {}, facts_key: "k", summary: "s", suggested_action: "flag", model: "m" },
  });
  assert.equal((await call("PUT", "/patients/me/ai-consent", cookie, { ai_consent: "no" })).status, 400);
  assert.equal((await call("PUT", "/patients/me/ai-consent", cookie, { ai_consent: false })).status, 204);
  assert.equal((await stored(patient.id)).ai_consent_at, null);
  assert.equal(await prisma.aiReviewSummary.count({ where: { patient_id: patient.id } }), 0);
  assert.equal((await call("PUT", "/patients/me/ai-consent", cookie, { ai_consent: true })).status, 204);
  assert.equal((await stored(patient.id)).ai_consent_at?.toISOString(), NOW.toISOString());
  assert.equal(await prisma.auditLog.count({ where: { user_id: patient.id, event: "privacy.ai_consent" } }), 2);
});

/** A patient with a marked value in every place the system keeps personal data. */
async function createFullPatient(secret: string) {
  const text = Object.fromEntries([
    "full_name", "title", "gender", "nationality", "referred_by", "registration_no", "home_address", "home_postcode", "home_city",
    "home_state", "home_office_phone", "mobile_phone", "matric_no", "faculty", "suspension_reason", "last_known_id_type",
    "last_known_id_number", "consent_guardian_name", "phone_number",
  ].map((field) => [field, `${secret} ${field}`]));
  const email = `${secret}@example.com`;
  const { patient_id } = await prisma.patient.create({
    data: {
      ...(text as { full_name: string; phone_number: string }), email, password_hash, date_of_birth: new Date("1990-05-05T00:00:00.000Z"),
      matric_year: 2011, registration_date: NOW, ai_consent_at: NOW, privacy_consent_at: NOW,
      next_of_kin: { create: { name: secret, contact: secret, address: secret, email: `${secret}-kin@example.com`, relationship: secret } },
    },
  });
  patientIds.push(patient_id);
  const past = await appointment(patient_id, "2030-01-15T05:00:00.000Z", "completed");
  const upcoming = await appointment(patient_id, "2030-02-14T05:00:00.000Z");
  await prisma.queueTicket.create({
    data: {
      appointment_id: past.appointment_id, patient_id, doctor_id: doctorId, room_id: roomId, queue_date: new Date("2030-01-15"), queue_number: "B-001",
      original_position: 1, current_position: 1, checkin_method: "ocr", queue_status: "completed", ocr_id_type: secret, ocr_id_number: secret, override_reason: secret,
    },
  });
  await prisma.rescheduleLog.create({
    data: { appointment_id: past.appointment_id, patient_id, old_scheduled_datetime: NOW, new_scheduled_datetime: NOW, reason: secret },
  });
  const record = await prisma.suspensionRecord.create({ data: { patient_id, flagging_reason: secret, triggered_by: "staff", admin_notes: secret } });
  await prisma.moderationAction.create({ data: { patient_id, suspension_id: record.suspension_id, action: "warned", staff_id: admin.staff_id, notes: secret } });
  await prisma.aiReviewSummary.create({
    data: { patient_id, requested_by_staff_id: admin.staff_id, facts: { secret }, facts_key: secret, summary: secret, suggested_action: "flag", model: "m" },
  });
  await prisma.pushSubscription.create({ data: { patient_id, endpoint: `https://push.example/${secret}`, p256dh: secret, auth: secret } });
  await prisma.passwordResetToken.create({ data: { token_hash: hashToken(createToken()), patient_id, expires_at: NOW } });
  await prisma.loginAttempt.create({ data: { attempt_key: `203.0.113.7:${email}`, failures: 1 } });
  await prisma.auditLog.createMany({
    data: [
      { user_id: patient_id, actor_type: "patient", event: "auth.login", action: "POST", resource: "/auth/login", ip_address: `ip-${secret}`, details: {} },
      { user_id: admin.staff_id, actor_type: "staff", event: "walkin.register", action: "POST", resource: "/walkin/register", ip_address: "198.51.100.1", details: { patient_id, registration_no: `${secret} registration_no`, outcome: "registered" } },
    ],
  });
  return { patient_id, email, past, upcoming };
}

/** Every table whose rows still contain the text anywhere. */
async function tablesContaining(text: string): Promise<string[]> {
  const found: string[] = [];
  for (const { name } of Prisma.dmmf.datamodel.models) {
    const [{ n }] = await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "${name}" t WHERE to_jsonb(t)::text ILIKE $1`, `%${text}%`);
    if (n > 0) found.push(name);
  }
  return found;
}

test("deleting an account leaves no personal value in any table (FR-DATA-04)", async () => {
  const secret = `secret-${marker}`;
  const patient = await createFullPatient(secret);
  const cookie = await signIn(patient.email);
  assert.ok((await tablesContaining(secret)).length >= 8);

  assert.equal((await call("POST", "/patients/me/erase", cookie, { password: "wrong password" })).status, 403);
  assert.equal((await stored(patient.patient_id)).erased_at, null);
  const erased = await call("POST", "/patients/me/erase", cookie, { password });
  assert.equal(erased.status, 204, JSON.stringify(erased.body));

  assert.deepEqual(await tablesContaining(secret), []);
  const row = await stored(patient.patient_id);
  assert.equal(row.full_name, ERASED_NAME);
  assert.ok(row.erased_at);
  // A new Patient column must be cleared in erase.ts, or be added here because it is not personal.
  const kept = Object.entries(row).filter(([, value]) => value !== null && value !== false).map(([key]) => key).sort();
  assert.deepEqual(kept, ["account_status", "created_at", "date_of_birth", "email", "erased_at", "full_name", "password_hash", "patient_id", "phone_number", "updated_at"]);
  assert.equal(row.date_of_birth.getUTCFullYear(), 1900);

  // Visits stay for the analytics; only the upcoming one changes.
  const visits = await prisma.appointment.findMany({ where: { patient_id: patient.patient_id }, orderBy: { scheduled_datetime: "asc" } });
  assert.deepEqual(visits.map((visit) => visit.status), ["completed", "cancelled"]);
  assert.equal(visits[1].cancelled_by_patient_id, patient.patient_id);
  assert.equal(await prisma.queueTicket.count({ where: { patient_id: patient.patient_id } }), 1);

  assert.equal((await call("GET", "/auth/me", cookie)).status, 401);
  assert.equal((await call("POST", "/auth/login", "", { email: patient.email, password })).status, 401);
  const audit = await prisma.auditLog.findMany({ where: { user_id: patient.patient_id } });
  assert.ok(audit.some((entry) => entry.event === "account.erase"));
  assert.ok(audit.every((entry) => entry.ip_address === null));
  // The admin's own address stays: it is not the patient's.
  assert.equal(await prisma.auditLog.count({ where: { user_id: admin.staff_id, ip_address: "198.51.100.1" } }), 1);
});

test("an admin deletes a suspended patient, who then appears nowhere (FR-DATA-05)", async () => {
  const patient = await createPatient({ account_status: "suspended", last_known_id_type: "passport", last_known_id_number: `${marker}-id` });
  const self = await signIn((await createPatient()).email);
  assert.equal((await call("POST", `/accounts/${patient.id}/erase`, self)).status, 403);
  assert.equal((await call("POST", `/accounts/${patient.id}/erase`)).status, 401);
  assert.equal((await call("POST", "/accounts/nope/erase", admin.cookie)).status, 400);
  assert.equal((await call("POST", `/accounts/${patient.id}/erase`, admin.cookie)).status, 204);
  assert.equal((await call("POST", `/accounts/${patient.id}/erase`, admin.cookie)).status, 404);

  for (const q of [ERASED_NAME, patient.id, "erased.local"]) {
    const { body } = await call("GET", `/patients/search?q=${encodeURIComponent(q)}`, admin.cookie);
    assert.ok(!body.patients.some((row: { patient_id: string }) => row.patient_id === patient.id), q);
  }
  assert.equal((await call("GET", `/accounts/${patient.id}/timeline`, admin.cookie)).status, 404);
  assert.equal((await call("PATCH", `/accounts/${patient.id}/flag`, admin.cookie, { reason: "x" })).status, 404);
  assert.equal((await call("POST", `/accounts/${patient.id}/ai-summary`, admin.cookie)).status, 404);
  assert.equal((await call("POST", "/appointments", admin.cookie, {
    patient_id: patient.id, doctor_id: doctorId, appointment_type_id: TYPE_ID, scheduled_datetime: "2030-02-15T05:00:00.000Z",
  })).status, 403);

  // The same person coming back at the counter is a new patient.
  const walkin = await call("POST", "/walkin/register", admin.cookie, {
    ...consent, doctor_id: doctorId, room_id: roomId, appointment_type_id: TYPE_ID, full_name: `${marker} returns`, phone_number: "0112345678",
    date_of_birth: "1990-05-05", id_type: "passport", id_number: `${marker}-id`,
  });
  assert.equal(walkin.status, 201, JSON.stringify(walkin.body));
  const ticket = await prisma.queueTicket.findFirstOrThrow({ where: { doctor_id: doctorId, queue_date: new Date("2030-02-11") } });
  patientIds.push(ticket.patient_id);
  assert.notEqual(ticket.patient_id, patient.id);

  // That new patient is waiting right now.
  const waiting = await call("POST", `/accounts/${ticket.patient_id}/erase`, admin.cookie);
  assert.equal(waiting.status, 409);
  assert.equal((await stored(ticket.patient_id)).full_name, `${marker} returns`);
  await prisma.queueTicket.update({ where: { ticket_id: ticket.ticket_id }, data: { queue_status: "completed" } });
  assert.equal((await call("POST", `/accounts/${ticket.patient_id}/erase`, admin.cookie)).status, 204);
});

test("a booking and a deletion at the same moment never leave an open visit", async () => {
  for (const date of ["12", "13", "14", "15", "18"]) {
    const patient = await createPatient();
    const cookie = await signIn(patient.email);
    const [booking, erased] = await Promise.all([
      call("POST", "/appointments", cookie, { doctor_id: doctorId, appointment_type_id: TYPE_ID, scheduled_datetime: `2030-02-${date}T06:00:00.000Z` }),
      call("POST", `/accounts/${patient.id}/erase`, admin.cookie),
    ]);
    assert.equal(erased.status, 204);
    assert.ok([201, 401, 403].includes(booking.status), `${booking.status} ${JSON.stringify(booking.body)}`);
    assert.equal(await prisma.appointment.count({ where: { patient_id: patient.id, status: { in: ["pending", "confirmed"] } } }), 0);
  }
});

test("wrong passwords are limited the same way as at sign-in", async () => {
  const patient = await createPatient();
  const cookie = await signIn(patient.email);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.equal((await call("POST", "/patients/me/erase", cookie, { password: "wrong password" })).status, 403);
  }
  assert.equal((await call("POST", "/patients/me/erase", cookie, { password })).status, 429);
  assert.equal((await stored(patient.id)).erased_at, null);
});
