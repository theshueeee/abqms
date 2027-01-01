import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { PrismaClient } from "@prisma/client";

// Replays the real migrations in a scratch schema, writes tickets the way the old code did (one day early),
// then applies the fix.
const schema = `queue_date_migration_${Date.now()}`;
const migrationsDir = join(__dirname, "../prisma/migrations");
const FIX_MIGRATION = "20261222000000_queue_date_calendar_day";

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

// Clinic days 9, 10 and 11 Feb, as the old code stored them (local midnight, the UTC day before).
const oldStored = ["2030-02-08", "2030-02-09", "2030-02-10"];

before(async () => {
  await scratch.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  const earlier = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name < FIX_MIGRATION)
    .map((entry) => entry.name)
    .sort();
  execute(earlier.map(migrationSql).join("\n"));

  const patient = await scratch.patient.create({
    data: {
      full_name: "Migration Patient",
      email: `${schema}@example.com`,
      phone_number: "0123456789",
      date_of_birth: new Date("1990-01-01T00:00:00.000Z"),
      password_hash: "x",
    },
    // Only the id, as below: later migrations add Patient columns too.
    select: { patient_id: true },
  });
  const doctor = await scratch.doctor.create({ data: { full_name: "Migration Doctor" } });
  const type = await scratch.appointmentType.create({
    data: { appointment_type: "Scaling", default_duration_minutes: 20, is_active: true },
  });
  // The same doctor and queue number on consecutive days: shifting an older day first would collide.
  for (const day of oldStored) {
    for (const number of ["B-001", "B-002"]) {
      const appointment = await scratch.appointment.create({
        data: {
          patient_id: patient.patient_id,
          appointment_type_id: type.appointment_type_id,
          doctor_id: doctor.doctor_id,
          scheduled_datetime: new Date(`${day}T03:00:00.000Z`),
          booking_channel: "walk_in",
          status: "checked_in",
        },
        // Only the id: later migrations add Appointment columns this replayed schema does not have yet.
        select: { appointment_id: true },
      });
      await scratch.queueTicket.create({
        data: {
          appointment_id: appointment.appointment_id,
          patient_id: patient.patient_id,
          doctor_id: doctor.doctor_id,
          queue_date: new Date(`${day}T00:00:00.000Z`),
          queue_number: number,
          original_position: Number(number.slice(2)),
          current_position: Number(number.slice(2)),
          checkin_method: "manual",
        },
      });
    }
  }
  execute(migrationSql(FIX_MIGRATION));
});

after(async () => {
  await scratch.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await scratch.$disconnect();
});

test("every ticket moves forward exactly one day to its clinic day", async () => {
  const rows = await scratch.$queryRawUnsafe<{ day: string; queue_number: string }[]>(
    `SELECT "queue_date"::text AS day, "queue_number" FROM "${schema}"."QueueTicket" ORDER BY 1, 2`,
  );
  assert.deepEqual(rows, [
    { day: "2030-02-09", queue_number: "B-001" },
    { day: "2030-02-09", queue_number: "B-002" },
    { day: "2030-02-10", queue_number: "B-001" },
    { day: "2030-02-10", queue_number: "B-002" },
    { day: "2030-02-11", queue_number: "B-001" },
    { day: "2030-02-11", queue_number: "B-002" },
  ]);
});
