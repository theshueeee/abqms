import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { StaffRole, SuspensionOutcome } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/db";
import { hashPassword } from "../src/auth/security";
import type { EmailAdapter, EmailMessage, PushAdapter, PushMessage, PushResult } from "../src/notifications/adapters";
import { setNotificationAdaptersForTest, settleNotificationsForTest } from "../src/notifications/service";
import { consent } from "./fixtures";

// F-14: booking confirmations, the account warning, push subscriptions and the password-reset email.
// The push and email adapters are stubbed; nothing leaves the machine.
const marker = `notif-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
const MOCK_NOW = "2031-03-03T02:00:00.000Z"; // 10:00 clinic time
const SLOT = "2031-03-10T06:00:00.000Z"; // 14:00 clinic time, a Monday
const ENDPOINT = (name: string) => `https://push.example.test/${marker}/${name}`;
const KEYS = { p256dh: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U", auth: "tBHItJI5svbpez7KI4CCXg" };

type PushCall = { endpoint: string; message: PushMessage };
let pushCalls: PushCall[] = [];
let pushResults: Record<string, PushResult> = {};
let emailCalls: Array<{ to: string; message: EmailMessage }> = [];
let emailFails = false;

const stubPush: PushAdapter = {
  enabled: true,
  async send(target, message) {
    pushCalls.push({ endpoint: target.endpoint, message });
    return pushResults[target.endpoint] ?? "sent";
  },
};
const stubEmail: EmailAdapter = {
  enabled: true,
  async send(to, message) {
    if (emailFails) throw new Error("SMTP refused");
    emailCalls.push({ to, message });
  },
};

let server: Server;
let baseUrl: string;
let patientId: string;
let patientEmail: string;
let patientCookie: string;
let otherCookie: string;
let otherPatientId: string;
let adminId: string;
let adminCookie: string;
let doctorId: string;
let typeId: string;

function cookieFrom(response: Response): string {
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, "expected a session cookie");
  return cookie;
}

