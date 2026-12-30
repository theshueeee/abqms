import "dotenv/config";
// Loads values from a local .env file into process.env before configuration is parsed.
import { z } from "zod";
// Imports Zod, which validates and coerces environment configuration values.

// An unset or empty variable is undefined, so `.env` lines left blank turn a feature off.
const optionalText = z.preprocess((value) => (value === "" ? undefined : value), z.string().optional());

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
  // F-14 (D-06): Web Push. Optional: without the key pair, push sending is turned off with a warning.
  VAPID_PUBLIC_KEY: optionalText,
  VAPID_PRIVATE_KEY: optionalText,
  VAPID_SUBJECT: optionalText.default("mailto:clinic@example.com"),
  // F-14 (OQ-28): SMTP for password-reset email only. Optional: without it, reset email is turned off.
  SMTP_HOST: optionalText,
  SMTP_PORT: z.coerce.number().int().positive().default(465),
  SMTP_USER: optionalText,
  SMTP_PASS: optionalText,
  MAIL_FROM: optionalText,
  // The web app's public address, used to build the password-reset link.
  WEB_APP_URL: z.string().url().default("http://localhost:3000"),
  // F-20: any service with an OpenAI-compatible chat endpoint. Optional: without all three, AI summaries are off.
  AI_BASE_URL: z.preprocess((value) => (value === "" ? undefined : value), z.string().url().optional()),
  AI_API_KEY: optionalText,
  AI_MODEL: optionalText,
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
  VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY,
  VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY,
  VAPID_SUBJECT: process.env.VAPID_SUBJECT,
  SMTP_HOST: process.env.SMTP_HOST,
  SMTP_PORT: process.env.SMTP_PORT,
  SMTP_USER: process.env.SMTP_USER,
  SMTP_PASS: process.env.SMTP_PASS,
  MAIL_FROM: process.env.MAIL_FROM,
  WEB_APP_URL: process.env.WEB_APP_URL,
  AI_BASE_URL: process.env.AI_BASE_URL,
  AI_API_KEY: process.env.AI_API_KEY,
  AI_MODEL: process.env.AI_MODEL,
});
// Ends configuration parsing and exports immutable runtime settings inferred by Zod.
