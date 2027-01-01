import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { PrismaClient } from "@prisma/client";

// Replays the real migrations in a scratch schema with a review made before F-20 part 2, then applies its migration.
const schema = `ai_summary_migration_${Date.now()}`;
const migrationsDir = join(__dirname, "../prisma/migrations");
const AI_MIGRATION = "20261230000000_f20_ai_review_summary";

const PATIENT = "29000000-0000-4000-8000-000000000001";
const STAFF = "29000000-0000-4000-8000-000000000002";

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
    .filter((entry) => entry.isDirectory() && entry.name < AI_MIGRATION)
    .map((entry) => entry.name)
    .sort();
  execute(earlier.map(migrationSql).join("\n"));
  execute(`
INSERT INTO "Patient" ("patient_id", "full_name", "email", "phone_number", "password_hash", "date_of_birth", "updated_at")
  VALUES ('${PATIENT}', 'Earlier Patient', 'earlier-patient@example.com', '0', 'x', '2000-01-01', NOW());
INSERT INTO "Staff" ("staff_id", "full_name", "email", "password_hash", "phone_number", "role", "updated_at")
  VALUES ('${STAFF}', 'Earlier Admin', 'earlier-admin@example.com', 'x', '0', 'admin', NOW());
INSERT INTO "ModerationAction" ("action_id", "patient_id", "action", "staff_id")
  VALUES (gen_random_uuid(), '${PATIENT}', 'suggestion_dismissed', '${STAFF}');
`);
  execute(migrationSql(AI_MIGRATION));
});

after(async () => {
  await scratch.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await scratch.$disconnect();
});

test("earlier review actions are kept, and a patient's summaries go with the patient", async () => {
  assert.equal(await scratch.moderationAction.count({ where: { patient_id: PATIENT } }), 1);
  const saved = await scratch.aiReviewSummary.create({
    data: {
      patient_id: PATIENT, requested_by_staff_id: STAFF, facts: { no_shows: 2 }, facts_key: "k",
      summary: "Two missed visits.", suggested_action: "flag", model: "test",
    },
  });
  assert.deepEqual([saved.admin_action, saved.decided_by_staff_id, saved.decided_at], [null, null, null]);
  await scratch.patient.deleteMany({ where: { patient_id: PATIENT } });
  assert.equal(await scratch.aiReviewSummary.count(), 0);
});
