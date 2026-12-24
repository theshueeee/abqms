import express from "express";
// Loads Express, the web framework that supplies the HTTP application and request/response objects.
import { prisma } from "./db";
// Loads the shared Prisma database client so this module can run the health-check query.
import { createAuthRouter } from "./auth/routes";
// Loads the authentication route factory for login, logout, signup, and password-reset endpoints.
import { createTimeblocksRouter } from "./timeblocks/routes";
// Loads the route factory responsible for doctor availability blocking and release operations.
import { createAppointmentsRouter } from "./appointments/routes";
// Loads the route factory responsible for appointment booking, rescheduling, cancellation, and check-in.
import { createReferenceRouter } from "./reference/routes";
// Loads the route factory responsible for appointment types and cancellation reasons.
import { createAccountsRouter } from "./accounts/routes";
// Loads the route factory responsible for account moderation and suspension review.
import { createWalkinRouter } from "./walkin/routes";
// Loads the walk-in OCR and registration route factory.
import { createQueueRouter } from "./queue/routes";
// Loads the patient-facing live queue route factory.
import { createPatientsRouter } from "./patients/routes";
// Loads the route factory for the signed-in patient's own records.
import { IdTextRecognizer } from "./walkin/ocr";
// Loads the OCR function type so tests can supply a stub.
import { createClinicResourcesRouter } from "./clinic-resources/routes";
// Loads the route factory for admin-managed doctors and rooms.
import { createServicesRouter } from "./services/routes";
// Loads the route factory for admin-managed services.
import { createAuditRouter } from "./audit/routes";
// Loads the admin-only audit trail reader (F-15).
import { createAnalyticsRouter } from "./analytics/routes";
import { createNotificationsRouter } from "./notifications/routes";
// Loads the admin-only analytics dashboard reader (F-13).
import { config } from "./config";
// Loads validated settings, including how many reverse proxies to trust.

export function createApp(options: { recognizeIdText?: IdTextRecognizer } = {}) {
  // Creates and configures one Express application instance for use by the server.
  const app = express();
  // Initializes Express without starting a network listener yet.

  app.set("trust proxy", config.TRUST_PROXY);
  // Makes request.ip the client's address behind the configured number of proxies (audit IP, login throttle).
  app.use(express.json());
  // Registers JSON body parsing so route handlers receive a JavaScript object in request.body.
  app.use("/api/auth", createAuthRouter());
  // Mounts authentication endpoints beneath the /api/auth URL prefix.
  app.use("/api/timeblocks", createTimeblocksRouter());
  // Mounts time-block endpoints beneath the /api/timeblocks URL prefix.
  app.use("/api/appointments", createAppointmentsRouter());
  // Mounts appointment endpoints beneath the /api/appointments URL prefix.
  app.use("/api/accounts", createAccountsRouter());
  // Mounts account-moderation endpoints beneath the /api/accounts URL prefix.
  app.use("/api/walkin", createWalkinRouter(options.recognizeIdText));
  // Mounts walk-in OCR and registration endpoints beneath the /api/walkin URL prefix.
  app.use("/api/queue", createQueueRouter());
  // Mounts patient-facing live queue endpoints beneath the /api/queue URL prefix.
  app.use("/api/patients", createPatientsRouter());
  // Mounts the patient's own records beneath the /api/patients URL prefix.
  app.use("/api", createClinicResourcesRouter());
  // Mounts the doctor and room endpoints beneath the /api URL prefix.
  app.use("/api", createServicesRouter());
  // Mounts the admin service-management endpoints beneath the /api URL prefix.
  app.use("/api", createReferenceRouter());
  // Mounts shared reference-data endpoints beneath the /api URL prefix.
  app.use("/api/audit-logs", createAuditRouter());
  // Mounts the admin-only audit trail reader beneath the /api/audit-logs URL prefix.
  app.use("/api/analytics", createAnalyticsRouter());
  app.use("/api/notifications", createNotificationsRouter());
  // Mounts the admin-only analytics dashboard beneath the /api/analytics URL prefix.

  app.get("/api/health", async (_request, response) => {
    // Registers a read-only health endpoint and receives the Express response object.
    try {
      // Separates database and server health checks from normal application route handling.
      await prisma.$queryRaw`SELECT 1`;
      // Executes an intentionally simple database query to verify that Prisma can reach PostgreSQL.
      response.status(200).json({ status: "ok", database: "ok" });
      // Reports success with HTTP 200 only when both the server and database are reachable.
    } catch (error) {
      // Handles a database connection or query failure without letting it crash the process.
      console.error("Health check database query failed", error);
      // Writes diagnostic details to the server log for operators and developers.
      response.status(503).json({ status: "degraded", database: "unavailable" });
      // Returns HTTP 503 so monitoring systems know that a required database dependency is unavailable.
    }
    // Ends the try/catch block for the health-check handler.
  });
  // Closes the definition of the health-check route handler.

  return app;
  // Returns the fully configured application to server.ts without opening a network port.
}
// Ends the createApp factory function.
