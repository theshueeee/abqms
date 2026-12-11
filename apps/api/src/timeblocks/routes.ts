import { Response, Router } from "express";
import { AppointmentStatus, Prisma, StaffRole } from "@prisma/client";
import { z } from "zod";
import { recordAudit } from "../audit";
import { prisma } from "../db";
import { AuthenticatedRequest, requireAuth } from "../auth/middleware";

const blockSchema = z.object({
  doctor_staff_id: z.string().uuid(),
  start_datetime: z.coerce.date(),
  end_datetime: z.coerce.date(),
  block_reason: z.string().trim().min(1),
  notes: z.string().trim().optional(),
});

const releaseSchema = z.object({ confirm: z.literal(true) });

function parse<T>(schema: z.ZodType<T>, value: unknown, response: Response): T | undefined {
  const result = schema.safeParse(value);
  if (!result.success) {
    response.status(400).json({ error: "Invalid request", details: result.error.flatten() });
    return undefined;
  }
  return result.data;
}

function dayKeys(start: Date, end: Date): string[] {
  const keys: string[] = [];
  const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
  const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()));
  while (cursor <= last) {
    keys.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return keys;
}

async function lockDoctorDays(
  transaction: Prisma.TransactionClient,
  doctorId: string,
  start: Date,
  end: Date,
): Promise<void> {
  for (const day of dayKeys(start, end)) {
    await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${doctorId}:${day}`}))`;
  }
}

export function createTimeblocksRouter(): Router {
  // Creates the router that manages doctor time-block records.
  const router = Router();
  // Initializes an isolated Express router for routes mounted at /api/timeblocks.

  router.get("/", requireAuth(), async (request: AuthenticatedRequest, response) => {
    // Returns active time blocks, optionally filtered by a valid doctor ID.
    const doctorId = request.query.doctor_staff_id;
    // Reads the optional doctor_staff_id query parameter supplied by the client.
    if (doctorId !== undefined && (typeof doctorId !== "string" || !z.string().uuid().safeParse(doctorId).success)) {
      // Rejects the request when a supplied doctor filter is not a string UUID.
      response.status(400).json({ error: "Invalid doctor_staff_id" });
      // Sends HTTP 400 so the client can correct the filter value.
      return;
      // Stops route execution after responding with the validation error.
    }
    try {
      // Keeps database listing errors inside a controlled HTTP error response.
      const blocks = await prisma.timeBlock.findMany({
        // Queries time blocks and waits for matching rows.
        where: { doctor_staff_id: doctorId as string | undefined, deleted_at: null },
        // Applies an optional doctor filter and excludes records soft-deleted by a release.
        orderBy: { start_datetime: "asc" },
        // Sorts blocks chronologically from earliest to latest.
      });
      // Finishes the time-block database query.
      response.json({ timeblocks: blocks });
      // Returns the matching blocks in a JSON collection.
    } catch (error) {
      // Handles unexpected database failures.
      console.error("Time-block listing failed", error);
      // Writes diagnostic details to server logs.
      response.status(500).json({ error: "Unable to list time blocks" });
      // Returns a generic internal-server error to the client.
    }
    // Ends the listing route handler.
  });
  // Completes registration of the time-block listing route.

  router.post("/", requireAuth([StaffRole.dental_assistant, StaffRole.admin]), async (
    // Creates a time block only for authorized dental assistants or administrators.
    request: AuthenticatedRequest,
    // Receives the authenticated request, including the current staff identity.
    response,
    // Receives the response object used to return success or validation/conflict messages.
  ) => {
    // Begins time-block creation after authorization middleware succeeds.
    const input = parse(blockSchema, request.body, response);
    // Validates the submitted doctor, time range, reason, and optional notes.
    if (!input) return;
      // Stops the handler when request validation fails.
    if (input.start_datetime >= input.end_datetime) {
      // Rejects an inverted or zero-duration time range.
      response.status(400).json({ error: "start_datetime must be before end_datetime" });
      // Sends an explicit range-validation error.
      return;
      // Stops processing an invalid time range.
    }
    try {
      // Contains all transactional conflict checks and the final insert.
      const block = await prisma.$transaction(async (transaction) => {
        // Runs doctor-day locking and database checks in one serializable database transaction.
        await lockDoctorDays(transaction, input.doctor_staff_id, input.start_datetime, input.end_datetime);
        // Locks every local/UTC day touched by the block to prevent competing writes.
        const doctor = await transaction.staff.findUnique({
          // Loads the requested doctor inside the transaction.
          where: { staff_id: input.doctor_staff_id },
          // Searches by the submitted staff UUID.
          select: { staff_id: true },
          // Returns only the identifier needed to verify that the doctor exists.
        });
        // Finishes the doctor lookup.
        if (!doctor) return null;
        // Uses null to represent a missing doctor to the outer handler.
        const overlap = await transaction.timeBlock.findFirst({
          where: {
            doctor_staff_id: input.doctor_staff_id,
            deleted_at: null,
            start_datetime: { lt: input.end_datetime },
            end_datetime: { gt: input.start_datetime },
          },
        });
        if (overlap) return undefined;
        const appointmentOverlap = await transaction.appointment.findFirst({
          where: {
            doctor_staff_id: input.doctor_staff_id,
            status: {
              in: [
                AppointmentStatus.confirmed,
                AppointmentStatus.checked_in,
              ],
            },
            scheduled_datetime: { lt: input.end_datetime },
          },
          include: { appointment_type: true },
        });
        if (appointmentOverlap) {
          const appointmentEnd = new Date(
            appointmentOverlap.scheduled_datetime.getTime() +
              appointmentOverlap.appointment_type.default_duration_minutes * 60_000,
          );
          if (appointmentOverlap.scheduled_datetime < input.end_datetime &&
              appointmentEnd > input.start_datetime) {
            return "appointment";
          }
        }
        return transaction.timeBlock.create({
          data: { ...input, blocked_by_staff_id: request.auth!.staffId! },
        });
      });
      if (block === null) {
        response.status(404).json({ error: "Doctor not found" });
        return;
      }
      if (block === undefined) {
        response.status(409).json({ error: "Time block overlaps an existing block" });
        return;
      }
      if (block === "appointment") {
        response.status(409).json({ error: "Time block overlaps a confirmed appointment" });
        return;
      }
      await recordAudit(request.auth!.staffId!, "POST", "/timeblocks", { block_id: block.block_id });
      response.status(201).json({ timeblock: block });
    } catch (error) {
      console.error("Time-block creation failed", error);
      response.status(500).json({ error: "Unable to create time block" });
    }
  });

  router.delete("/:id", requireAuth([StaffRole.dental_assistant, StaffRole.admin]), async (
    request: AuthenticatedRequest,
    response,
  ) => {
    const input = parse(releaseSchema, request.body, response);
    if (!input) return;
    const blockId = request.params.id;
    if (typeof blockId !== "string" || !z.string().uuid().safeParse(blockId).success) {
      response.status(404).json({ error: "Time block not found" });
      return;
    }
    try {
      const released = await prisma.timeBlock.updateMany({
        where: { block_id: blockId, deleted_at: null },
        data: { deleted_at: new Date() },
      });
      if (released.count === 0) {
        response.status(404).json({ error: "Time block not found" });
        return;
      }
      await recordAudit(request.auth!.staffId!, "DELETE", `/timeblocks/${blockId}`, {
        block_id: blockId,
      });
      response.status(204).send();
    } catch (error) {
      console.error("Time-block release failed", error);
      response.status(500).json({ error: "Unable to release time block" });
    }
  });

  return router;
}
