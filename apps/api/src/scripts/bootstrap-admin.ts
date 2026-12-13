import { config } from "../config";
import { createFirstAdmin, readFirstAdminEnvironment } from "../auth/bootstrap-admin";
import { prisma } from "../db";

async function main(): Promise<void> {
  if (config.NODE_ENV === "production") {
    throw new Error("Admin bootstrap is disabled in production.");
  }

  const databaseHost = new URL(config.DATABASE_URL).host;
  const confirmedHost = process.env.BOOTSTRAP_ADMIN_CONFIRM_DATABASE?.trim().toLowerCase();
  if (confirmedHost !== databaseHost.toLowerCase()) {
    throw new Error(`Set BOOTSTRAP_ADMIN_CONFIRM_DATABASE=${databaseHost} to confirm the target database.`);
  }

  const admin = await createFirstAdmin(readFirstAdminEnvironment(process.env));
  console.log(`Created the first active admin account for ${admin.email}.`);
}

main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Unexpected error.";
    console.error(`Admin bootstrap failed: ${message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
