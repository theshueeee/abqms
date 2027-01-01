import { RequestHandler, Router } from "express";
import multer from "multer";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { Prisma, StaffRole } from "@prisma/client";
import { AuthenticatedRequest, requireAuth } from "../auth/middleware";
import { hashPassword } from "../auth/security";
import { actorFrom, recordAudit } from "../audit";
import { lockActiveDoctor, lockActiveRoom } from "../clinic-resources/locks";
import { lockDoctorDay, queueDateFor } from "../queue/locks";
import { prisma } from "../db";
import { calculateAge, consentAudit, consentFields, GUARDIAN_REQUIRED, guardianMissing, saveConsent } from "../privacy/consent";
import { IdTextRecognizer, parseMyKadNumber, recognizeWithTesseract } from "./ocr";

const TIME_ZONE = "Asia/Kuala_Lumpur";
const DEFAULT_APPOINTMENT_TYPE_ID = "10000000-0000-4000-8000-000000000001";
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

class DoctorAwayError extends Error {
  constructor(doctorName: string) {
    super(`${doctorName} is away at this time`);
  }
}

class AdminEmailError extends Error {
  constructor() {
    super("E-mail belongs to an admin account");
  }
}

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

/** Accepts one ID image and answers with JSON, not Express's HTML error page, when it is refused. */
const uploadIdImage: RequestHandler = (request, response, next) => {
  upload.single("image")(request, response, (error: unknown) => {
    if (!error) {
      next();
      return;
    }
    const tooLarge = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE";
    response.status(tooLarge ? 413 : 400).json({
      error: tooLarge ? "The image must be 5 MB or smaller" : "Upload one JPG or PNG image",
      fallback_required: true,
    });
  });
};

const registerBaseSchema = z.object({
  doctor_id: z.string().uuid(),
  room_id: z.string().uuid(),
  appointment_type_id: z.string().uuid().optional(),
  patient_id: z.string().uuid().optional(),
  full_name: z.string().trim().min(2).max(120).optional(),
  phone_number: z.string().trim().min(6).max(30).optional(),
  date_of_birth: z.coerce.date().optional(),
  id_type: z.enum(["ic", "matric", "passport"]),
  id_number: z.string().trim().min(3).max(64),
  checkin_method: z.enum(["ocr", "manual"]).default("manual"),
  is_checkin_verified: z.boolean().default(false),
  // FR-PRIV-05: staff confirm the patient was shown the notice and agreed.
  ...consentFields,
});

const optionalText = (maxLength: number) =>
  z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().trim().max(maxLength).optional(),
  );

const optionalEmail = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().trim().toLowerCase().email().max(254).optional(),
);

const optionalDate = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.coerce.date().optional(),
);

const optionalYear = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.coerce.number().int().min(1900).max(2200).optional(),
);

const expandedRegisterSchema = registerBaseSchema.extend({
  full_name: z.string().trim().min(2).max(120),
  date_of_birth: z.coerce.date(),
  registration_no: optionalText(64),
  registration_date: optionalDate,
  auto_rn: z.boolean().default(false),
  use_parent_id_number: z.boolean().default(false),
  is_external_patient: z.boolean().default(false),
  email: optionalEmail,
  title: optionalText(40),
  gender: z.string().trim().min(1).max(40),
  race: optionalText(80),
  nationality: optionalText(80),
  marital_status: optionalText(40),
  religion: optionalText(80),
  educational_level: optionalText(80),
  occupation_status: optionalText(80),
  occupation: optionalText(120),
  referred_by: optionalText(120),
  oku_no: optionalText(64),
  pensioner_no: optionalText(64),
  home_address: z.string().trim().min(1).max(500),
  home_postcode: optionalText(20),
  home_city: optionalText(100),
  home_state: z.string().trim().min(1).max(100),
  office_address: optionalText(500),
  office_postcode: optionalText(20),
  office_city: optionalText(100),
  office_state: optionalText(100),
  home_office_phone: z.string().trim().min(6).max(30),
  mobile_phone: z.string().trim().min(6).max(30),
  next_of_kin_name: z.string().trim().min(2).max(120),
  next_of_kin_relationship: optionalText(80),
  next_of_kin_contact: z.string().trim().min(6).max(30),
  next_of_kin_email: optionalEmail,
  next_of_kin_address: optionalText(500),
  matric_no: optionalText(64),
  matric_year: optionalYear,
  faculty: optionalText(120),
}).superRefine((input, context) => {
  if (!input.auto_rn && !input.registration_no) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["registration_no"],
      message: "Registration No is required when Auto RN is not selected",
    });
  }
});

