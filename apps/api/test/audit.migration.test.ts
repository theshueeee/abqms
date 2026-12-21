import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { PrismaClient } from "@prisma/client";

// Replays the real migrations in a scratch schema, so pre-F-15 audit rows exist before the backfill runs.
const schema = `audit_migration_${Date.now()}`;
const migrationsDir = join(__dirname, "../prisma/migrations");
const AUDIT_MIGRATION = "20261223000000_f15_audit_event_actor";

const PATIENT = "27000000-0000-4000-8000-000000000001";
const STAFF = "27000000-0000-4000-8000-000000000002";
const APPOINTMENT = "27000000-0000-4000-8000-000000000003";
const DOCTOR = "27000000-0000-4000-8000-000000000004";
const TYPE = "27000000-0000-4000-8000-000000000005";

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

// One legacy row per shape the old writers produced, labelled by log_id suffix.
const legacyRows = `
INSERT INTO "Patient" ("patient_id", "full_name", "email", "phone_number", "password_hash", "date_of_birth", "updated_at")
  VALUES ('${PATIENT}', 'Legacy Patient', 'legacy-patient@example.com', '0', 'x', '2000-01-01', NOW());
INSERT INTO "Staff" ("staff_id", "full_name", "email", "password_hash", "phone_number", "role", "updated_at")
  VALUES ('${STAFF}', 'Legacy Admin', 'legacy-admin@example.com', 'x', '0', 'admin', NOW());
INSERT INTO "Doctor" ("doctor_id", "full_name", "updated_at") VALUES ('${DOCTOR}', 'Legacy Doctor', NOW());
INSERT INTO "AppointmentType" ("appointment_type_id", "appointment_type", "default_duration_minutes")
  VALUES ('${TYPE}', 'Legacy', 30);
INSERT INTO "Appointment" ("appointment_id", "patient_id", "appointment_type_id", "doctor_id", "scheduled_datetime", "booking_channel", "updated_at")
  VALUES ('${APPOINTMENT}', '${PATIENT}', '${TYPE}', '${DOCTOR}', NOW(), 'online', NOW());
INSERT INTO "AuditLog" ("log_id", "user_id", "action", "resource", "details") VALUES
  ('00000000-0000-4000-8000-000000000001', '${PATIENT}', 'POST', '/appointments', '{"appointment_id":"${APPOINTMENT}"}'),
  ('00000000-0000-4000-8000-000000000002', '${PATIENT}', 'PATCH', '/appointments/${APPOINTMENT}/reschedule', '{"appointment_id":"${APPOINTMENT}","outcome":"flagged","reschedules_used":5}'),
  ('00000000-0000-4000-8000-000000000003', '${STAFF}', 'PATCH', '/auth/staff/${PATIENT}', '{"is_active":false}'),
  ('00000000-0000-4000-8000-000000000004', '${STAFF}', 'DELETE', '/rooms/${DOCTOR}', '{}'),
  ('00000000-0000-4000-8000-000000000005', '${STAFF}', 'POST', '/queue/emergency-override', '{}'),
  ('00000000-0000-4000-8000-000000000006', '${STAFF}', 'POST', '/appointments/${APPOINTMENT}/checkin', '{"outcome":"no_show"}'),
  ('00000000-0000-4000-8000-000000000007', 'gone-actor', 'POST', '/something-unknown', NULL);
`;

before(async () => {
  await scratch.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  const earlier = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name < AUDIT_MIGRATION)
    .map((entry) => entry.name)
    .sort();
  execute(earlier.map(migrationSql).join("\n"));
  execute(legacyRows);
  execute(migrationSql(AUDIT_MIGRATION));
});

after(async () => {
  await scratch.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await scratch.$disconnect();
});

test("legacy audit rows are backfilled with an event and an actor type", async () => {
  const rows = await scratch.auditLog.findMany({ orderBy: { log_id: "asc" } });
  assert.deepEqual(
    rows.map((row) => [row.event, row.actor_type, row.user_id, row.ip_address]),
    [
      ["appointment.book", "patient", PATIENT, null],
      ["account.system_flag", "system", null, null],
      ["staff.deactivate", "staff", STAFF, null],
      ["room.delete", "staff", STAFF, null],
      ["queue.emergency_override", "staff", STAFF, null],
      ["appointment.no_show", "staff", STAFF, null],
      ["legacy.post", "staff", "gone-actor", null],
    ],
  );
});

test("a legacy system flag keeps the flagged patient and the triggering actor in details", async () => {
  const flag = await scratch.auditLog.findUniqueOrThrow({ where: { log_id: "00000000-0000-4000-8000-000000000002" } });
  assert.deepEqual(flag.details, {
    appointment_id: APPOINTMENT,
    outcome: "flagged",
    reschedules_used: 5,
    patient_id: PATIENT,
    triggered_by: PATIENT,
  });
});
