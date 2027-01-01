import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import { StaffRole } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/db";
import { redactDetails, setAuditWriterForTest } from "../src/audit";
import { createToken, hashPassword, hashToken } from "../src/auth/security";
import { consent } from "./fixtures";

const marker = `audit-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
const APPOINTMENT_TYPE_ID = "10000000-0000-4000-8000-000000000001";
let server: Server;
let baseUrl: string;
let adminId: string;
let adminCookie: string;
let patientId: string;
let patientCookie: string;
let doctorId: string;
// Audit rows seeded for the filter tests all belong to this made-up actor, so the tests can isolate them.
const seededActor = randomUUID();

function email(label: string): string {
  return `${marker}-${label}@example.com`;
}

function cookieFrom(response: Response): string {
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, "expected a session cookie");
  return cookie;
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${baseUrl}${path}`, init);
}

function post(path: string, body: unknown, cookie?: string): Promise<Response> {
  return request(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
}

async function rowsFor(userId: string, event: string) {
  return prisma.auditLog.findMany({ where: { user_id: userId, event } });
}

type AuditPage = {
  entries: { log_id: string; event: string; module: string | null; actor_type: string; actor_name: string | null; ip_address: string | null }[];
  page: number;
  page_size: number;
  total: number;
};

async function readLogs(query: string): Promise<AuditPage> {
  const response = await request(`/api/audit-logs?${query}`, { headers: { cookie: adminCookie } });
  assert.equal(response.status, 200, await response.clone().text());
  return response.json() as Promise<AuditPage>;
}

before(async () => {
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;

  const admin = await prisma.staff.create({
    data: {
      full_name: "Audit Admin",
      email: email("admin"),
      phone_number: "0123456789",
      role: StaffRole.admin,
      password_hash: await hashPassword(password),
    },
  });
  adminId = admin.staff_id;
  adminCookie = cookieFrom(await post("/api/auth/login", { email: admin.email, password }));

  const signup = await post("/api/auth/signup", {
    ...consent, full_name: "Audit Patient",
    email: email("patient"),
    phone_number: "0123456789",
    date_of_birth: "1998-01-01",
    password,
  });
  assert.equal(signup.status, 201);
  patientCookie = cookieFrom(signup);
  patientId = (await prisma.patient.findUniqueOrThrow({ where: { email: email("patient") } })).patient_id;

  doctorId = (await prisma.doctor.create({ data: { full_name: `${marker} doctor` } })).doctor_id;

  // Filter fixtures, far in the past so they never mix with live rows.
  const seed = (event: string, actor_type: "patient" | "staff" | "system", createdAt: string) => ({
    user_id: actor_type === "system" ? null : seededActor,
    actor_type,
    event,
    action: "POST",
    resource: `/${marker}`,
    details: { marker },
    created_at: new Date(createdAt),
  });
  await prisma.auditLog.createMany({
    data: [
      seed("appointment.book", "patient", "2001-05-01T15:59:59.000Z"), // 23:59:59 on 1 May in KL
      seed("appointment.cancel", "patient", "2001-05-01T16:00:00.000Z"), // 00:00 on 2 May in KL
      seed("queue.emergency_override", "staff", "2001-05-02T03:00:00.000Z"),
      seed("doctor.create", "staff", "2001-05-02T04:00:00.000Z"),
      seed("auth.login", "staff", "2001-05-02T05:00:00.000Z"),
      seed("account.system_flag", "system", "2001-05-01T02:00:00.000Z"),
    ],
  });
});

after(async () => {
  setAuditWriterForTest();
  const patients = await prisma.patient.findMany({ where: { email: { startsWith: marker } }, select: { patient_id: true } });
  const staff = await prisma.staff.findMany({ where: { email: { startsWith: marker } }, select: { staff_id: true } });
  const ids = [...patients.map((row) => row.patient_id), ...staff.map((row) => row.staff_id)];
  await prisma.auditLog.deleteMany({ where: { OR: [{ user_id: { in: [...ids, seededActor] } }, { resource: `/${marker}` }] } });
  await prisma.appointment.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.doctor.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.passwordResetToken.deleteMany({ where: { patient_id: { in: ids } } });
  await prisma.session.deleteMany({ where: { OR: [{ patient_id: { in: ids } }, { staff_id: { in: ids } }] } });
  await prisma.patient.deleteMany({ where: { patient_id: { in: ids } } });
  await prisma.staff.deleteMany({ where: { staff_id: { in: ids } } });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

test("signup and login are each audited once as the right actor type, with the client IP", async () => {
  const [signup] = await rowsFor(patientId, "auth.signup");
  assert.equal((await rowsFor(patientId, "auth.signup")).length, 1);
  assert.equal(signup.actor_type, "patient");
  assert.equal(signup.action, "POST");
  assert.ok(signup.ip_address?.includes("127.0.0.1"), `unexpected IP ${signup.ip_address}`);

  const adminLogins = await rowsFor(adminId, "auth.login");
  assert.equal(adminLogins.length, 1);
  assert.equal(adminLogins[0].actor_type, "staff");

  // AC 3: a patient login reads as a login by a patient, not an ambiguous POST.
  await post("/api/auth/login", { email: email("patient"), password });
  const patientLogins = await rowsFor(patientId, "auth.login");
  assert.equal(patientLogins.length, 1);
  assert.equal(patientLogins[0].actor_type, "patient");
});

test("a failed login writes no audit row", async () => {
  const before = await prisma.auditLog.count({ where: { user_id: patientId, event: "auth.login" } });
  const failed = await post("/api/auth/login", { email: email("patient"), password: "wrong password entirely" });
  assert.equal(failed.status, 401);
  assert.equal(await prisma.auditLog.count({ where: { user_id: patientId, event: "auth.login" } }), before);
});

test("password reset request and completion are audited without any secret in details", async () => {
  const unknown = await post("/api/auth/forgot-password", { email: email("nobody") });
  const known = await post("/api/auth/forgot-password", { email: email("patient") });
  // The response never reveals whether the account exists.
  assert.equal(unknown.status, known.status);
  assert.deepEqual(await unknown.json(), await known.json());
  assert.equal((await rowsFor(patientId, "auth.password_reset_requested")).length, 1);

  const rawToken = createToken();
  await prisma.passwordResetToken.create({
    data: { token_hash: hashToken(rawToken), patient_id: patientId, expires_at: new Date(Date.now() + 60_000) },
  });
  const newPassword = "another correct horse staple";
  const reset = await post("/api/auth/reset-password", { token: rawToken, password: newPassword });
  assert.equal(reset.status, 204);
  const [row] = await rowsFor(patientId, "auth.password_reset");
  assert.equal(row.actor_type, "patient");

  // AC 5: no password or token value appears in any of this patient's audit payloads.
  const all = await prisma.auditLog.findMany({ where: { user_id: patientId } });
  const serialized = JSON.stringify(all.map((entry) => entry.details));
  for (const secret of [password, newPassword, rawToken, hashToken(rawToken)]) {
    assert.ok(!serialized.includes(secret), "audit details must not contain secret material");
  }
  patientCookie = cookieFrom(await post("/api/auth/login", { email: email("patient"), password: newPassword }));
});

test("the redactor drops credential-like keys and keeps the rest", () => {
  assert.deepEqual(
    redactDetails({ patient_id: "p", password: "x", reset_token: "y", password_hash: "z", client_secret: "s", outcome: "ok" }),
    { patient_id: "p", outcome: "ok" },
  );
});

test("logout is audited for the signed-in actor", async () => {
  const session = cookieFrom(await post("/api/auth/login", { email: email("admin"), password }));
  const response = await post("/api/auth/logout", {}, session);
  assert.equal(response.status, 204);
  assert.equal((await rowsFor(adminId, "auth.logout")).length, 1);
});

test("an audit sink failure does not affect a booking (BR-06)", async () => {
  setAuditWriterForTest(async () => {
    throw new Error("audit sink down");
  });
  const originalError = console.error;
  console.error = () => {};
  try {
    const booking = await post(
      "/api/appointments",
      { appointment_type_id: APPOINTMENT_TYPE_ID, doctor_id: doctorId, scheduled_datetime: "2031-03-04T05:00:00.000Z" },
      patientCookie,
    );
    const body = (await booking.json()) as Record<string, unknown>;
    assert.equal(booking.status, 201, JSON.stringify(body));
    assert.ok(body.appointment);
    assert.equal(body.error, undefined);
  } finally {
    console.error = originalError;
    setAuditWriterForTest();
  }
});

test("the audit trail is admin only (AC 4)", async () => {
  assert.equal((await request("/api/audit-logs")).status, 401);
  assert.equal((await request("/api/audit-logs", { headers: { cookie: patientCookie } })).status, 403);
  // There is no route that writes, changes or deletes entries (FR-AUDIT-08).
  for (const method of ["POST", "PATCH", "DELETE"]) {
    const response = await request("/api/audit-logs", { method, headers: { cookie: adminCookie } });
    assert.equal(response.status, 404, `${method} must not exist`);
  }
});

test("filters return the expected subsets", async () => {
  const mine = `actor_id=${seededActor}`;
  assert.equal((await readLogs(mine)).total, 5);

  // A date is one KL calendar day: 15:59:59Z is still 1 May, 16:00Z is already 2 May.
  const first = await readLogs(`${mine}&date=2001-05-01`);
  assert.deepEqual(first.entries.map((entry) => entry.event), ["appointment.book"]);
  const second = await readLogs(`${mine}&date=2001-05-02`);
  assert.deepEqual(second.entries.map((entry) => entry.event), [
    "auth.login",
    "doctor.create",
    "queue.emergency_override",
    "appointment.cancel",
  ]);

  assert.deepEqual(
    (await readLogs(`${mine}&actor_type=patient`)).entries.map((entry) => entry.event),
    ["appointment.cancel", "appointment.book"],
  );
  const clinic = await readLogs(`${mine}&module=clinic_settings`);
  assert.deepEqual(clinic.entries.map((entry) => [entry.event, entry.module]), [["doctor.create", "clinic_settings"]]);
  assert.equal((await readLogs(`${mine}&event=queue.emergency_override`)).total, 1);

  const system = await readLogs(`actor_type=system&date=2001-05-01`);
  assert.ok(system.entries.some((entry) => entry.event === "account.system_flag"));
  assert.ok(system.entries.every((entry) => entry.actor_type === "system" && entry.actor_name === "System"));

  assert.equal((await request(`/api/audit-logs?module=nope`, { headers: { cookie: adminCookie } })).status, 400);
  for (const bad of ["2001-13-01", "2001-02-30"]) {
    assert.equal((await request(`/api/audit-logs?date=${bad}`, { headers: { cookie: adminCookie } })).status, 400, bad);
  }
  assert.equal(
    (await request(`/api/audit-logs?date=2001-05-01&from=2001-05-01T00:00:00Z`, { headers: { cookie: adminCookie } })).status,
    400,
  );
});

test("pages do not overlap and the total matches", async () => {
  const mine = `actor_id=${seededActor}&page_size=3`;
  const one = await readLogs(`${mine}&page=1`);
  const two = await readLogs(`${mine}&page=2`);
  assert.equal(one.total, 5);
  assert.equal(one.entries.length, 3);
  assert.equal(two.entries.length, 2);
  const ids = [...one.entries, ...two.entries].map((entry) => entry.log_id);
  assert.equal(new Set(ids).size, 5);
});

test("entries name their actor", async () => {
  const page = await readLogs(`actor_id=${adminId}&event=auth.login`);
  assert.equal(page.entries[0].actor_name, "Audit Admin");
  assert.equal(page.entries[0].module, "authentication");
  assert.ok(page.entries[0].ip_address);
});
