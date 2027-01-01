import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { QueueStatus, StaffRole } from "@prisma/client";
import { createApp } from "../src/app";
import { hashPassword } from "../src/auth/security";
import { prisma } from "../src/db";
import { planOverride, renumber } from "../src/queue/override";
import { consent } from "./fixtures";

const marker = `queue-override-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
const clinicNow = "2030-03-12T02:00:00.000Z"; // 10:00 clinic time
const queueDate = new Date(Date.UTC(2030, 2, 12)); // 12 Mar, the clinic day
let server: Server;
let baseUrl: string;
let adminId: string;
let adminCookie: string;
let patientId: string;
let patientCookie: string;
let doctorId: string;
let roomId: string;
let longTypeId: string; // 20 minutes
let shortTypeId: string; // 8 minutes

type Preview = {
  ticket: { ticket_id: string; queue_number: string; current_place: number; new_place: number; duration_minutes: number };
  displaced: {
    ticket_id: string;
    queue_number: string;
    current_place: number;
    new_place: number;
    pushed_to_slot: string;
    delay_minutes: number;
  }[];
  waiting_ticket_ids: string[];
};

function cookieFrom(response: Response): string {
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, "expected a session cookie");
  return cookie;
}

function request(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${baseUrl}${path}`, init);
}

function preview(ticketId: string, cookie = adminCookie): Promise<Response> {
  return request(`/api/queue/emergency-override/preview?ticket_id=${ticketId}`, { headers: { cookie } });
}

async function previewBody(ticketId: string): Promise<Preview> {
  const response = await preview(ticketId);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  return response.json() as Promise<Preview>;
}

function override(body: Record<string, unknown>, cookie = adminCookie): Promise<Response> {
  return request("/api/queue/emergency-override", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function overrideFromPreview(ticketId: string, reason = "Medical Emergency"): Promise<Response> {
  const { waiting_ticket_ids } = await previewBody(ticketId);
  return override({ ticket_id: ticketId, reason, expected_waiting_ticket_ids: waiting_ticket_ids });
}

let ticketCounter = 0;
async function addTicket(
  status: QueueStatus = "waiting",
  options: { typeId?: string; date?: Date; emergency?: boolean } = {},
): Promise<string> {
  ticketCounter += 1;
  const appointment = await prisma.appointment.create({
    data: {
      patient_id: patientId,
      appointment_type_id: options.typeId ?? longTypeId,
      doctor_id: doctorId,
      scheduled_datetime: new Date(clinicNow),
      booking_channel: "walk_in",
      status: status === "completed" ? "completed" : "checked_in",
    },
  });
  const ticket = await prisma.queueTicket.create({
    data: {
      appointment_id: appointment.appointment_id,
      patient_id: patientId,
      doctor_id: doctorId,
      room_id: roomId,
      queue_date: options.date ?? queueDate,
      queue_number: `B-${String(ticketCounter).padStart(3, "0")}`,
      queue_status: status,
      original_position: ticketCounter,
      current_position: ticketCounter,
      checkin_method: "manual",
      is_emergency_override: options.emergency ?? false,
      override_reason: options.emergency ? "Earlier emergency" : null,
      created_at: new Date(Date.parse(clinicNow) - 60_000 * (100 - ticketCounter)),
    },
  });
  return ticket.ticket_id;
}

async function waitingOrder(): Promise<{ id: string; position: number }[]> {
  const rows = await prisma.queueTicket.findMany({
    where: { doctor_id: doctorId, queue_date: queueDate, queue_status: { in: ["waiting", "called"] } },
    orderBy: [{ current_position: "asc" }, { created_at: "asc" }, { ticket_id: "asc" }],
    select: { ticket_id: true, current_position: true },
  });
  return rows.map((row) => ({ id: row.ticket_id, position: row.current_position }));
}

async function snapshot() {
  return prisma.queueTicket.findMany({
    where: { doctor_id: doctorId },
    orderBy: { ticket_id: "asc" },
    select: {
      ticket_id: true,
      current_position: true,
      queue_status: true,
      is_emergency_override: true,
      override_reason: true,
      updated_at: true,
    },
  });
}

before(async () => {
  process.env.CLINIC_MOCK_NOW = clinicNow;
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;

  const admin = await prisma.staff.create({
    data: {
      full_name: `${marker} Admin`,
      email: `${marker}-admin@example.com`,
      phone_number: "0123456789",
      role: StaffRole.admin,
      password_hash: await hashPassword(password),
    },
  });
  adminId = admin.staff_id;
  adminCookie = cookieFrom(await request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: admin.email, password }),
  }));

  const email = `${marker}-patient@example.com`;
  const signup = await request("/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...consent, full_name: `${marker} Patient`,
      email,
      phone_number: "0129998887",
      date_of_birth: "1990-01-01",
      password,
    }),
  });
  assert.equal(signup.status, 201);
  patientCookie = cookieFrom(signup);
  patientId = (await prisma.patient.findUniqueOrThrow({ where: { email } })).patient_id;

  doctorId = (await prisma.doctor.create({ data: { full_name: `${marker} Doctor` } })).doctor_id;
  roomId = (await prisma.room.create({ data: { name: `${marker} Room` } })).room_id;
  longTypeId = (await prisma.appointmentType.create({
    data: { appointment_type: `${marker} Scaling`, default_duration_minutes: 20, is_active: true },
  })).appointment_type_id;
  shortTypeId = (await prisma.appointmentType.create({
    data: { appointment_type: `${marker} Check`, default_duration_minutes: 8, is_active: true },
  })).appointment_type_id;
});

