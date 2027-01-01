import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, test } from "node:test";
import { StaffRole } from "@prisma/client";
import { createApp } from "../src/app";
import { hashPassword } from "../src/auth/security";
import { prisma } from "../src/db";
import { calculateAge, NOTICE_VERSION } from "../src/privacy/consent";
import { consent } from "./fixtures";

// F-21: recorded consent at signup, at the counter and for patients from before the notice.

const marker = `privacy-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
const NOW = new Date("2030-02-10T03:00:00.000Z"); // 11:00 on 10 Feb in the clinic
const TYPE_ID = "10000000-0000-4000-8000-000000000001";

let server: Server;
let baseUrl: string;
let adminCookie: string;
let doctorId: string;
let roomId: string;
let seq = 0;

async function call(path: string, body?: unknown, cookie = "") {
  const response = await fetch(`${baseUrl}/api${path}`, {
    method: body === undefined ? "GET" : "POST",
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
const signup = (extra: object) =>
  call("/auth/signup", {
    full_name: "Privacy Patient", email: newEmail(), phone_number: "0123456789", date_of_birth: "1998-01-01", password, ...extra,
  });
const walkin = (extra: object) =>
  call("/walkin/register", {
    doctor_id: doctorId, room_id: roomId, appointment_type_id: TYPE_ID, full_name: `${marker} walk-in`, phone_number: "0112345678",
    date_of_birth: "1995-04-10", id_type: "passport", id_number: `${marker}-${(seq += 1)}`, ...extra,
  }, adminCookie);
const stored = (patient_id: string) => prisma.patient.findUniqueOrThrow({ where: { patient_id } });

before(async () => {
  process.env.CLINIC_MOCK_NOW = NOW.toISOString();
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;
  const email = newEmail();
  await prisma.staff.create({
    data: { full_name: marker, email, phone_number: "0123456789", role: StaffRole.admin, password_hash: await hashPassword(password) },
  });
  adminCookie = (await call("/auth/login", { email, password })).cookie;
  doctorId = (await prisma.doctor.create({ data: { full_name: marker } })).doctor_id;
  roomId = (await prisma.room.create({ data: { name: marker } })).room_id;
});

after(async () => {
  delete process.env.CLINIC_MOCK_NOW;
  const where = { OR: [{ email: { startsWith: marker } }, { full_name: { startsWith: marker } }] };
  const ids = (await prisma.patient.findMany({ where, select: { patient_id: true } })).map((row) => row.patient_id);
  await prisma.queueTicket.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.appointment.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.session.deleteMany({ where: { OR: [{ patient_id: { in: ids } }, { staff: { full_name: marker } }] } });
  await prisma.patient.deleteMany({ where: { patient_id: { in: ids } } });
  await prisma.staff.deleteMany({ where: { full_name: marker } });
  await prisma.room.deleteMany({ where: { room_id: roomId } });
  await prisma.doctor.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.$disconnect();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("signup needs consent to the current notice and records it", async () => {
  for (const bad of [{}, { ...consent, privacy_consent: false }, { ...consent, privacy_notice_version: "2000-01-01" }]) {
    assert.equal((await signup(bad)).status, 400);
  }
  const created = await signup({ ...consent, consent_guardian_name: "Not Needed" });
  assert.equal(created.status, 201);
  const patient = await stored(created.body.user.id);
  assert.equal(patient.privacy_notice_version, NOTICE_VERSION);
  assert.deepEqual(patient.privacy_consent_at, NOW);
  assert.equal(patient.consent_guardian_name, null);
  // FR-PRIV-03: never assumed.
  assert.equal(patient.ai_consent_at, null);

  const agreed = await signup({ ...consent, ai_consent: true });
  assert.deepEqual((await stored(agreed.body.user.id)).ai_consent_at, NOW);
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { user_id: agreed.body.user.id, event: "auth.signup" } });
  assert.deepEqual(audit.details, { privacy_notice_version: NOTICE_VERSION, ai_consent: true });
});

test("a patient under 18 needs a guardian, up to their 18th birthday on the clinic calendar", async () => {
  const refused = await signup({ ...consent, date_of_birth: "2012-02-11" });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /parent or guardian/);
  const minor = await signup({ ...consent, date_of_birth: "2012-02-11", consent_guardian_name: "Parent Name" });
  assert.equal(minor.status, 201);
  assert.equal((await stored(minor.body.user.id)).consent_guardian_name, "Parent Name");
  assert.equal((await signup({ ...consent, date_of_birth: "2012-02-10" })).status, 201);

  const born = new Date("2012-02-10T00:00:00.000Z");
  assert.equal(calculateAge(born, new Date("2030-02-09T15:59:00.000Z")), 17);
  assert.equal(calculateAge(born, new Date("2030-02-09T16:00:00.000Z")), 18);
});

test("a walk-in needs consent, and a refusal registers nothing", async () => {
  const id_number = `${marker}-refused`;
  assert.equal((await walkin({ id_number })).status, 400);
  assert.equal((await walkin({ ...consent, id_number, date_of_birth: "2020-01-01" })).status, 400);
  assert.equal(await prisma.patient.count({ where: { last_known_id_number: id_number } }), 0);

  const child = await walkin({ ...consent, id_number, date_of_birth: "2020-01-01", consent_guardian_name: "Parent Name", ai_consent: true });
  assert.equal(child.status, 201);
  const first = await stored(child.body.patient.patient_id);
  assert.equal(first.consent_guardian_name, "Parent Name");
  assert.deepEqual(first.ai_consent_at, NOW);

  // The answer given at the latest visit replaces the earlier one.
  const again = await walkin({ ...consent, id_number, date_of_birth: "2020-01-01", consent_guardian_name: "Other Parent" });
  assert.equal(again.body.patient.patient_id, first.patient_id);
  const second = await stored(first.patient_id);
  assert.equal(second.consent_guardian_name, "Other Parent");
  assert.equal(second.ai_consent_at, null);
});

test("an existing patient is asked until they agree, and only they can answer", async () => {
  const email = newEmail();
  const patient = await prisma.patient.create({
    data: {
      full_name: "Earlier Patient", email, phone_number: "0123456789", date_of_birth: new Date("2015-01-01"),
      password_hash: await hashPassword(password),
    },
  });
  const { cookie } = await call("/auth/login", { email, password });
  const me = async () => (await call("/auth/me", undefined, cookie)).body.user;
  assert.deepEqual(await me(), { id: patient.patient_id, role: "patient", full_name: "Earlier Patient", consent_required: true, guardian_required: true });

  assert.equal((await call("/patients/me/consent", consent)).status, 401);
  assert.equal((await call("/patients/me/consent", consent, adminCookie)).status, 403);
  assert.equal((await call("/patients/me/consent", {}, cookie)).status, 400);
  assert.equal((await call("/patients/me/consent", consent, cookie)).status, 400);
  assert.equal((await me()).consent_required, true);

  assert.equal((await call("/patients/me/consent", { ...consent, consent_guardian_name: "Parent Name" }, cookie)).status, 204);
  assert.equal((await me()).consent_required, false);
  const audit = await prisma.auditLog.findMany({ where: { user_id: patient.patient_id, event: "privacy.consent" } });
  assert.equal(audit.length, 1);
  assert.ok(!JSON.stringify(audit[0].details).includes("Parent Name"));

  // A new notice version asks again.
  await prisma.patient.update({ where: { patient_id: patient.patient_id }, data: { privacy_notice_version: "2000-01-01" } });
  assert.equal((await me()).consent_required, true);
  const admin = (await call("/auth/me", undefined, adminCookie)).body.user;
  assert.equal("consent_required" in admin, false);
});
