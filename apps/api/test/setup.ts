import "dotenv/config";

const directDatabaseUrl = process.env.DATABASE_URL_UNPOOLED;
if (!directDatabaseUrl) {
  throw new Error("DATABASE_URL_UNPOOLED is required to run API tests.");
}

process.env.DATABASE_URL = directDatabaseUrl;
