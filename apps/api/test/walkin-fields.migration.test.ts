import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { PrismaClient } from "@prisma/client";

// Replays the real migrations in a scratch schema, fills every column, then applies F-22.
const schema = `walkin_fields_migration_${Date.now()}`;
const migrationsDir = join(__dirname, "../prisma/migrations");
const MIGRATION = "20270102000000_f22_remove_walkin_fields";
const REMOVED = [
  "race", "religion", "marital_status", "educational_level", "occupation_status", "occupation",
  "oku_no", "pensioner_no", "office_address", "office_postcode", "office_city", "office_state",
];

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

async function patientRow(): Promise<Record<string, unknown>> {
  const [row] = await scratch.$queryRawUnsafe<{ row: Record<string, unknown> }[]>(
    `SELECT to_jsonb(p) AS row FROM "${schema}"."Patient" p`,
  );
  return row.row;
}

before(async () => {
  await scratch.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  const earlier = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name < MIGRATION)
    .map((entry) => entry.name)
    .sort();
  execute(earlier.map(migrationSql).join("\n"));
  await scratch.patient.create({
    data: {
      full_name: "Migration Patient", email: `${schema}@example.com`, phone_number: "0123456789",
      date_of_birth: new Date("1990-01-01T00:00:00.000Z"), password_hash: "x",
      gender: "Female", nationality: "Malaysian", referred_by: "Clinic", home_address: "10 Jalan Mawar",
      next_of_kin: { create: { name: "Next of Kin", contact: "0198765432" } },
    },
    select: { patient_id: true }, // Later columns do not exist in this schema yet.
  });
  await scratch.$executeRawUnsafe(
    `UPDATE "${schema}"."Patient" SET ${REMOVED.map((column) => `"${column}" = 'x'`).join(", ")}`,
  );
});

after(async () => {
  await scratch.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await scratch.$disconnect();
});

test("the twelve columns go and everything else about the patient stays (FR-WALKIN-21)", async () => {
  const expected = await patientRow();
  for (const column of REMOVED) {
    assert.equal(expected[column], "x", column);
    delete expected[column];
  }
  execute(migrationSql(MIGRATION));
  assert.deepEqual(await patientRow(), expected);
  assert.equal(await scratch.patientNextOfKin.count(), 1);
});
