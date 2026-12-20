import { QueueStatus } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { AuthenticatedRequest, requireAuth } from "../auth/middleware";
import { prisma } from "../db";

const TIME_ZONE = "Asia/Kuala_Lumpur";
export const ACTIVE_QUEUE_STATUSES: QueueStatus[] = ["waiting", "called", "in_progress"];
const doctorIdSchema = z.string().uuid();

function localDateParts(date: Date): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  return { year: value("year"), month: value("month"), day: value("day") };
}

export function queueDateFor(date: Date): Date {
  const local = localDateParts(date);
  return new Date(Date.UTC(local.year, local.month - 1, local.day, -8));
}

function localDateString(date: Date): string {
  const local = localDateParts(date);
  return `${local.year}-${String(local.month).padStart(2, "0")}-${String(local.day).padStart(2, "0")}`;
}

export function clinicNow(): Date {
  const mockNow = process.env.CLINIC_MOCK_NOW;
  return mockNow ? new Date(mockNow) : new Date();
}

export function createQueueRouter(): Router {
  const router = Router();

  router.get("/live/:doctor_id", requireAuth(), async (request: AuthenticatedRequest, response) => {
    response.setHeader("Cache-Control", "no-store");
    if (request.auth?.actorType !== "patient" || !request.auth.patientId) {
      response.status(403).json({ error: "Patient access required" });
      return;
    }

    const doctorId = doctorIdSchema.safeParse(request.params.doctor_id);
    if (!doctorId.success) {
      response.status(400).json({ error: "Invalid doctor_id" });
      return;
    }

    const now = clinicNow();
    const queueDate = queueDateFor(now);
    try {
      const activeTickets = await prisma.queueTicket.findMany({
        where: {
          doctor_id: doctorId.data,
          queue_date: queueDate,
          queue_status: { in: ACTIVE_QUEUE_STATUSES },
        },
        orderBy: [
          { current_position: "asc" },
          { created_at: "asc" },
          { ticket_id: "asc" },
        ],
        select: {
          ticket_id: true,
          patient_id: true,
          queue_number: true,
          queue_status: true,
          is_emergency_override: true,
          room: { select: { name: true } },
          appointment: {
            select: {
              appointment_type: {
                select: { default_duration_minutes: true },
              },
            },
          },
        },
      });

      const ticketIndex = activeTickets.findIndex(
        (ticket) => ticket.patient_id === request.auth!.patientId,
      );
      if (ticketIndex === -1) {
        response.status(404).json({ error: "No active queue ticket found for today" });
        return;
      }

      const ticket = activeTickets[ticketIndex];
      const ticketsAhead = activeTickets.slice(0, ticketIndex);
      const estimatedWaitMinutes = ticketsAhead.reduce(
        (total, ahead) => total + ahead.appointment.appointment_type.default_duration_minutes,
        0,
      );

      const serving =
        activeTickets.find((entry) => entry.queue_status === "in_progress") ??
        activeTickets.find((entry) => entry.queue_status === "called");

      response.json({
        queue_date: localDateString(now),
        active_ticket_count: activeTickets.length,
        now_serving: serving?.queue_number ?? null,
        // Other patients appear as a ticket number and status only (FR-QUEUE-05).
        up_next: activeTickets.slice(0, ticketIndex + 1).map((entry, index) => ({
          queue_number: entry.queue_number,
          status: entry.queue_status,
          is_you: index === ticketIndex,
        })),
        ticket: {
          room: ticket.room?.name ?? null,
          queue_number: ticket.queue_number,
          status: ticket.queue_status,
          position: ticketIndex + 1,
          distance_to_turn: ticketIndex,
          estimated_wait_minutes: estimatedWaitMinutes,
          is_emergency_override: ticket.is_emergency_override,
        },
      });
    } catch (error) {
      console.error("Live queue lookup failed", error);
      response.status(500).json({ error: "Unable to load live queue" });
    }
  });

  return router;
}
