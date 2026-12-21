import { Response, Router } from "express";
import { AppointmentStatus, Prisma, StaffRole } from "@prisma/client";
import { z } from "zod";
import { actorFrom, recordAudit } from "../audit";
import { lockActiveDoctor } from "../clinic-resources/locks";
import { prisma } from "../db";
import { AuthenticatedRequest, requireAuth } from "../auth/middleware";

const blockSchema = z.object({
  doctor_id: z.string().uuid(),
  start_datetime: z.coerce.date(),
  end_datetime: z.coerce.date(),
  block_reason: z.string().trim().min(1),
  notes: z.string().trim().optional(),
});

// The clinic (Asia/Kuala_Lumpur) is UTC+8 all year.
const CLINIC_OFFSET_MS = 8 * 60 * 60_000;
// Longer than any appointment, so nothing that started earlier can still be running.
const LONGEST_APPOINTMENT_MS = 24 * 60 * 60_000;

const releaseSchema = z.object({ confirm: z.literal(true) });

function parse<T>(schema: z.ZodType<T>, value: unknown, response: Response): T | undefined {
  const result = schema.safeParse(value);
  if (!result.success) {
    response.status(400).json({ error: "Invalid request", details: result.error.flatten() });
    return undefined;
  }
  return result.data;
}

/** The clinic-local days a range touches: booking and walk-in registration lock the same keys. */
function dayKeys(start: Date, end: Date): string[] {
  const keys: string[] = [];
  const localDay = (date: Date) => new Date(date.getTime() + CLINIC_OFFSET_MS).toISOString().slice(0, 10);
  const cursor = new Date(localDay(start));
  const last = new Date(localDay(end));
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
    const doctorId = request.query.doctor_id;
    // Reads the optional doctor_id query parameter supplied by the client.
    if (doctorId !== undefined && (typeof doctorId !== "string" || !z.string().uuid().safeParse(doctorId).success)) {
      // Rejects the request when a supplied doctor filter is not a string UUID.
      response.status(400).json({ error: "Invalid doctor_id" });
      // Sends HTTP 400 so the client can correct the filter value.
      return;
      // Stops route execution after responding with the validation error.
    }
    try {
      // Keeps database listing errors inside a controlled HTTP error response.
      const blocks = await prisma.timeBlock.findMany({
        // Queries time blocks and waits for matching rows.
        where: { doctor_id: doctorId as string | undefined, deleted_at: null },
        // Applies an optional doctor filter and excludes records soft-deleted by a release.
        orderBy: { start_datetime: "asc" },
        // Sorts blocks chronologically from earliest to latest.
      });
      // Finishes the time-block database query.
      response.json({
        timeblocks: request.auth!.actorType === "patient"
          // Patients only need to know when; the reason and notes can be private, such as medical leave.
          ? blocks.map(({ block_id, doctor_id, start_datetime, end_datetime }) => (
            { block_id, doctor_id, start_datetime, end_datetime }
          ))
          : blocks,
      });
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

  router.post("/", requireAuth([StaffRole.admin]), async (
    // Creates a time block only for administrators.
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
        await lockDoctorDays(transaction, input.doctor_id, input.start_datetime, input.end_datetime);
        // Locks every clinic-local day touched by the block to prevent competing writes.
        if (!(await lockActiveDoctor(transaction, input.doctor_id))) return null;
        // Uses null to represent a missing doctor to the outer handler.
        const overlap = await transaction.timeBlock.findFirst({
          where: {
            doctor_id: input.doctor_id,
            deleted_at: null,
            start_datetime: { lt: input.end_datetime },
            end_datetime: { gt: input.start_datetime },
          },
        });
        if (overlap) return undefined;
        // Checked-in patients don't block: they are already at the clinic and stay in the queue, so a
        // doctor can leave at once. Only bookings that can still be moved are protected.
        const candidates = await transaction.appointment.findMany({
          where: {
            doctor_id: input.doctor_id,
            status: AppointmentStatus.confirmed,
            scheduled_datetime: {
              gt: new Date(input.start_datetime.getTime() - LONGEST_APPOINTMENT_MS),
              lt: input.end_datetime,
            },
          },
          include: { appointment_type: true },
        });
        const booked = candidates.some((appointment) => {
          const appointmentEnd = new Date(
            appointment.scheduled_datetime.getTime() +
              appointment.appointment_type.default_duration_minutes * 60_000,
          );
          return appointmentEnd > input.start_datetime;
        });
        if (booked) return "appointment";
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
      await recordAudit(actorFrom(request), "timeblock.create", "POST", "/timeblocks", { block_id: block.block_id });
      response.status(201).json({ timeblock: block });
    } catch (error) {
      console.error("Time-block creation failed", error);
      response.status(500).json({ error: "Unable to create time block" });
    }
  });

  router.delete("/:id", requireAuth([StaffRole.admin]), async (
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
      await recordAudit(actorFrom(request), "timeblock.release", "DELETE", `/timeblocks/${blockId}`, {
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
