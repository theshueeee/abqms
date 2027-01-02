import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import { Prisma, StaffRole } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/db";
import { consent, createDoctorWithId } from "./fixtures";
import { hashPassword } from "../src/auth/security";

const marker = `walkin-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
let server: Server | undefined;
let baseUrl: string;
let staffCookie: string;
let patientCookie: string;
let recognizeIdText: (image: Buffer) => Promise<string[]>;
const extraDoctorIds: string[] = [];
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
    ...consent,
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

/** A random MyKad number, so tests never match each other's patients. */
function uniqueIc(): { digits: string; dashed: string } {
  const digits = Array.from({ length: 12 }, () => Math.floor(Math.random() * 10)).join("");
  return { digits, dashed: `${digits.slice(0, 6)}-${digits.slice(6, 8)}-${digits.slice(8)}` };
}

/** A portal account whose ID is not on record yet. */
async function createAccount(name: string, overrides: Partial<Prisma.PatientUncheckedCreateInput> = {}) {
  return prisma.patient.create({
    data: {
      full_name: `Account ${name}`,
      email: `${marker}-${name}@example.com`,
      phone_number: "0123456789",
      date_of_birth: new Date("1995-04-10T00:00:00.000Z"),
      password_hash: await hashPassword(password),
      ...overrides,
    },
  });
}

/** A doctor with an empty queue, so queue numbers don't depend on test order. */
async function createQueueDoctor(): Promise<string> {
  const doctor = await prisma.doctor.create({ data: { full_name: `${marker} ${extraDoctorIds.length}` } });
  extraDoctorIds.push(doctor.doctor_id);
  return doctor.doctor_id;
}

async function register(overrides: Record<string, unknown> = {}, cookie = staffCookie) {
  const response = await request("/api/walkin/register", {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(expandedWalkinInput(overrides)),
  });
  const body = (await response.json()) as {
    error?: string;
    patient: { patient_id: string };
    queue_ticket: {
      ticket_id: string;
      queue_number: string;
      checkin_method: string;
      ocr_id_number: string | null;
      is_checkin_verified: boolean;
    };
  };
  return { status: response.status, body };
}

async function uploadId(contents: Buffer | null, type = "image/png", cookie = staffCookie) {
  const form = new FormData();
  if (contents) form.append("image", new Blob([new Uint8Array(contents)], { type }), "id.png");
  const response = await request("/api/walkin/ocr", { method: "POST", headers: { cookie }, body: form });
  const text = await response.text();
  return { status: response.status, text, body: JSON.parse(text) };
}

before(async () => {
  process.env.CLINIC_MOCK_NOW = "2030-02-10T03:00:00.000Z";
  const activeServer = createServer(createApp({ recognizeIdText: (image) => recognizeIdText(image) }));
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
      role: StaffRole.admin,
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

  await createAccount("access");
  const patientLogin = await request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: `${marker}-access@example.com`, password }),
  });
  patientCookie = cookieFrom(patientLogin);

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
      const doctorIds = [doctorId, ...extraDoctorIds];
      const registered = await prisma.appointment.findMany({
        where: { doctor_id: { in: doctorIds } },
        select: { patient_id: true },
      });
      await prisma.queueTicket.deleteMany({ where: { doctor_id: { in: doctorIds } } });
      await prisma.appointment.deleteMany({ where: { doctor_id: { in: doctorIds } } });
      await prisma.session.deleteMany({ where: { patient: { email: { startsWith: marker } } } });
      await prisma.patient.deleteMany({ where: { patient_id: { in: registered.map((row) => row.patient_id) } } });
      await prisma.patient.deleteMany({ where: { email: { startsWith: marker } } });
      await prisma.auditLog.deleteMany({ where: { resource: "/walkin/register", user_id: doctorId } });
      await prisma.session.deleteMany({ where: { staff_id: doctorId } });
      await prisma.doctor.deleteMany({ where: { doctor_id: { in: doctorIds } } });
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
      ...consent, doctor_id: doctorId,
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
  // 11:00 clinic time on 10 Feb: the DATE column holds the clinic's calendar day, not the day before.
  const [stored] = await prisma.$queryRaw<{ day: string }[]>`
    SELECT "queue_date"::text AS day FROM "QueueTicket" WHERE "ticket_id" = ${ticket.ticket_id}::uuid`;
  assert.equal(stored.day, "2030-02-10");
});

test("walk-in registration is refused in PM mode", async () => {
  process.env.CLINIC_MOCK_NOW = "2030-02-10T04:00:00.000Z";
  try {
    const response = await request("/api/walkin/register", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: staffCookie },
      body: JSON.stringify({
        ...consent, doctor_id: doctorId,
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
      nationality: "Malaysian",
      referred_by: "Clinic",
      home_postcode: "43000",
      home_city: "Kajang",
      next_of_kin_relationship: "Parent",
      next_of_kin_email: "kin@example.com",
      next_of_kin_address: "10 Jalan Mawar",
      matric_no: "A12345",
      year_of_study: 3,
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
  assert.equal(patient.year_of_study, 3);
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

test("year of study must be a whole number from 1 to 6 (FR-WALKIN-25)", async () => {
  for (const year_of_study of [0, 7, 2.5, 2025]) {
    const response = await request("/api/walkin/register", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: staffCookie },
      body: JSON.stringify(expandedWalkinInput({ year_of_study })),
    });
    assert.equal(response.status, 400, String(year_of_study));
  }
});

test("details the clinic does not need are ignored, not stored (FR-WALKIN-21)", async () => {
  const response = await request("/api/walkin/register", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: staffCookie },
    // An older copy of the form, still open in a browser, sends these.
    body: JSON.stringify(expandedWalkinInput({ religion: "REMOVED-FIELD", office_address: "REMOVED-FIELD" })),
  });
  assert.equal(response.status, 201);
  const { patient } = (await response.json()) as { patient: { patient_id: string } };
  const stored = await prisma.patient.findUniqueOrThrow({ where: { patient_id: patient.patient_id } });
  assert.doesNotMatch(JSON.stringify(stored), /REMOVED-FIELD/);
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
      ...consent, doctor_id: doctorId,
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

test("walk-in OCR and registration are admin only", async () => {
  const account = await createAccount("victim", {
    last_known_id_type: "ic",
    last_known_id_number: uniqueIc().digits,
  });
  let recognized = 0;
  recognizeIdText = async () => { recognized += 1; return []; };
  const attack = {
    patient_id: account.patient_id,
    id_number: account.last_known_id_number,
    email: `${marker}-attacker@example.com`,
  };

  for (const [cookie, status] of [[patientCookie, 403], ["", 401]] as const) {
    assert.equal((await uploadId(Buffer.from("image"), "image/png", cookie)).status, status);
    assert.equal((await register(attack, cookie)).status, status);
  }

  assert.equal(recognized, 0);
  const after = await prisma.patient.findUniqueOrThrow({ where: { patient_id: account.patient_id } });
  assert.deepEqual(after, account);
  assert.equal(await prisma.appointment.count({ where: { patient_id: account.patient_id } }), 0);
});

test("OCR returns the card's details without the image", async () => {
  const noAddress = { home_address: null, home_postcode: null, home_city: null, home_state: null };
  const image = Buffer.from("raw-image-bytes");
  for (const [text, expected] of [
    ["MyKad\n950410-14-1234\nTEST PATIENT\nNO 1 JALAN CONTOH\n43000 KAJANG\nSELANGOR\nWARGANEGARA",
      { id_number: "950410141234", full_name: "TEST PATIENT", date_of_birth: "1995-04-10", gender: "Female", nationality: "Malaysian",
        home_address: "NO 1 JALAN CONTOH", home_postcode: "43000", home_city: "Kajang", home_state: "Selangor" }],
    ["950410141233",
      { id_number: "950410141233", full_name: null, date_of_birth: "1995-04-10", gender: "Male", nationality: null, ...noAddress }],
    ["unreadable",
      { id_number: null, full_name: null, date_of_birth: null, gender: null, nationality: null, ...noAddress }],
  ] as const) {
    recognizeIdText = async (received) => {
      assert.deepEqual(received, image);
      return [text, text];
    };
    const result = await uploadId(image);
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, {
      parsed_fields: { id_type: "ic", ...expected },
      unsure_fields: [],
      image_retained: false,
    });
  }
});

test("an OCR failure asks for manual entry, which still registers the patient", async () => {
  recognizeIdText = async () => { throw new Error("stub OCR failure"); };
  const failed = await uploadId(Buffer.from("image"));
  assert.equal(failed.status, 502);
  assert.equal(failed.body.fallback_required, true);

  const manual = await register({ id_number: uniqueIc().dashed });
  assert.equal(manual.status, 201);
  assert.equal(manual.body.queue_ticket.checkin_method, "manual");
});

test("missing, unsupported and oversized uploads are refused with JSON errors", async () => {
  recognizeIdText = async () => assert.fail("a refused upload must not reach OCR");
  const limit = 5 * 1024 * 1024;
  assert.equal((await uploadId(null)).status, 400);
  const wrongType = await uploadId(Buffer.from("text"), "text/plain");
  assert.equal(wrongType.status, 400);
  assert.match(wrongType.body.error, /JPG or PNG/);
  const tooLarge = await uploadId(Buffer.alloc(limit + 1));
  assert.equal(tooLarge.status, 413);
  assert.match(tooLarge.body.error, /5 MB/);

  recognizeIdText = async () => [];
  assert.equal((await uploadId(Buffer.alloc(limit))).status, 200);
});

test("the ticket records whether the ID came from OCR or manual entry", async () => {
  const scanned = uniqueIc().digits;
  const ocr = await register({ id_number: scanned, checkin_method: "ocr", is_checkin_verified: true });
  assert.equal(ocr.status, 201);
  assert.equal(ocr.body.queue_ticket.checkin_method, "ocr");
  assert.equal(ocr.body.queue_ticket.ocr_id_number, scanned);
  assert.equal(ocr.body.queue_ticket.is_checkin_verified, true);

  const manual = await register({ id_number: uniqueIc().digits, is_checkin_verified: true });
  assert.equal(manual.status, 201);
  assert.equal(manual.body.queue_ticket.ocr_id_number, null);
  assert.equal(manual.body.queue_ticket.is_checkin_verified, false);
});

test("a returning patient is matched with or without dashes in the IC number", async () => {
  for (const [first, second] of [["dashed", "digits"], ["digits", "dashed"]] as const) {
    const ic = uniqueIc();
    const original = await register({ id_number: ic[first] });
    const returning = await register({ id_number: ic[second] });
    assert.equal(original.status, 201);
    assert.equal(returning.status, 201);
    assert.equal(returning.body.patient.patient_id, original.body.patient.patient_id);
  }
});

test("a walk-in is linked to the portal account with the same email and date of birth", async () => {
  const account = await createAccount("linked");
  const ic = uniqueIc();
  const linked = await register({ id_number: ic.digits, email: account.email.toUpperCase() });
  assert.equal(linked.status, 201);
  assert.equal(linked.body.patient.patient_id, account.patient_id);

  const after = await prisma.patient.findUniqueOrThrow({ where: { patient_id: account.patient_id } });
  assert.equal(after.email, account.email);
  assert.equal(after.password_hash, account.password_hash);
  assert.equal(after.last_known_id_number, ic.digits);
});

test("a matching email alone never links or changes an account", async () => {
  const otherBirthDate = await createAccount("other-dob", { date_of_birth: new Date("1980-01-01T00:00:00.000Z") });
  const otherId = await createAccount("other-id", {
    last_known_id_type: "ic",
    last_known_id_number: uniqueIc().digits,
  });
  for (const account of [otherBirthDate, otherId]) {
    const ic = uniqueIc().digits;
    const refused = await register({ id_number: ic, email: account.email });
    assert.equal(refused.status, 409);
    assert.match(refused.body.error ?? "", /already belongs/);
    assert.deepEqual(await prisma.patient.findUnique({ where: { patient_id: account.patient_id } }), account);
    assert.equal(await prisma.patient.count({ where: { last_known_id_number: ic } }), 0);
  }
});

test("a walk-in cannot take an admin's email", async () => {
  const adminEmail = `${marker}-doctor@example.com`;
  const ic = uniqueIc().digits;
  const refused = await register({ id_number: ic, email: adminEmail.toUpperCase() });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error, "E-mail belongs to an admin account");
  assert.equal(await prisma.patient.count({ where: { OR: [{ email: adminEmail }, { last_known_id_number: ic }] } }), 0);

  // The same applies when the form updates a patient already on record.
  const returning = await register({ id_number: ic });
  assert.equal(returning.status, 201);
  const before = await prisma.patient.findUniqueOrThrow({ where: { patient_id: returning.body.patient.patient_id } });
  const changed = await register({ id_number: ic, email: adminEmail });
  assert.equal(changed.status, 409);
  assert.deepEqual(await prisma.patient.findUnique({ where: { patient_id: before.patient_id } }), before);
});

test("a failed ticket insert leaves no appointment or new patient", async () => {
  const queueDoctor = await createQueueDoctor();
  const seeded = await register({ doctor_id: queueDoctor, id_number: uniqueIc().digits });
  assert.equal(seeded.status, 201);
  // One ticket already holds B-002, so the next registration fails on the unique queue number.
  await prisma.queueTicket.update({
    where: { ticket_id: seeded.body.queue_ticket.ticket_id },
    data: { queue_number: "B-002" },
  });

  const ic = uniqueIc().digits;
  const failed = await register({ doctor_id: queueDoctor, id_number: ic });
  assert.equal(failed.status, 500);
  assert.equal(await prisma.patient.count({ where: { last_known_id_number: ic } }), 0);
  assert.equal(await prisma.appointment.count({ where: { doctor_id: queueDoctor } }), 1);
  assert.equal(await prisma.queueTicket.count({ where: { doctor_id: queueDoctor } }), 1);
});

test("parallel registrations receive unique consecutive queue numbers", async () => {
  const queueDoctor = await createQueueDoctor();
  const results = await Promise.all(Array.from({ length: 5 }, () =>
    register({ doctor_id: queueDoctor, id_number: uniqueIc().digits })));
  assert.deepEqual(results.map((result) => result.status), [201, 201, 201, 201, 201]);
  assert.deepEqual(
    results.map((result) => result.body.queue_ticket.queue_number).sort(),
    ["B-001", "B-002", "B-003", "B-004", "B-005"],
  );
});

test("queue numbers are separate per doctor and restart each clinic day", async () => {
  const [firstDoctor, secondDoctor] = [await createQueueDoctor(), await createQueueDoctor()];
  const numberFor = async (doctor: string) => {
    const result = await register({ doctor_id: doctor, id_number: uniqueIc().digits });
    assert.equal(result.status, 201);
    return result.body.queue_ticket.queue_number;
  };
  const today = process.env.CLINIC_MOCK_NOW;
  assert.equal(await numberFor(firstDoctor), "B-001");
  assert.equal(await numberFor(firstDoctor), "B-002");
  assert.equal(await numberFor(secondDoctor), "B-001");
  try {
    process.env.CLINIC_MOCK_NOW = "2030-02-11T03:00:00.000Z";
    assert.equal(await numberFor(firstDoctor), "B-001");
  } finally {
    process.env.CLINIC_MOCK_NOW = today;
  }
});

test("walk-ins are refused while the doctor is away, from the start until just before the end", async () => {
  // The test clock is 2030-02-10T03:00:00.000Z.
  const away = await createQueueDoctor();
  const other = await createQueueDoctor();
  const staff = await prisma.staff.findUniqueOrThrow({ where: { email: `${marker}-doctor@example.com` } });
  const block = await prisma.timeBlock.create({
    data: {
      doctor_id: away,
      blocked_by_staff_id: staff.staff_id,
      start_datetime: new Date("2030-02-10T03:00:00.000Z"),
      end_datetime: new Date("2030-02-10T04:00:00.000Z"),
      block_reason: "Medical leave",
    },
  });
  const setRange = (start: string, end: string) => prisma.timeBlock.update({
    where: { block_id: block.block_id },
    data: { start_datetime: new Date(start), end_datetime: new Date(end) },
  });
  try {
    const patients = await prisma.patient.count();
    const refused = await register({ doctor_id: away, id_number: uniqueIc().digits });
    assert.equal(refused.status, 409);
    assert.match(refused.body.error!, /is away at this time$/);
    assert.equal(await prisma.patient.count(), patients);
    assert.equal(await prisma.appointment.count({ where: { doctor_id: away } }), 0);
    assert.equal(await prisma.queueTicket.count({ where: { doctor_id: away } }), 0);

    assert.equal((await register({ doctor_id: other, id_number: uniqueIc().digits })).status, 201);

    await setRange("2030-02-10T03:00:01.000Z", "2030-02-10T04:00:00.000Z");
    assert.equal((await register({ doctor_id: away, id_number: uniqueIc().digits })).status, 201);
    await setRange("2030-02-10T02:00:00.000Z", "2030-02-10T03:00:00.000Z");
    assert.equal((await register({ doctor_id: away, id_number: uniqueIc().digits })).status, 201);
  } finally {
    await prisma.timeBlock.delete({ where: { block_id: block.block_id } });
  }
});
