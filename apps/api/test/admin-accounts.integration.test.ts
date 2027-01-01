// Runs on its own (see test:unit): the last-admin test deactivates every other admin.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, before, mock, test } from "node:test";
import { createApp } from "../src/app";
import { hashPassword } from "../src/auth/security";
import { prisma } from "../src/db";
import { consent } from "./fixtures";

const marker = `admins-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
let server: Server;
let baseUrl: string;
let firstId: string;
let firstCookie: string;
let patientCookie: string;
let serial = 0;

type Admin = { staff_id: string; email: string; is_active: boolean; added_by: string | null };

function email(label: string): string {
  return `${marker}-${label}@example.com`;
}

async function call(method: string, path: string, cookie?: string, body?: unknown) {
  const response = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    text,
    body: (text ? JSON.parse(text) : {}) as { error?: string; staff?: any },
    cookie: response.headers.get("set-cookie")?.split(";", 1)[0],
  };
}

const login = (address: string) => call("POST", "/auth/login", undefined, { email: address, password });
const setActive = (cookie: string, id: string, is_active: boolean) =>
  call("PATCH", `/auth/staff/${id}`, cookie, { is_active });

function newAdmin(address: string) {
  return { full_name: "Added Admin", email: address, phone_number: "0123456789", password, role: "admin" };
}

async function addAdmin() {
  serial += 1;
  const address = email(`added-${serial}`);
  const created = await call("POST", "/auth/staff/create", firstCookie, newAdmin(address));
  assert.equal(created.status, 201, created.text);
  const session = await login(address);
  return { id: created.body.staff.id as string, email: address, cookie: session.cookie! };
}

const isActive = async (id: string) =>
  (await prisma.staff.findUniqueOrThrow({ where: { staff_id: id } })).is_active;

before(async () => {
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;

  const first = await prisma.staff.create({
    data: {
      full_name: "First Admin",
      email: email("first"),
      phone_number: "0123456789",
      role: "admin",
      password_hash: await hashPassword(password),
    },
  });
  firstId = first.staff_id;
  firstCookie = (await login(first.email)).cookie!;
  const patient = await call("POST", "/auth/signup", undefined, {
    ...consent, full_name: "Admins Patient",
    email: email("patient"),
    phone_number: "0123456789",
    date_of_birth: "1998-01-01",
    password,
  });
  patientCookie = patient.cookie!;
});

after(async () => {
  const mine = { email: { startsWith: marker } };
  const staff = await prisma.staff.findMany({ where: mine });
  await prisma.auditLog.deleteMany({ where: { user_id: { in: staff.map((row) => row.staff_id) } } });
  await prisma.session.deleteMany({ where: { OR: [{ patient: mine }, { staff: mine }] } });
  await prisma.patient.deleteMany({ where: mine });
  await prisma.staff.deleteMany({ where: { ...mine, provisioned_by: { not: null } } });
  await prisma.staff.deleteMany({ where: mine });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

test("the list shows each admin and who added them, never a password hash", async () => {
  const added = await addAdmin();
  const list = await call("GET", "/auth/staff", firstCookie);
  assert.equal(list.status, 200);
  assert.doesNotMatch(list.text, /password|hash/i);
  const rows = list.body.staff as Admin[];
  const row = rows.find((admin) => admin.staff_id === added.id)!;
  assert.deepEqual(Object.keys(row).sort(), [
    "added_by", "created_at", "email", "full_name", "is_active", "phone_number", "staff_id",
  ]);
  assert.equal(row.added_by, "First Admin");
  assert.equal(rows.find((admin) => admin.staff_id === firstId)!.added_by, null);
  assert.equal((await call("GET", "/auth/staff", patientCookie)).status, 403);
});

test("creating refuses a patient's email and a repeated email", async () => {
  const patientEmail = await call("POST", "/auth/staff/create", firstCookie, newAdmin(email("patient").toUpperCase()));
  assert.equal(patientEmail.status, 409, patientEmail.text);
  assert.equal(await prisma.staff.count({ where: { email: email("patient") } }), 0);

  const address = email("raced");
  const results = await Promise.all(
    Array.from({ length: 4 }, () => call("POST", "/auth/staff/create", firstCookie, newAdmin(address))),
  );
  assert.deepEqual(results.map((result) => result.status).sort(), [201, 409, 409, 409]);
});

test("deactivating signs the admin out, and reactivating does not restore the session", async () => {
  const added = await addAdmin();
  assert.equal((await call("GET", "/auth/me", added.cookie)).status, 200);

  const off = await setActive(firstCookie, added.id, false);
  assert.equal(off.status, 200, off.text);
  assert.equal(off.body.staff.is_active, false);
  assert.doesNotMatch(off.text, /password|hash/i);
  assert.equal((await call("GET", "/auth/me", added.cookie)).status, 401);
  assert.equal((await login(added.email)).status, 401);

  assert.equal((await setActive(firstCookie, added.id, true)).status, 200);
  assert.equal((await call("GET", "/auth/me", added.cookie)).status, 401);
  assert.equal((await login(added.email)).status, 200);
});

test("changing an account is refused for yourself, unknown ids and bad input", async () => {
  const own = await setActive(firstCookie, firstId.toUpperCase(), false);
  assert.equal(own.status, 409, own.text);
  assert.equal(own.body.error, "You can't deactivate your own account");
  assert.equal(await isActive(firstId), true);

  assert.equal((await setActive(firstCookie, "00000000-0000-4000-8000-000000000000", false)).status, 404);
  assert.equal((await setActive(firstCookie, "nonsense", false)).status, 400);
  assert.equal((await call("PATCH", `/auth/staff/${firstId}`, firstCookie, {})).status, 400);
});

test("the last active admin cannot be deactivated", async (context) => {
  const added = await addAdmin();
  const others = await prisma.staff.findMany({
    where: { is_active: true, staff_id: { notIn: [firstId, added.id] } },
  });
  const otherIds = others.map((row) => row.staff_id);
  await prisma.staff.updateMany({ where: { staff_id: { in: otherIds } }, data: { is_active: false } });
  context.after(async () => {
    await prisma.staff.updateMany({ where: { staff_id: { in: otherIds } }, data: { is_active: true } });
  });

  // The request passes its session check, then waits on the lock while its own admin is deactivated.
  let request!: ReturnType<typeof setActive>;
  await prisma.$transaction(async (transaction) => {
    await transaction.$queryRaw`SELECT "staff_id" FROM "Staff" WHERE "is_active" FOR UPDATE`;
    request = setActive(added.cookie, firstId, false);
    await new Promise((resolve) => setTimeout(resolve, 500));
    await transaction.staff.update({ where: { staff_id: added.id }, data: { is_active: false } });
  });
  const refused = await request;
  assert.equal(refused.status, 409, refused.text);
  assert.equal(refused.body.error, "At least one admin must stay active");
  assert.equal(await isActive(firstId), true);
});

test("two admins deactivating each other at once leave one active", async () => {
  for (let round = 0; round < 5; round += 1) {
    const one = await addAdmin();
    const two = await addAdmin();
    const results = await Promise.all([setActive(one.cookie, two.id, false), setActive(two.cookie, one.id, false)]);
    const statuses = results.map((result) => result.status);
    assert.equal(statuses.filter((status) => status === 200).length, 1, statuses.join("/"));
    assert.equal([await isActive(one.id), await isActive(two.id)].filter(Boolean).length, 1);
  }
});

test("FR-STAFF-08: changes are audited without the email or password, and an audit failure does not fail them", async () => {
  const added = await addAdmin();
  await setActive(firstCookie, added.id, false);
  await setActive(firstCookie, added.id, true);
  const logs = await prisma.auditLog.findMany({ where: { details: { path: ["staff_id"], equals: added.id } } });
  assert.deepEqual(logs.map((log) => `${log.action} ${log.resource}`).sort(), [
    `PATCH /auth/staff/${added.id}`,
    `PATCH /auth/staff/${added.id}`,
    "POST /auth/staff/create",
  ]);
  assert.ok(logs.every((log) => log.user_id === firstId));
  const stored = JSON.stringify(logs);
  assert.ok(!stored.includes(added.email) && !stored.includes(password));

  // Prisma delegates are proxies, which mock.method cannot patch.
  const originalCreate = prisma.auditLog.create;
  const failingSink = mock.fn(() => Promise.reject(new Error("audit sink down")));
  prisma.auditLog.create = failingSink as unknown as typeof originalCreate;
  const errorLog = mock.method(console, "error", () => undefined);
  try {
    const unaudited = await addAdmin();
    assert.equal((await setActive(firstCookie, unaudited.id, false)).status, 200);
    // Creation, the new admin's login (audited since F-15) and the deactivation.
    assert.equal(failingSink.mock.callCount(), 3);
  } finally {
    prisma.auditLog.create = originalCreate;
    errorLog.mock.restore();
  }
});