beforeEach(async () => {
  ticketCounter = 0;
  await prisma.queueTicket.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.appointment.deleteMany({ where: { doctor_id: doctorId } });
});

after(async () => {
  delete process.env.CLINIC_MOCK_NOW;
  await prisma.queueTicket.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.appointment.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.auditLog.deleteMany({ where: { user_id: adminId } });
  await prisma.session.deleteMany({ where: { OR: [{ staff_id: adminId }, { patient_id: patientId }] } });
  await prisma.patient.deleteMany({ where: { patient_id: patientId } });
  await prisma.staff.deleteMany({ where: { staff_id: adminId } });
  await prisma.doctor.deleteMany({ where: { doctor_id: doctorId } });
  await prisma.room.deleteMany({ where: { room_id: roomId } });
  await prisma.appointmentType.deleteMany({
    where: { appointment_type_id: { in: [longTypeId, shortTypeId] } },
  });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

// --- Unit: ordering arithmetic -------------------------------------------------------------------

test("planOverride puts the target first and delays each ticket it passes by its duration", () => {
  const plan = planOverride(
    [
      { ticket_id: "a", is_emergency_override: false, duration_minutes: 20 },
      { ticket_id: "b", is_emergency_override: false, duration_minutes: 20 },
      { ticket_id: "c", is_emergency_override: false, duration_minutes: 8 },
      { ticket_id: "d", is_emergency_override: false, duration_minutes: 20 },
    ],
    "c",
  );
  assert.deepEqual(plan.order, ["c", "a", "b", "d"]);
  assert.deepEqual(plan.target, { ticket_id: "c", current_place: 3, new_place: 1 });
  assert.deepEqual(plan.displaced, [
    { ticket_id: "a", current_place: 1, new_place: 2, delay_minutes: 8 },
    { ticket_id: "b", current_place: 2, new_place: 3, delay_minutes: 8 },
  ]);
});

test("planOverride places the target behind emergencies already waiting", () => {
  const plan = planOverride(
    [
      { ticket_id: "e", is_emergency_override: true, duration_minutes: 20 },
      { ticket_id: "a", is_emergency_override: false, duration_minutes: 20 },
      { ticket_id: "t", is_emergency_override: false, duration_minutes: 15 },
    ],
    "t",
  );
  assert.deepEqual(plan.order, ["e", "t", "a"]);
  assert.equal(plan.target.new_place, 2);
  assert.deepEqual(plan.displaced.map((entry) => entry.ticket_id), ["a"]);
});

test("planOverride displaces nobody when the target is already first", () => {
  const plan = planOverride([{ ticket_id: "a", is_emergency_override: false, duration_minutes: 20 }], "a");
  assert.deepEqual(plan.displaced, []);
  assert.equal(plan.target.new_place, 1);
});

test("renumber continues behind the ticket in consultation, or starts at 1", () => {
  assert.deepEqual([...renumber(["x", "y"], 4).values()], [5, 6]);
  assert.deepEqual([...renumber(["x", "y"], null).values()], [1, 2]);
});

// --- Integration --------------------------------------------------------------------------------

test("override moves the ticket to the front, keeps original_position and renumbers consecutively", async () => {
  await addTicket("completed");
  const serving = await addTicket("in_progress");
  const first = await addTicket("waiting");
  const second = await addTicket("waiting");
  const target = await addTicket("waiting", { typeId: shortTypeId });

  const response = await overrideFromPreview(target, "Severe swelling, airway risk");
  assert.equal(response.status, 200);
  const body = await response.json() as { new_place: number; doctor: { waiting: { ticket_id: string }[] } };
  assert.equal(body.new_place, 1);
  assert.deepEqual(body.doctor.waiting.map((t) => t.ticket_id), [target, first, second]);

  assert.deepEqual(await waitingOrder(), [
    { id: target, position: 3 },
    { id: first, position: 4 },
    { id: second, position: 5 },
  ]);
  const stored = await prisma.queueTicket.findUniqueOrThrow({ where: { ticket_id: target } });
  assert.equal(stored.original_position, 5);
  assert.equal(stored.is_emergency_override, true);
  assert.equal(stored.override_reason, "Severe swelling, airway risk");
  assert.equal(stored.override_by_staff_id, adminId);
  const inConsultation = await prisma.queueTicket.findUniqueOrThrow({ where: { ticket_id: serving } });
  assert.equal(inConsultation.queue_status, "in_progress");
  assert.equal(inConsultation.current_position, 2);
});

test("a second override goes directly behind the earlier emergency", async () => {
  const earlier = await addTicket("waiting", { emergency: true });
  const ordinary = await addTicket("waiting");
  const target = await addTicket("waiting");
  assert.equal((await overrideFromPreview(target)).status, 200);
  assert.deepEqual((await waitingOrder()).map((row) => row.id), [earlier, target, ordinary]);
});

test("preview lists displaced tickets with slot and delay and changes nothing", async () => {
  await addTicket("in_progress");
  const a = await addTicket("waiting");
  const b = await addTicket("waiting");
  const target = await addTicket("waiting", { typeId: shortTypeId });
  const before = await snapshot();

  const body = await previewBody(target);
  assert.equal(body.ticket.current_place, 3);
  assert.equal(body.ticket.new_place, 1);
  assert.equal(body.ticket.duration_minutes, 8);
  assert.deepEqual(body.displaced.map((d) => [d.ticket_id, d.current_place, d.new_place, d.pushed_to_slot, d.delay_minutes]), [
    [a, 1, 2, "B-003", 8],
    [b, 2, 3, "B-004", 8],
  ]);
  assert.deepEqual(body.waiting_ticket_ids, [a, b, target]);
  assert.deepEqual(await snapshot(), before);
});

test("a confirm based on an outdated preview is refused with a fresh preview", async () => {
  const a = await addTicket("waiting");
  const target = await addTicket("waiting");
  const { waiting_ticket_ids } = await previewBody(target);
  const late = await addTicket("waiting"); // a walk-in arrives between preview and confirm
  const before = await snapshot();

  const response = await override({ ticket_id: target, reason: "Medical Emergency", expected_waiting_ticket_ids: waiting_ticket_ids });
  assert.equal(response.status, 409);
  const body = await response.json() as { code: string; preview: Preview };
  assert.equal(body.code, "stale");
  assert.deepEqual(body.preview.waiting_ticket_ids, [a, target, late]);
  assert.deepEqual(await snapshot(), before);
});

test("tickets that are not waiting, already emergencies or not today's are refused", async () => {
  const serving = await addTicket("in_progress");
  const done = await addTicket("completed");
  const emergency = await addTicket("waiting", { emergency: true });
  const yesterday = await addTicket("waiting", { date: new Date(queueDate.getTime() - 86_400_000) });
  const before = await snapshot();
  const attempt = (ticketId: string) =>
    override({ ticket_id: ticketId, reason: "Medical Emergency", expected_waiting_ticket_ids: [emergency] });

  for (const id of [serving, done]) {
    const response = await attempt(id);
    assert.equal(response.status, 409);
    assert.equal((await response.json() as { code: string }).code, "not_waiting");
    assert.equal((await preview(id)).status, 409);
  }
  const already = await attempt(emergency);
  assert.equal(already.status, 409);
  assert.equal((await already.json() as { code: string }).code, "already_emergency");
  assert.equal((await attempt(yesterday)).status, 404);
  assert.equal((await preview(yesterday)).status, 404);
  assert.equal((await attempt("00000000-0000-4000-8000-000000000000")).status, 404);
  assert.deepEqual(await snapshot(), before);
});

test("a missing or blank reason is refused and nothing changes", async () => {
  await addTicket("waiting");
  const target = await addTicket("waiting");
  const { waiting_ticket_ids } = await previewBody(target);
  const before = await snapshot();
  for (const reason of [undefined, "", "   ", "x".repeat(501)]) {
    const response = await override({ ticket_id: target, reason, expected_waiting_ticket_ids: waiting_ticket_ids });
    assert.equal(response.status, 400);
  }
  assert.equal((await preview("not-a-uuid")).status, 400);
  assert.deepEqual(await snapshot(), before);
});

test("patients cannot preview or override", async () => {
  const target = await addTicket("waiting");
  assert.equal((await preview(target, patientCookie)).status, 403);
  const response = await override(
    { ticket_id: target, reason: "Medical Emergency", expected_waiting_ticket_ids: [target] },
    patientCookie,
  );
  assert.equal(response.status, 403);
  assert.equal((await prisma.queueTicket.findUniqueOrThrow({ where: { ticket_id: target } })).is_emergency_override, false);
});

test("an override is audited with actor, reason and positions", async () => {
  await addTicket("waiting");
  const target = await addTicket("waiting");
  const startedAt = new Date();
  assert.equal((await overrideFromPreview(target, "Doctor Referral")).status, 200);
  const audit = await prisma.auditLog.findFirst({
    where: { user_id: adminId, resource: "/queue/emergency-override" },
    orderBy: { created_at: "desc" },
  });
  assert.ok(audit);
  assert.equal(audit.action, "POST");
  assert.ok(audit.created_at >= new Date(startedAt.getTime() - 1000));
  assert.deepEqual(audit.details, {
    ticket_id: target,
    patient_id: patientId,
    doctor_id: doctorId,
    reason: "Doctor Referral",
    original_position: 2,
    previous_position: 2,
    new_position: 1,
    displaced_count: 1,
  });
});

// --- Concurrency --------------------------------------------------------------------------------

test("an override racing a call-next leaves one advance and consecutive positions", async () => {
  const a = await addTicket("waiting");
  const b = await addTicket("waiting");
  const target = await addTicket("waiting");
  const { waiting_ticket_ids } = await previewBody(target);

  const [overrideResponse, callResponse] = await Promise.all([
    override({ ticket_id: target, reason: "Medical Emergency", expected_waiting_ticket_ids: waiting_ticket_ids }),
    request("/api/queue/call-next", {
      method: "POST",
      headers: { cookie: adminCookie, "content-type": "application/json" },
      body: JSON.stringify({ doctor_id: doctorId, expected_current_ticket_id: null }),
    }),
  ]);
  assert.equal(callResponse.status, 200);
  const inProgress = await prisma.queueTicket.findMany({
    where: { doctor_id: doctorId, queue_status: "in_progress" },
    select: { ticket_id: true, current_position: true },
  });
  assert.equal(inProgress.length, 1);

  const waiting = await waitingOrder();
  assert.equal(waiting.length, 2);
  if (overrideResponse.status === 200) {
    // The override ran first, so call-next took the emergency.
    assert.equal(inProgress[0].ticket_id, target);
    assert.deepEqual(waiting.map((row) => row.id), [a, b]);
  } else {
    // Call-next ran first and took `a`, so the preview was stale.
    assert.equal(overrideResponse.status, 409);
    assert.equal(inProgress[0].ticket_id, a);
    assert.deepEqual(waiting.map((row) => row.id), [b, target]);
  }
  const positions = waiting.map((row) => row.position);
  assert.ok(positions.every((position) => position > inProgress[0].current_position));
  assert.equal(new Set(positions).size, positions.length);
});
