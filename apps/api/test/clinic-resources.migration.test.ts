import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { PrismaClient } from "@prisma/client";

// Replays the real migrations in a scratch schema, so pre-F-17 rows can be inserted between them.
const schema = `f17_migration_${Date.now()}`;
const migrationsDir = join(__dirname, "../prisma/migrations");
const F17_MIGRATION = "20261215120000_clinic_resources";
const DEFAULT_DOCTOR_ID = "20000000-0000-4000-8000-000000000001";
const STAFF_DOCTOR_ID = "21000000-0000-4000-8000-000000000001";
const PLAIN_STAFF_ID = "21000000-0000-4000-8000-000000000002";
const BLOCK_ONLY_STAFF_ID = "21000000-0000-4000-8000-000000000003";
const PATIENT_ID = "22000000-0000-4000-8000-000000000001";
const APPOINTMENT_TYPE_ID = "10000000-0000-4000-8000-000000000001";

const scratchUrl = new URL(process.env.DATABASE_URL!);
scratchUrl.searchParams.set("schema", schema);
const scratch = new PrismaClient({ datasourceUrl: scratchUrl.toString() });

function execute(sql: string): void {
  const result = spawnSync(
    process.execPath,
    [require.resolve("prisma/build/index.js"), "db", "execute", "--stdin", "--url", scratchUrl.toString()],
    { input: sql, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
}

function migrationSql(name: string): string {
  return readFileSync(join(migrationsDir, name, "migration.sql"), "utf8");
}

const legacyRows = `
INSERT INTO "Staff" ("staff_id", "full_name", "email", "password_hash", "phone_number", "role", "updated_at") VALUES
  ('${STAFF_DOCTOR_ID}', 'Legacy Staff Doctor', 'legacy@example.com', 'x', '0', 'dental_assistant', NOW()),
  ('${PLAIN_STAFF_ID}', 'Never A Doctor', 'plain@example.com', 'x', '0', 'admin', NOW()),
  ('${BLOCK_ONLY_STAFF_ID}', 'Block Only Doctor', 'block@example.com', 'x', '0', 'dental_assistant', NOW());
INSERT INTO "Patient" ("patient_id", "full_name", "email", "password_hash", "phone_number", "date_of_birth", "updated_at")
VALUES ('${PATIENT_ID}', 'Legacy Patient', 'patient@example.com', 'x', '0', '1990-01-01', NOW());
INSERT INTO "Appointment" ("appointment_id", "patient_id", "appointment_type_id", "doctor_staff_id",
  "scheduled_datetime", "booking_channel", "status", "updated_at") VALUES
  ('23000000-0000-4000-8000-000000000001', '${PATIENT_ID}', '${APPOINTMENT_TYPE_ID}', '${DEFAULT_DOCTOR_ID}',
   '2030-01-01 05:00', 'online', 'confirmed', NOW()),
  ('23000000-0000-4000-8000-000000000002', '${PATIENT_ID}', '${APPOINTMENT_TYPE_ID}', '${STAFF_DOCTOR_ID}',
   '2030-01-01 03:00', 'walk_in', 'checked_in', NOW());
INSERT INTO "QueueTicket" ("ticket_id", "appointment_id", "patient_id", "doctor_staff_id", "queue_date",
  "queue_number", "original_position", "current_position", "checkin_method", "updated_at")
VALUES ('24000000-0000-4000-8000-000000000001', '23000000-0000-4000-8000-000000000002', '${PATIENT_ID}',
  '${STAFF_DOCTOR_ID}', '2030-01-01', 'B-001', 1, 1, 'manual', NOW());
INSERT INTO "TimeBlock" ("block_id", "doctor_staff_id", "blocked_by_staff_id", "start_datetime", "end_datetime", "block_reason")
VALUES ('25000000-0000-4000-8000-000000000001', '${BLOCK_ONLY_STAFF_ID}', '${PLAIN_STAFF_ID}',
  '2030-01-02 05:00', '2030-01-02 06:00', 'Leave');
`;

before(async () => {
  await scratch.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  const earlier = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name < F17_MIGRATION)
    .map((entry) => entry.name)
    .sort();
  execute(earlier.map(migrationSql).join("\n"));
  execute(legacyRows);
  execute(migrationSql(F17_MIGRATION));
});

after(async () => {
  await scratch.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await scratch.$disconnect();
});

test("migration keeps every appointment, ticket and time block on the same doctor", async () => {
  // Selects only columns that exist at this migration; later migrations add more.
  const appointments = await scratch.appointment.findMany({
    select: { doctor_id: true, doctor: { select: { full_name: true } } },
    orderBy: { appointment_id: "asc" },
  });
  assert.deepEqual(
    appointments.map((row) => [row.doctor_id, row.doctor.full_name]),
    [[DEFAULT_DOCTOR_ID, "General Clinic Doctor"], [STAFF_DOCTOR_ID, "Legacy Staff Doctor"]],
  );
  const ticket = await scratch.queueTicket.findFirstOrThrow({ include: { doctor: true } });
  assert.equal(ticket.doctor.full_name, "Legacy Staff Doctor");
  assert.equal(ticket.room_id, null);
  const block = await scratch.timeBlock.findFirstOrThrow({ include: { doctor: true } });
  assert.equal(block.doctor.full_name, "Block Only Doctor");
});

test("migration leaves only the seeded doctor and room selectable", async () => {
  const doctors = await scratch.doctor.findMany({ orderBy: { doctor_id: "asc" } });
  assert.deepEqual(
    doctors.map((row) => [row.doctor_id, row.deleted_at === null]),
    [[DEFAULT_DOCTOR_ID, true], [STAFF_DOCTOR_ID, false], [BLOCK_ONLY_STAFF_ID, false]],
  );
  const rooms = await scratch.room.findMany();
  assert.deepEqual(rooms.map((row) => [row.name, row.deleted_at]), [["General Clinic Room", null]]);
});
