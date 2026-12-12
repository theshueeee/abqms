import { Router } from "express";
// Imports Express's Router constructor for grouping related reference-data endpoints.
import { requireAuth } from "../auth/middleware";
// Imports authentication middleware so reference data is available only to signed-in users.
import { prisma } from "../db";
// Imports the shared Prisma client for reference-table queries.

export function createReferenceRouter(): Router {
  // Creates and returns a router for read-only reference resources.
  const router = Router();
  // Instantiates an isolated Express router for mounting beneath /api.

  router.get("/appointment-types", requireAuth(), async (_request, response) => {
    // Registers an authenticated endpoint that lists active appointment categories.
    try {
      // Isolates expected database failures and converts them into HTTP 500 responses.
      const appointmentTypes = await prisma.appointmentType.findMany({
        // Queries the appointment-type table and waits for all matching rows.
        where: { is_active: true },
        // Includes only appointment types that clinics currently accept.
        orderBy: { appointment_type: "asc" },
        // Sorts displayed types alphabetically by their service name.
      });
      // Finishes the appointment-type query.
      response.json({ appointment_types: appointmentTypes });
      // Sends the active appointment types as a JSON reference collection.
    } catch (error) {
      // Handles unexpected database or transport errors.
      console.error("Appointment-type listing failed", error);
      // Writes actionable server diagnostics to the application log.
      response.status(500).json({ error: "Unable to list appointment types" });
      // Returns a generic server error without exposing internal database details.
    }
    // Ends the appointment-type handler's try/catch block.
  });
  // Completes registration of the appointment-types route.

  router.get("/doctors", requireAuth(), async (_request, response) => {
    // Registers an authenticated endpoint that lists active doctors.
    try {
      // Contains any database failure while retrieving doctor records.
      const doctors = await prisma.staff.findMany({
        // Queries staff records and waits for matching doctor rows.
        where: { is_active: true },
        // Limits the result to active staff accounts.
        select: {
          // Restricts returned fields to identifiers and display names.
          staff_id: true,
          // Includes the UUID used when booking or filtering by doctor.
          full_name: true,
          // Includes the human-readable doctor name.
        },
        // Finishes the selected-field projection.
        orderBy: { full_name: "asc" },
        // Sorts doctors alphabetically for predictable UI options.
      });
      // Finishes the active-doctor query.
      response.json({ doctors });
      // Returns the doctor collection in a JSON field named doctors.
    } catch (error) {
      // Handles database failures while listing doctors.
      console.error("Doctor listing failed", error);
      // Writes the underlying failure to server logs.
      response.status(500).json({ error: "Unable to list doctors" });
      // Sends a generic HTTP 500 response to the client.
    }
    // Ends the doctors route handler.
  });
  // Completes registration of the doctors route.

  router.get("/cancellation-reasons", requireAuth(), async (_request, response) => {
    // Registers an authenticated endpoint for appointment cancellation choices.
    try {
      // Contains database failures for the cancellation-reason query.
      const reasons = await prisma.cancellationReason.findMany({
        // Queries configured cancellation reasons.
        where: { is_active: true, is_system: false },
        // Excludes disabled reasons and internal system-only reasons.
        orderBy: { reason_text: "asc" },
        // Sorts reasons alphabetically for user-facing menus.
      });
      // Finishes the cancellation-reason query.
      response.json({ cancellation_reasons: reasons });
      // Returns all client-selectable cancellation reasons.
    } catch (error) {
      // Handles unexpected listing failures.
      console.error("Cancellation-reason listing failed", error);
      // Logs the database or application error.
      response.status(500).json({ error: "Unable to list cancellation reasons" });
      // Returns a generic HTTP 500 response.
    }
    // Ends the cancellation-reasons handler.
  });
  // Completes registration of the cancellation-reasons route.

  return router;
  // Returns the mounted route collection to createApp.
}
// Ends the reference-router factory.