const registerSchema = z.union([expandedRegisterSchema, registerBaseSchema.strict()]);
type RegisterInput = z.infer<typeof registerSchema>;
type ExpandedRegisterInput = z.infer<typeof expandedRegisterSchema>;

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

function clinicNow(): Date {
  const mockNow = process.env.CLINIC_MOCK_NOW;
  return mockNow ? new Date(mockNow) : new Date();
}

function clinicCalendarDate(date: Date): Date {
  const local = localDateParts(date);
  return new Date(Date.UTC(local.year, local.month - 1, local.day));
}

function createRegistrationNumber(date: Date): string {
  const local = localDateParts(date);
  const datePart = `${local.year}${String(local.month).padStart(2, "0")}${String(local.day).padStart(2, "0")}`;
  return `RN-${datePart}-${randomBytes(4).toString("hex").toUpperCase()}`;
}

function isExpandedRegistration(input: RegisterInput): input is ExpandedRegisterInput {
  return "home_address" in input;
}

/** A MyKad number may be stored with or without dashes: OCR returns digits, staff often type dashes. */
function idNumberVariants(idType: string, idNumber: string): string[] {
  const digits = parseMyKadNumber(idNumber);
  if (idType !== "ic" || !digits) return [idNumber];
  return [...new Set([
    idNumber,
    digits,
    `${digits.slice(0, 6)}-${digits.slice(6, 8)}-${digits.slice(8)}`,
  ])];
}

/**
 * Finds the portal account of a patient whose ID is not on record yet. The date of birth must match,
 * and an account already holding a different number of the same ID type belongs to someone else.
 */
async function findAccountByEmail(transaction: Prisma.TransactionClient, input: ExpandedRegisterInput) {
  if (!input.email) return null;
  const account = await transaction.patient.findUnique({ where: { email: input.email } });
  if (!account) return null;
  const sameBirthDate = account.date_of_birth.toISOString().slice(0, 10)
    === input.date_of_birth.toISOString().slice(0, 10);
  const holdsAnotherId = account.last_known_id_type === input.id_type && account.last_known_id_number !== null;
  return sameBirthDate && !holdsAnotherId ? account : null;
}

async function findOrCreateGuestPatient(
  transaction: Prisma.TransactionClient,
  input: RegisterInput,
  now: Date,
) {
  if (input.patient_id) {
    const existing = await transaction.patient.findUnique({ where: { patient_id: input.patient_id } });
    if (!existing) return null;
    return existing;
  }

  const returning = await transaction.patient.findFirst({
    where: {
      last_known_id_type: input.id_type,
      last_known_id_number: { in: idNumberVariants(input.id_type, input.id_number) },
      use_parent_id_number: isExpandedRegistration(input) && input.use_parent_id_number,
    },
  });
  if (returning) return returning;

  const expanded = isExpandedRegistration(input);
  const account = expanded ? await findAccountByEmail(transaction, input) : null;
  if (account) return account;

  const phoneNumber = expanded ? input.mobile_phone : input.phone_number;
  if (!input.full_name || !phoneNumber) return null;
  const id = randomBytes(16).toString("hex");
  const passwordHash = await hashPassword(randomBytes(32).toString("hex"));
  return transaction.patient.create({
    data: {
      full_name: input.full_name,
      email: (expanded && input.email) || `walkin-${id}@guest.local`,
      phone_number: phoneNumber,
      password_hash: passwordHash,
      date_of_birth: input.date_of_birth ?? new Date("1970-01-01T00:00:00.000Z"),
      last_known_id_type: input.id_type,
      last_known_id_number: input.id_number,
      account_status: "active",
      updated_at: now,
    },
  });
}

