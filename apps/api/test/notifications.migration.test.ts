import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { PrismaClient } from "@prisma/client";

// Replays the real migrations in a scratch schema with a visit booked before F-14, then applies F-14's.
const schema = `notif_migration_${Date.now()}`;
const migrationsDir = join(__dirname, "../prisma/migrations");
const F14_MIGRATION = "20261225000000_f14_notifications";

const PATIENT = "28000000-0000-4000-8000-000000000001";
const APPOINTMENT = "28000000-0000-4000-8000-000000000002";
const DOCTOR = "28000000-0000-4000-8000-000000000003";
const TYPE = "28000000-0000-4000-8000-000000000004";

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

const migrationSql = (name: string) => readFileSync(join(migrationsDir, name, "migration.sql"), "utf8");

before(async () => {
  await scratch.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  const earlier = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name < F14_MIGRATION)
    .map((entry) => entry.name)
    .sort();
  execute(earlier.map(migrationSql).join("\n"));
  execute(`
INSERT INTO "Patient" ("patient_id", "full_name", "email", "phone_number", "password_hash", "date_of_birth", "updated_at")
  VALUES ('${PATIENT}', 'Earlier Patient', 'earlier-patient@example.com', '0', 'x', '2000-01-01', NOW());
INSERT INTO "Doctor" ("doctor_id", "full_name", "updated_at") VALUES ('${DOCTOR}', 'Earlier Doctor', NOW());
INSERT INTO "AppointmentType" ("appointment_type_id", "appointment_type", "default_duration_minutes") VALUES ('${TYPE}', 'Earlier', 30);
INSERT INTO "Appointment" ("appointment_id", "patient_id", "appointment_type_id", "doctor_id", "scheduled_datetime", "booking_channel", "updated_at")
  VALUES ('${APPOINTMENT}', '${PATIENT}', '${TYPE}', '${DOCTOR}', NOW() + INTERVAL '1 day', 'online', NOW());
`);
  execute(migrationSql(F14_MIGRATION));
});

after(async () => {
  await scratch.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await scratch.$disconnect();
});

test("a visit booked before F-14 has not been reminded yet", async () => {
  const visit = await scratch.appointment.findUniqueOrThrow({ where: { appointment_id: APPOINTMENT } });
  assert.equal(visit.reminder_sent_at, null);
});

test("an endpoint is saved once, and a patient's subscriptions go with the patient", async () => {
  const subscription = { patient_id: PATIENT, endpoint: "https://push.example.test/one", p256dh: "k", auth: "a" };
  await scratch.pushSubscription.create({ data: subscription });
  await assert.rejects(scratch.pushSubscription.create({ data: subscription }), /Unique constraint/);
  await scratch.appointment.deleteMany({ where: { patient_id: PATIENT } });
  await scratch.patient.deleteMany({ where: { patient_id: PATIENT } });
  assert.equal(await scratch.pushSubscription.count(), 0);
});
