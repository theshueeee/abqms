import "dotenv/config";
// Loads values from a local .env file into process.env before configuration is parsed.
import { z } from "zod";
// Imports Zod, which validates and coerces environment configuration values.

const configSchema = z.object({
  // Defines the complete set of required API environment settings and their expected types.
  DATABASE_URL: z.string().url(),
  // Requires a valid database URL for the primary Prisma connection.
  DATABASE_URL_UNPOOLED: z.string().url(),
  // Requires a valid direct database URL for migrations or operations that must avoid pooling.
  API_PORT: z.coerce.number().int().positive().default(4000),
  // Converts the API port to an integer and defaults it to 4000 when no value is supplied.
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(24),
  // Defines positive session lifetime hours and defaults to 24 hours.
  RESET_TOKEN_TTL_MINUTES: z.coerce.number().int().positive().default(30),
  // Defines positive password-reset lifetime minutes and defaults to 30 minutes.
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  // Restricts the runtime mode to supported values and defaults to development.
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  // Counts the reverse proxies in front of the API (1 on Render), so request.ip is the client's
  // address. 0 trusts none: with no proxy, a client could otherwise forge X-Forwarded-For.
});
// Closes the Zod object schema used to validate all application configuration.

export const config = configSchema.parse({
  // Parses process environment values once and exports the validated result to the application.
  DATABASE_URL: process.env.DATABASE_URL,
  // Supplies the primary database URL from process.env for Zod validation.
  DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED,
  // Supplies the direct, unpooled database URL from process.env for Zod validation.
  API_PORT: process.env.API_PORT,
  // Supplies the optional HTTP listen port before Zod coercion.
  SESSION_TTL_HOURS: process.env.SESSION_TTL_HOURS,
  // Supplies the optional session duration before Zod coercion.
  RESET_TOKEN_TTL_MINUTES: process.env.RESET_TOKEN_TTL_MINUTES,
  // Supplies the optional password-reset duration before Zod coercion.
  NODE_ENV: process.env.NODE_ENV,
  // Supplies the optional runtime environment mode.
  TRUST_PROXY: process.env.TRUST_PROXY,
  // Supplies the optional reverse-proxy hop count before Zod coercion.
});
// Ends configuration parsing and exports immutable runtime settings inferred by Zod.