async function call(path: string, init: { method?: string; cookie?: string; body?: unknown } = {}) {
  const response = await fetch(`${baseUrl}/api${path}`, {
    method: init.method ?? "GET",
    headers: { "content-type": "application/json", ...(init.cookie ? { cookie: init.cookie } : {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, response };
}

async function signup(name: string) {
  const email = `${marker}-${name}@example.com`;
  const response = await call("/auth/signup", {
    method: "POST",
    body: { ...consent, full_name: `${marker} ${name}`, email, phone_number: "0129998887", date_of_birth: "1990-01-01", password },
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  const id = (await prisma.patient.findUniqueOrThrow({ where: { email } })).patient_id;
  return { id, email, cookie: cookieFrom(response.response) };
}

const subscribe = (cookie: string, name: string) =>
  call("/notifications/subscriptions", { method: "POST", cookie, body: { endpoint: ENDPOINT(name), keys: KEYS, expirationTime: null } });

const book = (cookie: string, scheduled = SLOT, onBehalfOf?: string) =>
  call("/appointments", {
    method: "POST",
    cookie,
    body: { appointment_type_id: typeId, doctor_id: doctorId, scheduled_datetime: scheduled, ...(onBehalfOf ? { patient_id: onBehalfOf } : {}) },
  });

before(async () => {
  process.env.CLINIC_MOCK_NOW = MOCK_NOW;
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  baseUrl = `http://127.0.0.1:${address.port}`;

  const patient = await signup("patient");
  ({ id: patientId, email: patientEmail, cookie: patientCookie } = patient);
  const other = await signup("other");
  ({ id: otherPatientId, cookie: otherCookie } = other);

  const adminEmail = `${marker}-admin@example.com`;
  adminId = (await prisma.staff.create({
    data: { full_name: `${marker} Admin`, email: adminEmail, phone_number: "0123456789", role: StaffRole.admin, password_hash: await hashPassword(password) },
  })).staff_id;
  adminCookie = cookieFrom((await call("/auth/login", { method: "POST", body: { email: adminEmail, password } })).response);

  doctorId = (await prisma.doctor.create({ data: { full_name: `Dr ${marker}` } })).doctor_id;
  typeId = (await prisma.appointmentType.create({
    data: { appointment_type: `Scaling ${marker}`, default_duration_minutes: 30, is_active: true },
  })).appointment_type_id;
});

beforeEach(async () => {
  pushCalls = [];
  pushResults = {};
  emailCalls = [];
  emailFails = false;
  setNotificationAdaptersForTest({ push: stubPush, email: stubEmail });
  await prisma.pushSubscription.deleteMany({ where: { patient_id: { in: [patientId, otherPatientId] } } });
  await prisma.appointment.deleteMany({ where: { patient_id: { in: [patientId, otherPatientId] } } });
});

afterEach(async () => {
  await settleNotificationsForTest();
  setNotificationAdaptersForTest();
});

after(async () => {
  delete process.env.CLINIC_MOCK_NOW;
  const patients = [patientId, otherPatientId];
  await prisma.auditLog.deleteMany({ where: { user_id: { in: [...patients, adminId] } } });
  await prisma.auditLog.deleteMany({ where: { resource: { contains: patientId } } });
  await prisma.appointment.deleteMany({ where: { patient_id: { in: patients } } });
  await prisma.moderationAction.deleteMany({ where: { patient_id: { in: patients } } });
  await prisma.suspensionRecord.deleteMany({ where: { patient_id: { in: patients } } });
  await prisma.passwordResetToken.deleteMany({ where: { patient_id: { in: patients } } });
  await prisma.session.deleteMany({ where: { OR: [{ patient_id: { in: patients } }, { staff_id: adminId }] } });
  await prisma.patient.deleteMany({ where: { patient_id: { in: patients } } });
  await prisma.staff.deleteMany({ where: { staff_id: adminId } });
  await prisma.appointmentType.deleteMany({ where: { appointment_type_id: typeId } });
  await prisma.doctor.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

test("FR-NOTIF-09: a patient saves and removes their own device subscriptions", async () => {
  assert.equal((await subscribe(patientCookie, "phone")).status, 201);
  // Saving the same browser again updates it rather than adding a second row.
  assert.equal((await subscribe(patientCookie, "phone")).status, 201);
  assert.equal((await subscribe(patientCookie, "laptop")).status, 201);
  assert.equal(await prisma.pushSubscription.count({ where: { patient_id: patientId } }), 2);

  // Another patient cannot remove it: the answer is the same, and the row stays.
  const foreign = await call("/notifications/subscriptions", { method: "DELETE", cookie: otherCookie, body: { endpoint: ENDPOINT("phone") } });
  assert.equal(foreign.status, 204);
  assert.equal(await prisma.pushSubscription.count({ where: { patient_id: patientId } }), 2);

  const removed = await call("/notifications/subscriptions", { method: "DELETE", cookie: patientCookie, body: { endpoint: ENDPOINT("phone") } });
  assert.equal(removed.status, 204);
  const left = await prisma.pushSubscription.findMany({ where: { patient_id: patientId } });
  assert.deepEqual(left.map((row) => row.endpoint), [ENDPOINT("laptop")]);
});

test("FR-NOTIF-09: subscriptions are for signed-in patients, with a valid https endpoint", async () => {
  assert.equal((await call("/notifications/subscriptions", { method: "POST", body: { endpoint: ENDPOINT("x"), keys: KEYS } })).status, 401);
  assert.equal((await subscribe(adminCookie, "admin")).status, 403);
  const plainHttp = await call("/notifications/subscriptions", { method: "POST", cookie: patientCookie, body: { endpoint: "http://push.example.test/x", keys: KEYS } });
  assert.equal(plainHttp.status, 400);
  const noKeys = await call("/notifications/subscriptions", { method: "POST", cookie: patientCookie, body: { endpoint: ENDPOINT("x") } });
  assert.equal(noKeys.status, 400);
  assert.equal(await prisma.pushSubscription.count({ where: { patient_id: patientId } }), 0);
});

test("a browser saved by another patient moves to whoever is signed in on it now", async () => {
  await subscribe(otherCookie, "shared");
  await subscribe(patientCookie, "shared");
  const row = await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint: ENDPOINT("shared") } });
  assert.equal(row.patient_id, patientId);
});

test("the VAPID public key route answers without signing in", async () => {
  const response = await call("/notifications/vapid-public-key");
  assert.equal(response.status, 200);
  assert.ok("public_key" in response.body);
});

test("FR-NOTIF-01/08/11: a booking sends one confirmation to every device, with time, doctor and type", async () => {
  await subscribe(patientCookie, "phone");
  await subscribe(patientCookie, "laptop");
  await subscribe(otherCookie, "someone-else");

  const booking = await book(patientCookie);
  assert.equal(booking.status, 201, JSON.stringify(booking.body));
  await settleNotificationsForTest();

  assert.deepEqual(pushCalls.map((sent) => sent.endpoint).sort(), [ENDPOINT("laptop"), ENDPOINT("phone")]);
  const { message } = pushCalls[0];
  assert.equal(message.title, "Booking confirmed");
  assert.match(message.body, new RegExp(`Scaling ${marker}`));
  assert.match(message.body, new RegExp(`Dr ${marker}`));
  assert.match(message.body, /Mon, 10 Mar, 2:00 pm/i);
  assert.equal(message.tag, `confirmation-${booking.body.appointment.appointment_id}`);
});

test("FR-SBOOK-07: a booking staff make for a patient confirms to that patient", async () => {
  await subscribe(patientCookie, "phone");
  const booking = await book(adminCookie, SLOT, patientId);
  assert.equal(booking.status, 201, JSON.stringify(booking.body));
  await settleNotificationsForTest();
  assert.equal(pushCalls.length, 1);
  assert.equal(pushCalls[0].endpoint, ENDPOINT("phone"));
});

test("FR-NOTIF-06: a failing push service never fails the booking", async () => {
  await subscribe(patientCookie, "phone");
  setNotificationAdaptersForTest({
    push: { enabled: true, send: async () => { throw new Error("push service down"); } },
    email: stubEmail,
  });
  const booking = await book(patientCookie);
  assert.equal(booking.status, 201, JSON.stringify(booking.body));
  await settleNotificationsForTest();
  assert.equal(await prisma.appointment.count({ where: { patient_id: patientId } }), 1);
});

test("FR-NOTIF-05: a device the push service refuses is written to the server log, without its endpoint", async () => {
  await subscribe(patientCookie, "phone");
  pushResults[ENDPOINT("phone")] = "failed";
  const logged: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { logged.push(args); };
  try {
    assert.equal((await book(patientCookie)).status, 201);
    await settleNotificationsForTest();
  } finally {
    console.error = original;
  }
  const line = logged.find((args) => String(args[0]).includes("Notification not delivered"));
  assert.ok(line, "expected the failure in the server log");
  assert.match(JSON.stringify(line), new RegExp(patientId));
  assert.doesNotMatch(JSON.stringify(logged), new RegExp(marker));
});

test("a refused booking sends nothing", async () => {
  await subscribe(patientCookie, "phone");
  assert.equal((await book(patientCookie, "2031-03-10T01:00:00.000Z")).status >= 400, true); // 09:00, AM
  await settleNotificationsForTest();
  assert.equal(pushCalls.length, 0);
});

test("FR-NOTIF-10: a subscription the push service reports gone is deleted and not used again", async () => {
  await subscribe(patientCookie, "phone");
  await subscribe(patientCookie, "old-tablet");
  pushResults[ENDPOINT("old-tablet")] = "gone";

  await book(patientCookie);
  await settleNotificationsForTest();
  assert.equal(pushCalls.length, 2);
  assert.equal(await prisma.pushSubscription.count({ where: { endpoint: ENDPOINT("old-tablet") } }), 0);

  pushCalls = [];
  await book(patientCookie, "2031-03-11T06:00:00.000Z");
  await settleNotificationsForTest();
  assert.deepEqual(pushCalls.map((sent) => sent.endpoint), [ENDPOINT("phone")]);
});

test("a patient with no subscription gets nothing, and the booking succeeds", async () => {
  assert.equal((await book(patientCookie)).status, 201);
  await settleNotificationsForTest();
  assert.equal(pushCalls.length, 0);
});

test("FR-MED-12: Issue Warning sends one fixed warning, never the admin's notes", async () => {
  await prisma.patient.update({ where: { patient_id: patientId }, data: { account_status: "suspended" } });
  await prisma.suspensionRecord.create({
    data: { patient_id: patientId, flagging_reason: "BR-02 reschedule limit exceeded", triggered_by: "system", outcome: SuspensionOutcome.suspended, flagged_at: new Date(MOCK_NOW) },
  });
  await prisma.pushSubscription.create({ data: { patient_id: patientId, endpoint: ENDPOINT("phone"), ...KEYS } });

  const notes = `Secret mediation notes ${marker}`;
  const warned = await call(`/accounts/${patientId}/warn`, { method: "PATCH", cookie: adminCookie, body: { admin_notes: notes, expected_status: "suspended" } });
  assert.equal(warned.status, 200, JSON.stringify(warned.body));
  await settleNotificationsForTest();

  assert.equal(pushCalls.length, 1);
  assert.equal(pushCalls[0].message.title, "Your account has a warning");
  assert.doesNotMatch(JSON.stringify(pushCalls[0].message), /Secret mediation notes/);
});

test("FR-NOTIF-14: forgot-password emails a working reset link, and only to a known account", async () => {
  const unknown = await call("/auth/forgot-password", { method: "POST", body: { email: `${marker}-nobody@example.com` } });
  const known = await call("/auth/forgot-password", { method: "POST", body: { email: patientEmail } });
  assert.equal(unknown.status, 202);
  assert.equal(known.status, 202);
  assert.deepEqual(unknown.body, known.body);
  await settleNotificationsForTest();

  assert.equal(emailCalls.length, 1);
  assert.equal(emailCalls[0].to, patientEmail);
  const link = emailCalls[0].message.text.match(/https?:\/\/\S+/)?.[0];
  assert.ok(link, "expected a link in the email");
  const url = new URL(link);
  assert.equal(url.pathname, "/reset-password");
  const token = url.searchParams.get("token");
  assert.ok(token);

  const newPassword = "a brand new passphrase";
  const reset = await call("/auth/reset-password", { method: "POST", body: { token, password: newPassword } });
  assert.equal(reset.status, 204, JSON.stringify(reset.body));
  const login = await call("/auth/login", { method: "POST", body: { email: patientEmail, password: newPassword } });
  assert.equal(login.status, 200);
  // Put the password back for the other tests.
  await prisma.patient.update({ where: { patient_id: patientId }, data: { password_hash: await hashPassword(password) } });
});

test("FR-NOTIF-14: an SMTP failure still answers 202 with the same message", async () => {
  emailFails = true;
  const response = await call("/auth/forgot-password", { method: "POST", body: { email: patientEmail } });
  assert.equal(response.status, 202);
  assert.equal(response.body.message, "If the account exists, reset instructions have been sent");
  await settleNotificationsForTest();
  assert.equal(emailCalls.length, 0);
});