export function createWalkinRouter(
  recognizeIdText: IdTextRecognizer = recognizeWithTesseract,
): Router {
  const router = Router();
  // Registration can overwrite any patient's profile, so patients must never reach it.
  const adminOnly = requireAuth([StaffRole.admin]);

  router.post("/ocr", adminOnly, uploadIdImage, async (request, response) => {
    const file = (request as AuthenticatedRequest & { file?: Express.Multer.File }).file;
    if (!file) {
      response.status(400).json({ error: "ID image is required" });
      return;
    }

    try {
      const text = await recognizeIdText(file.buffer);
      response.json({
        parsed_fields: {
          id_type: "ic",
          id_number: parseMyKadNumber(text),
        },
        image_retained: false,
      });
    } catch (error) {
      console.error("Walk-in OCR failed", error);
      response.status(502).json({
        error: "OCR unavailable",
        fallback_required: true,
      });
    }
  });

  router.post("/register", adminOnly, async (request: AuthenticatedRequest, response) => {
    const result = registerSchema.safeParse(request.body);
    if (!result.success) {
      response.status(400).json({ error: "Invalid request", details: result.error.flatten() });
      return;
    }

    const input = result.data;
    const expanded = isExpandedRegistration(input);
    const now = clinicNow();
    const local = localDateParts(now);
    if (local.hour >= 12) {
      response.status(409).json({ error: "Walk-in registration is available in AM mode only" });
      return;
    }

    try {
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
        await lockDoctorDay(transaction, input.doctor_id, now);
        if (!(await lockActiveDoctor(transaction, input.doctor_id))) throw new Error("DOCTOR_NOT_FOUND");
        if (!(await lockActiveRoom(transaction, input.room_id))) throw new Error("ROOM_NOT_FOUND");
        // Half-open, so registration works again at the exact end of the time off.
        const timeOff = await transaction.timeBlock.findFirst({
          where: {
            doctor_id: input.doctor_id,
            deleted_at: null,
            start_datetime: { lte: now },
            end_datetime: { gt: now },
          },
          include: { doctor: { select: { full_name: true } } },
        });
        if (timeOff) throw new DoctorAwayError(timeOff.doctor.full_name);

        // Login looks for patients first, so a patient sharing an admin's email would lock the admin out.
        if (expanded && input.email && await transaction.staff.findUnique({ where: { email: input.email } })) {
          throw new AdminEmailError();
        }

        const queueDate = queueDateFor(now);
        const patient = await findOrCreateGuestPatient(transaction, input, now);
        if (!patient) {
          throw new Error("GUEST_PATIENT_FIELDS_REQUIRED");
        }

        // The short form may leave the date of birth out. Before the update below: a review action takes the
        // moderation lock and then the patient row, so the same order here avoids a deadlock.
        const dateOfBirth = input.date_of_birth ?? patient.date_of_birth;
        if (guardianMissing(input, dateOfBirth, now)) throw new Error("GUARDIAN_REQUIRED");
        await saveConsent(transaction, { patient_id: patient.patient_id, date_of_birth: dateOfBirth }, input, now);

        let registeredPatient = patient;
        if (expanded) {
          const registrationNumber = input.auto_rn
            ? patient.registration_no ?? createRegistrationNumber(now)
            : input.registration_no!;
          registeredPatient = await transaction.patient.update({
            where: { patient_id: patient.patient_id },
            data: {
              full_name: input.full_name,
              ...(input.email ? { email: input.email } : {}),
              phone_number: input.mobile_phone,
              date_of_birth: input.date_of_birth,
              registration_no: registrationNumber,
              registration_date: input.registration_date
                ?? patient.registration_date
                ?? clinicCalendarDate(now),
              auto_rn: input.auto_rn,
              use_parent_id_number: input.use_parent_id_number,
              is_external_patient: input.is_external_patient,
              title: input.title,
              gender: input.gender,
              race: input.race,
              nationality: input.nationality,
              marital_status: input.marital_status,
              religion: input.religion,
              educational_level: input.educational_level,
              occupation_status: input.occupation_status,
              occupation: input.occupation,
              referred_by: input.referred_by,
              oku_no: input.oku_no,
              pensioner_no: input.pensioner_no,
              home_address: input.home_address,
              home_postcode: input.home_postcode,
              home_city: input.home_city,
              home_state: input.home_state,
              office_address: input.office_address,
              office_postcode: input.office_postcode,
              office_city: input.office_city,
              office_state: input.office_state,
              home_office_phone: input.home_office_phone,
              mobile_phone: input.mobile_phone,
              matric_no: input.matric_no,
              matric_year: input.matric_year,
              faculty: input.faculty,
              last_known_id_type: input.id_type,
              last_known_id_number: input.id_number,
              updated_at: now,
            },
          });
          await transaction.patientNextOfKin.upsert({
            where: { patient_id: patient.patient_id },
            create: {
              patient_id: patient.patient_id,
              name: input.next_of_kin_name,
              relationship: input.next_of_kin_relationship,
              contact: input.next_of_kin_contact,
              email: input.next_of_kin_email,
              address: input.next_of_kin_address,
            },
            update: {
              name: input.next_of_kin_name,
              relationship: input.next_of_kin_relationship,
              contact: input.next_of_kin_contact,
              email: input.next_of_kin_email,
              address: input.next_of_kin_address,
            },
          });
        } else {
          registeredPatient = await transaction.patient.update({
            where: { patient_id: patient.patient_id },
            data: {
              last_known_id_type: input.id_type,
              last_known_id_number: input.id_number,
            },
          });
        }

        const existingTicketCount = await transaction.queueTicket.count({
          where: { doctor_id: input.doctor_id, queue_date: queueDate },
        });
        const position = existingTicketCount + 1;
        const queueNumber = `B-${String(position).padStart(3, "0")}`;

        const appointment = await transaction.appointment.create({
          data: {
            patient_id: registeredPatient.patient_id,
            appointment_type_id: appointmentType.appointment_type_id,
            doctor_id: input.doctor_id,
            scheduled_datetime: now,
            booking_channel: "walk_in",
            status: "checked_in",
          },
        });

        const ticket = await transaction.queueTicket.create({
          data: {
            appointment_id: appointment.appointment_id,
            patient_id: registeredPatient.patient_id,
            doctor_id: input.doctor_id,
            room_id: input.room_id,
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

        return { appointment, ticket, patient: registeredPatient };
      });

      await recordAudit(
        actorFrom(request),
        "walkin.register",
        "POST",
        "/walkin/register",
        {
          appointment_id: registration.appointment.appointment_id,
          ticket_id: registration.ticket.ticket_id,
          queue_number: registration.ticket.queue_number,
          checkin_method: input.checkin_method,
          patient_id: registration.patient.patient_id,
          registration_no: registration.patient.registration_no,
          ...consentAudit(input),
        },
      );
      response.status(201).json({
        appointment: registration.appointment,
        queue_ticket: registration.ticket,
        patient: {
          patient_id: registration.patient.patient_id,
          registration_no: registration.patient.registration_no,
          age: calculateAge(registration.patient.date_of_birth, now),
        },
      });
    } catch (error) {
      if (error instanceof DoctorAwayError || error instanceof AdminEmailError) {
        response.status(409).json({ error: error.message });
        return;
      }
      if (error instanceof Error && error.message === "DOCTOR_NOT_FOUND") {
        response.status(404).json({ error: "Doctor not found" });
        return;
      }
      if (error instanceof Error && error.message === "ROOM_NOT_FOUND") {
        response.status(404).json({ error: "Room not found" });
        return;
      }
      if (error instanceof Error && error.message === "GUARDIAN_REQUIRED") {
        response.status(400).json({ error: GUARDIAN_REQUIRED });
        return;
      }
      if (error instanceof Error && error.message === "GUEST_PATIENT_FIELDS_REQUIRED") {
        response.status(400).json({ error: "full_name and phone_number are required for a guest walk-in" });
        return;
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const target = String(error.meta?.target ?? "");
        if (target.includes("registration_no")) {
          response.status(409).json({ error: "Registration No already exists" });
          return;
        }
        if (target.includes("email")) {
          response.status(409).json({ error: "E-mail already belongs to a patient" });
          return;
        }
      }
      console.error("Walk-in registration failed", error);
      response.status(500).json({ error: "Unable to register walk-in" });
    }
  });

  return router;
}
