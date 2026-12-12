import { Router } from "express";
import multer from "multer";
import { randomBytes } from "node:crypto";
import { createWorker } from "tesseract.js";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { AuthenticatedRequest, requireAuth } from "../auth/middleware";
import { hashPassword } from "../auth/security";
import { recordAudit } from "../audit";
import { prisma } from "../db";

const TIME_ZONE = "Asia/Kuala_Lumpur";
const DEFAULT_APPOINTMENT_TYPE_ID = "10000000-0000-4000-8000-000000000001";
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (_request, file, callback) => {
    if (["image/jpeg", "image/png"].includes(file.mimetype)) {
      callback(null, true);
    } else {
      callback(new Error("Unsupported upload type"));
    }
  },
});

const registerSchema = z.object({
  doctor_staff_id: z.string().uuid(),
  appointment_type_id: z.string().uuid().optional(),
  patient_id: z.string().uuid().optional(),
  full_name: z.string().trim().min(2).max(120).optional(),
  phone_number: z.string().trim().min(6).max(30).optional(),
  date_of_birth: z.coerce.date().optional(),
  id_type: z.enum(["ic", "matric", "passport"]),
  id_number: z.string().trim().min(3).max(64),
  checkin_method: z.enum(["ocr", "manual"]).default("manual"),
  is_checkin_verified: z.boolean().default(false),
});

function localDateParts(date: Date): { year: number; month: number; day: number; hour: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  return { year: value("year"), month: value("month"), day: value("day"), hour: value("hour") };
}

function utcFromLocalDate(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day, 0 - 8, 0));
}

function clinicNow(): Date {
  const mockNow = process.env.CLINIC_MOCK_NOW;
  return mockNow ? new Date(mockNow) : new Date();
}

async function findOrCreateGuestPatient(
  transaction: Prisma.TransactionClient,
  input: z.infer<typeof registerSchema>,
  now: Date,
) {
  if (input.patient_id) {
    const existing = await transaction.patient.findUnique({ where: { patient_id: input.patient_id } });
    if (!existing) return null;
    return existing;
  }

  const returning = await transaction.patient.findFirst({
    where: { last_known_id_type: input.id_type, last_known_id_number: input.id_number },
  });
  if (returning) return returning;

  if (!input.full_name || !input.phone_number) return null;
  const id = randomBytes(16).toString("hex");
  const passwordHash = await hashPassword(randomBytes(32).toString("hex"));
  return transaction.patient.create({
    data: {
      full_name: input.full_name,
      email: `walkin-${id}@guest.local`,
      phone_number: input.phone_number,
      password_hash: passwordHash,
      date_of_birth: input.date_of_birth ?? new Date("1970-01-01T00:00:00.000Z"),
      last_known_id_type: input.id_type,
      last_known_id_number: input.id_number,
      account_status: "active",
      updated_at: now,
    },
  });
}

export function createWalkinRouter(): Router {
  const router = Router();

  router.post("/ocr", requireAuth(), upload.single("image"), async (request, response) => {
    const file = (request as AuthenticatedRequest & { file?: Express.Multer.File }).file;
    if (!file) {
      response.status(400).json({ error: "ID image is required" });
      return;
    }

    let worker: Awaited<ReturnType<typeof createWorker>> | undefined;
    try {
      worker = await createWorker("eng");
      const result = await worker.recognize(file.buffer);
      await worker.terminate();
      worker = undefined;

      const text = result.data.text;
      const idMatch = text.match(/\b\d{12}\b/);
      response.json({
        parsed_fields: {
          id_type: "ic",
          id_number: idMatch?.[0] ?? null,
        },
        image_retained: false,
      });
    } catch (error) {
      if (worker) await worker.terminate();
      console.error("Walk-in OCR failed", error);
      response.status(502).json({
        error: "OCR unavailable",
        fallback_required: true,
      });
    }
  });

  router.post("/register", requireAuth(), async (request: AuthenticatedRequest, response) => {
    const result = registerSchema.safeParse(request.body);
    if (!result.success) {
      response.status(400).json({ error: "Invalid request", details: result.error.flatten() });
      return;
    }

    const input = result.data;
    const now = clinicNow();
    const local = localDateParts(now);
    if (local.hour >= 12) {
      response.status(409).json({ error: "Walk-in registration is available in AM mode only" });
      return;
    }

    try {
      const doctor = await prisma.staff.findFirst({
        where: { staff_id: input.doctor_staff_id, is_active: true },
      });
      if (!doctor) {
        response.status(404).json({ error: "Doctor not found" });
        return;
      }

      const appointmentType = await prisma.appointmentType.findFirst({
        where: {
          appointment_type_id: input.appointment_type_id ?? DEFAULT_APPOINTMENT_TYPE_ID,
          is_active: true,
        },
      });
      if (!appointmentType) {
        response.status(404).json({ error: "Appointment type not found" });
        return;
      }

      const registration = await prisma.$transaction(async (transaction) => {
        const lockKey = `${input.doctor_staff_id}:${local.year}-${String(local.month).padStart(2, "0")}-${String(local.day).padStart(2, "0")}`;
        await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

        const queueDate = utcFromLocalDate(local.year, local.month, local.day);
        const patient = await findOrCreateGuestPatient(transaction, input, now);
        if (!patient) {
          throw new Error("GUEST_PATIENT_FIELDS_REQUIRED");
        }

        const existingTicketCount = await transaction.queueTicket.count({
          where: { doctor_staff_id: input.doctor_staff_id, queue_date: queueDate },
        });
        const position = existingTicketCount + 1;
        const queueNumber = `B-${String(position).padStart(3, "0")}`;

        const appointment = await transaction.appointment.create({
          data: {
            patient_id: patient.patient_id,
            appointment_type_id: appointmentType.appointment_type_id,
            doctor_staff_id: input.doctor_staff_id,
            scheduled_datetime: now,
            booking_channel: "walk_in",
            status: "checked_in",
          },
        });

        const ticket = await transaction.queueTicket.create({
          data: {
            appointment_id: appointment.appointment_id,
            patient_id: patient.patient_id,
            doctor_staff_id: input.doctor_staff_id,
            queue_date: queueDate,
            queue_number: queueNumber,
            queue_status: "waiting",
            original_position: position,
            current_position: position,
            checkin_method: input.checkin_method,
            ocr_id_type: input.checkin_method === "ocr" ? input.id_type : null,
            ocr_id_number: input.checkin_method === "ocr" ? input.id_number : null,
            is_checkin_verified: input.checkin_method === "ocr" && input.is_checkin_verified,
            arrived_at: now,
          },
        });

        await transaction.patient.update({
          where: { patient_id: patient.patient_id },
          data: {
            last_known_id_type: input.id_type,
            last_known_id_number: input.id_number,
          },
        });

        return { appointment, ticket, patient };
      });

      await recordAudit(
        request.auth!.staffId ?? request.auth!.patientId!,
        "POST",
        "/walkin/register",
        {
          appointment_id: registration.appointment.appointment_id,
          ticket_id: registration.ticket.ticket_id,
          queue_number: registration.ticket.queue_number,
          checkin_method: input.checkin_method,
        },
      );
      response.status(201).json({
        appointment: registration.appointment,
        queue_ticket: registration.ticket,
      });
    } catch (error) {
      if (error instanceof Error && error.message === "GUEST_PATIENT_FIELDS_REQUIRED") {
        response.status(400).json({ error: "full_name and phone_number are required for a guest walk-in" });
        return;
      }
      console.error("Walk-in registration failed", error);
      response.status(500).json({ error: "Unable to register walk-in" });
    }
  });

  return router;
}
