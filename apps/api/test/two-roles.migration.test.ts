import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { PrismaClient } from "@prisma/client";

// Replays the real migrations in a scratch schema, so assistant rows can be inserted before the role is removed.
const schema = `two_roles_migration_${Date.now()}`;
const migrationsDir = join(__dirname, "../prisma/migrations");
const ROLE_MIGRATION = "20261217000000_remove_dental_assistant_role";
const PLACEHOLDER_ID = "20000000-0000-4000-8000-000000000001";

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
INSERT INTO "Staff" ("staff_id", "full_name", "email", "password_hash", "phone_number", "role", "is_active", "updated_at") VALUES
  ('26000000-0000-4000-8000-000000000001', 'Active Assistant', 'active@example.com', 'x', '0', 'dental_assistant', true, NOW()),
  ('26000000-0000-4000-8000-000000000002', 'Existing Admin', 'admin@example.com', 'x', '0', 'admin', true, NOW()),
  ('26000000-0000-4000-8000-000000000003', 'Inactive Assistant', 'inactive@example.com', 'x', '0', 'dental_assistant', false, NOW());
`;

before(async () => {
  await scratch.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  const earlier = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name < ROLE_MIGRATION)
    .map((entry) => entry.name)
    .sort();
  execute(earlier.map(migrationSql).join("\n"));
  execute(legacyRows);
  execute(migrationSql(ROLE_MIGRATION));
});

after(async () => {
  await scratch.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await scratch.$disconnect();
});

test("assistants become admins, inactive accounts stay inactive, and the placeholder is removed", async () => {
  const staff = await scratch.staff.findMany({ orderBy: { staff_id: "asc" } });
  assert.deepEqual(
    staff.map((row) => [row.full_name, row.role, row.is_active]),
    [["Active Assistant", "admin", true], ["Existing Admin", "admin", true], ["Inactive Assistant", "admin", false]],
  );
});

test("the clinic doctor that shared the placeholder's id is untouched", async () => {
  const doctor = await scratch.doctor.findUniqueOrThrow({ where: { doctor_id: PLACEHOLDER_ID } });
  assert.deepEqual([doctor.full_name, doctor.deleted_at], ["General Clinic Doctor", null]);
});
