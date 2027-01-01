import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { Prisma, StaffRole } from "@prisma/client";
import { createApp } from "../src/app";
import { createToken, hashPassword, hashToken } from "../src/auth/security";
import { prisma } from "../src/db";
import { cleanUp, startCleanup } from "../src/retention/cleanup";
import { retentionCutoff } from "../src/retention/inactive";

// F-24: the inactive list, the cleanup job and the access log. Runs on its own (package.json), because the
// cleanup works on the whole database.

const marker = `retention-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
const NOW = new Date("2030-02-11T03:00:00.000Z");
const CUTOFF = new Date("2028-02-11T03:00:00.000Z");
const before24 = new Date(CUTOFF.getTime() - 1);
const DAY = 24 * 60 * 60_000;

let server: Server;
let baseUrl: string;
let password_hash: string;
let adminId: string;
let adminCookie: string;
let patientCookie: string;
let doctorId: string;
let typeId: string;
let seq = 0;

const get = async (path: string, cookie = adminCookie) => {
  const response = await fetch(`${baseUrl}/api${path}`, { headers: { cookie } });
  return { status: response.status, body: (await response.json()) as Record<string, any> };
};
const login = async (email: string) => {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }),
  });
  assert.equal(response.status, 200);
  return response.headers.get("set-cookie")!.split(";", 1)[0];
};

async function createPatient(label: string, created_at: Date, extra: Partial<Prisma.PatientUncheckedCreateInput> = {}) {
  const patient = await prisma.patient.create({
    data: {
      full_name: `${marker} ${label}`, email: `${marker}-${(seq += 1)}@example.com`, phone_number: "0123456789",
      date_of_birth: new Date("1990-05-05"), password_hash, created_at, ...extra,
    },
  });
  return patient;
}
const visit = (patient_id: string, scheduled_datetime: Date) =>
  prisma.appointment.create({
    data: { patient_id, doctor_id: doctorId, appointment_type_id: typeId, scheduled_datetime, booking_channel: "online", status: "completed" },
  });
const signedIn = (user_id: string, created_at: Date, event = "auth.login") =>
  prisma.auditLog.create({ data: { user_id, actor_type: "patient", event, action: "POST", resource: `/${marker}`, created_at } });

before(async () => {
  process.env.CLINIC_MOCK_NOW = NOW.toISOString();
  password_hash = await hashPassword(password);
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;
  const admin = await prisma.staff.create({
    data: { full_name: marker, email: `${marker}-admin@example.com`, phone_number: "0123456789", role: StaffRole.admin, password_hash },
  });
  adminId = admin.staff_id;
  adminCookie = await login(admin.email);
  patientCookie = await login((await createPatient("current", NOW)).email);
  doctorId = (await prisma.doctor.create({ data: { full_name: marker } })).doctor_id;
  typeId = (await prisma.appointmentType.findFirstOrThrow()).appointment_type_id;
});

after(async () => {
  delete process.env.CLINIC_MOCK_NOW;
  const ids = (await prisma.patient.findMany({ where: { email: { startsWith: marker } }, select: { patient_id: true } })).map((row) => row.patient_id);
  await prisma.auditLog.deleteMany({ where: { OR: [{ user_id: { in: [...ids, adminId] } }, { resource: `/${marker}` }] } });
  await prisma.appointment.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.session.deleteMany({ where: { OR: [{ patient_id: { in: ids } }, { staff_id: adminId }] } });
  await prisma.passwordResetToken.deleteMany({ where: { patient_id: { in: ids } } });
  await prisma.patient.deleteMany({ where: { patient_id: { in: ids } } });
  await prisma.staff.deleteMany({ where: { staff_id: adminId } });
  await prisma.doctor.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.$disconnect();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("the cutoff is 24 calendar months", () => {
  assert.equal(retentionCutoff(NOW).toISOString(), CUTOFF.toISOString());
});

test("only patients with nothing in 24 months are listed (FR-RET-01)", async () => {
  const old = new Date("2025-01-01T00:00:00.000Z");
  const never = await createPatient("never came", old);
  const lapsed = await createPatient("lapsed", old);
  await visit(lapsed.patient_id, before24);
  await signedIn(lapsed.patient_id, before24);
  // Other events, such as an admin's action recorded against them, are not a sign-in.
  await signedIn(lapsed.patient_id, NOW, "auth.logout");

  const edge = await createPatient("registered at the cutoff", CUTOFF);
  const visited = await createPatient("visited", old);
  await visit(visited.patient_id, before24);
  await visit(visited.patient_id, CUTOFF);
  const signed = await createPatient("signed in", old);
  await signedIn(signed.patient_id, CUTOFF);
  const erased = await createPatient("erased", old, { erased_at: NOW });

  const { status, body } = await get("/patients/inactive");
  assert.equal(status, 200);
  const listed = body.patients.filter((row: { full_name: string }) => row.full_name.startsWith(marker));
  assert.deepEqual(listed.map((row: { patient_id: string }) => row.patient_id), [never.patient_id, lapsed.patient_id]);
  assert.deepEqual(listed.map((row: { last_visit: string | null }) => row.last_visit), [null, before24.toISOString()]);
  for (const patient of [edge, visited, signed, erased]) assert.ok(!listed.some((row: { patient_id: string }) => row.patient_id === patient.patient_id));
  assert.ok(body.total >= 2);
  assert.deepEqual(Object.keys(listed[0]).sort(), ["created_at", "email", "full_name", "last_visit", "patient_id", "phone_number"]);

  assert.equal((await get("/patients/inactive", patientCookie)).status, 403);
  assert.equal((await get("/patients/inactive", "")).status, 401);
});

test("the cleanup removes only what is finished with (FR-RET-02)", async () => {
  const now = new Date();
  const later = new Date(now.getTime() + DAY);
  const { patient_id } = await createPatient("cleanup", now);
  const session = (extra: object) =>
    prisma.session.create({ data: { token_hash: hashToken(createToken()), actor_type: "patient", patient_id, expires_at: later, ...extra } });
  const token = (extra: object) =>
    prisma.passwordResetToken.create({ data: { token_hash: hashToken(createToken()), patient_id, expires_at: later, ...extra } });
  const liveSession = await session({});
  await session({ expires_at: now });
  await session({ revoked_at: now });
  const liveToken = await token({});
  await token({ expires_at: now });
  await token({ consumed_at: now });
  const attempt = (name: string, updated_at: Date) => prisma.loginAttempt.create({ data: { attempt_key: `${marker}:${name}`, failures: 1, updated_at } });
  await attempt("old", new Date(now.getTime() - DAY - 1));
  await attempt("recent", new Date(now.getTime() - DAY));
  const entry = (created_at: Date) => prisma.auditLog.create({
    data: { user_id: patient_id, actor_type: "patient", event: "auth.login", action: "POST", resource: `/${marker}`, ip_address: "203.0.113.7", details: { a: 1 }, created_at },
  });
  const cutoff = retentionCutoff(now);
  const oldEntry = await entry(new Date(cutoff.getTime() - 1));
  const recentEntry = await entry(cutoff);

  await cleanUp(now);
  assert.deepEqual((await prisma.session.findMany({ where: { patient_id } })).map((row) => row.session_id), [liveSession.session_id]);
  assert.deepEqual((await prisma.passwordResetToken.findMany({ where: { patient_id } })).map((row) => row.token_id), [liveToken.token_id]);
  assert.deepEqual((await prisma.loginAttempt.findMany({ where: { attempt_key: { startsWith: marker } } })).map((row) => row.attempt_key), [`${marker}:recent`]);
  const entries = await prisma.auditLog.findMany({ where: { log_id: { in: [oldEntry.log_id, recentEntry.log_id] } }, orderBy: { created_at: "asc" } });
  assert.deepEqual(entries.map((row) => row.ip_address), [null, "203.0.113.7"]);
  assert.deepEqual(entries[0].details, { a: 1 });
  await prisma.loginAttempt.deleteMany({ where: { attempt_key: { startsWith: marker } } });
});

test("the job runs at once, repeats, survives a failure and never overlaps", async () => {
  let runs = 0;
  let active = 0;
  let overlapped = false;
  const stop = startCleanup(10, async () => {
    runs += 1;
    active += 1;
    overlapped ||= active > 1;
    await wait(25);
    active -= 1;
    if (runs === 1) throw new Error("expected failure");
    return { sessions: 0, reset_tokens: 0, login_attempts: 0, audit_addresses: 0 };
  });
  assert.equal(runs, 1);
  for (let tries = 0; runs < 3 && tries < 200; tries += 1) await wait(10);
  stop();
  assert.ok(runs >= 3);
  assert.equal(overlapped, false);
});

test("searching and opening a patient are logged, without the search text (FR-RET-03)", async () => {
  const patient = await createPatient("findme", NOW);
  const rows = (event: string) => prisma.auditLog.findMany({ where: { user_id: adminId, event, resource: { not: "/patients/inactive" } } });
  assert.equal((await get(`/patients/search?q=${encodeURIComponent(`${marker} findme`)}`)).status, 200);
  const [search, ...more] = await rows("patient.search");
  assert.equal(more.length, 0);
  assert.deepEqual(search.details, { results: 1, patient_ids: patient.patient_id });
  assert.doesNotMatch(JSON.stringify(search), /findme/);

  assert.equal((await get("/patients/search?q=x")).status, 400);
  assert.equal((await rows("patient.search")).length, 1);

  assert.equal((await get(`/accounts/${patient.patient_id}/timeline`)).status, 200);
  const views = await rows("patient.view");
  assert.equal(views.length, 1);
  assert.deepEqual(views[0].details, { patient_id: patient.patient_id });
  assert.equal((await get("/accounts/10000000-0000-4000-8000-00000000dead/timeline")).status, 404);
  assert.equal((await rows("patient.view")).length, 1);

  const logs = await get(`/audit-logs?module=patient_data&actor_id=${adminId}`);
  assert.deepEqual([...new Set(logs.body.entries.map((entry: { event: string }) => entry.event))].sort(), ["patient.search", "patient.view"]);
});
