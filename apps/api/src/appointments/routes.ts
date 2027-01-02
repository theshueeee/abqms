import { Response, Router } from "express";
import { dispatch, notifyPatient } from "../notifications/service";
import { bookingConfirmation } from "../notifications/templates";
// Imports Express types used to create the appointment routes and send typed HTTP responses.
import { AppointmentStatus, Prisma, StaffRole } from "@prisma/client";
// Imports appointment statuses, Prisma types, and staff roles used throughout booking workflows.
import { z } from "zod";
// Imports Zod for validating route parameters and request bodies.
import { actorFrom, recordAudit, SYSTEM_ACTOR } from "../audit";
import { CHECKIN_OPENS_BEFORE_MINUTES, CHECKIN_WINDOW_MINUTES } from "./no-show-sweep";
// BR-03: the window is shared with the no-show sweep (OQ-24), so both use the same boundary.
import { lockDoctorDay, queueDateFor } from "../queue/locks";
// Imports the audit helper that records successful appointment actions.
import { AuthenticatedRequest, requireAuth } from "../auth/middleware";
// Imports authentication types and middleware for ownership and permission checks.
import { lockActiveDoctor } from "../clinic-resources/locks";
import { doctorSelection } from "../clinic-resources/service";
import { holdPatient } from "../patients/erase";
import { isWeekend } from "./weekend";
import { prisma } from "../db";
// Imports the shared Prisma database client used by every appointment query.
import {
  // Starts importing reschedule policy constants and helper functions from their dedicated module.
  RESCHEDULE_LIMIT,
  // Imports the maximum number of reschedules allowed within the policy window.
  RESCHEDULE_WINDOW_DAYS,
  // Imports the reschedule policy window length in days.
  remainingReschedules,
  // Imports the helper that calculates remaining reschedules.
  isRescheduleBudgetExhausted,
  // Imports the helper that determines whether the reschedule budget is exhausted.
  rescheduleWindowStart,
  // Imports the helper that calculates the rolling window start timestamp.
} from "./reschedule-policy";
// Ends the reschedule-policy import.

const PM_START_MINUTES = 12 * 60;
// Defines the clinic PM operating window's first allowed minute, 12:00.
const PM_END_MINUTES = 17 * 60;
// Defines the clinic PM operating window's end minute, 17:00.
const SLOT_INTERVAL_MINUTES = 30;
// Defines the 30-minute appointment-grid interval used throughout booking and availability.
const TIME_ZONE = "Asia/Kuala_Lumpur";
// Defines the clinic-local timezone used to interpret all displayed and validated appointment times.
const DEFAULT_APPOINTMENT_TYPE_ID = "10000000-0000-4000-8000-000000000001";
// Supplies the seeded default appointment type used when a patient omits one.
const DEFAULT_DOCTOR_ID = "20000000-0000-4000-8000-000000000001";
// Supplies the seeded default doctor used when a patient omits a doctor.
// Defines how many minutes after the scheduled time remain available for check-in.

// Appointment responses embed the patient row, so its password hash is never selected.
const patientWithoutHash = { omit: { password_hash: true } } as const;

const appointmentInclude = {
  // Declares the related records that should accompany appointment response objects.
  appointment_type: true,
  // Includes the service type and its duration.
  doctor: { select: doctorSelection },
  // Includes the assigned doctor record.
  patient: patientWithoutHash,
  // Includes the assigned patient record, without its password hash.
} as const;
// Marks the include object as readonly for reuse in Prisma inferred payload types.
//Used to control which related records get loaded alongside an Appointment query

type AppointmentWithRelations = Prisma.AppointmentGetPayload<{ include: typeof appointmentInclude }>;

function sendBookingConfirmation(appointment: AppointmentWithRelations): void {
  dispatch(`confirmation ${appointment.appointment_id}`, () =>
    notifyPatient(appointment.patient_id, bookingConfirmation(appointment)),
  );
}
// Creates a precise TypeScript appointment shape containing all configured Prisma relations.
// === Appointment & {doctor: Doctor, patient: Patient....}

// Service and doctor are clinic defaults for the patient booking flow, so both
// reference ids are optional and resolved server-side when the UI omits them.
const bookingSchema = z.object({
  // Validates optional booking defaults and the required appointment datetime.
  appointment_type_id: z.string().uuid().optional(),
  // Accepts an optional valid UUID for the chosen appointment type.
  doctor_id: z.string().uuid().optional(),
  // Accepts an optional valid UUID for the chosen doctor.
  scheduled_datetime: z.coerce.date(),
  // Coerces a submitted ISO/date value into a JavaScript Date.
  patient_id: z.string().uuid().optional(),
  // Accepts an optional patient UUID for authorized staff-assisted bookings.
});
// Completes the appointment booking validation shape.

function parse<T>(schema: z.ZodType<T>, value: unknown, response: Response): T | undefined {
  // Parses untrusted request data and converts validation failure into an HTTP 400 response.
  const result = schema.safeParse(value);
  // Safely validates the value without throwing a Zod exception.
  if (!result.success) {
    // Branches when at least one submitted field is invalid.
    response.status(400).json({ error: "Invalid request", details: result.error.flatten() });
    // Returns a generic request error together with field-level validation details.
    return undefined;
    // Signals that parsing failed and the current route should stop.
  }
  return result.data;
  // Returns normalized, successfully validated data to the route.
}
// Ends the generic Zod parsing helper.

function localDateParts(date: Date): { year: number; month: number; day: number; hour: number; minute: number } {
  // Converts an absolute Date into the clinic's local calendar and clock components.
  const parts = new Intl.DateTimeFormat("en-GB", {
    // Creates a locale-aware formatter for precise Kuala Lumpur date components.
    timeZone: TIME_ZONE,
    // Forces clinic timezone interpretation instead of relying on the server timezone.
    year: "numeric",
    // Requests a numeric year.
    month: "2-digit",
    // Requests a two-digit month.
    day: "2-digit",
    // Requests a two-digit day of month.
    hour: "2-digit",
    // Requests a two-digit hour.
    minute: "2-digit",
    // Requests a two-digit minute.
    hourCycle: "h23",
    // Uses a 24-hour clock so midnight is represented as 00 rather than 24.
  }).formatToParts(date);
  // Formats the input instant and exposes each date component separately.
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    // Defines a local helper that safely converts a named formatted part to a number.
    Number(parts.find((part) => part.type === type)?.value);
    // Finds the requested date-time component and converts it to a number.
  return {
    // Returns a normalized object of clinic-local components.
    year: value("year"),
    // Supplies the formatted local year.
    month: value("month"),
    // Supplies the formatted local month.
    day: value("day"),
    // Supplies the formatted local day.
    hour: value("hour"),
    // Supplies the formatted local hour.
    minute: value("minute"),
    // Supplies the formatted local minute.
  };
  // Completes the clinic-local date-parts object.
}
// Completes the local-time conversion helper.

function utcFromLocalDate(
  // Converts clinic wall-clock fields into an absolute UTC Date for database comparisons.
  year: number,
  // Accepts the clinic-local year.
  month: number,
  // Accepts the clinic-local month.
  day: number,
  // Accepts the clinic-local day.
  hour: number,
  // Accepts the clinic-local hour.
  minute: number,
  // Accepts the clinic-local minute.
): Date {
  // Declares an absolute Date result.
  return new Date(Date.UTC(year, month - 1, day, hour - 8, minute));
  // Builds the UTC instant corresponding to UTC+8 local clinic time.
}
// Completes the clinic-wall-clock-to-UTC helper.

function startOfLocalDay(date: Date): Date {
  // Calculates the start of the clinic-local day containing the supplied instant.
  const local = localDateParts(date);
  // Converts the supplied instant into clinic-local calendar components.
  return utcFromLocalDate(local.year, local.month, local.day, 0, 0);
  // Builds a UTC Date representing local midnight for that clinic day.
}
// Ends the local-day-start helper.

function addMinutes(date: Date, minutes: number): Date {
  // Adds a duration to an absolute Date without changing timezone semantics.
  return new Date(date.getTime() + minutes * 60_000);
  // Converts minutes to milliseconds and creates a new absolute timestamp.
}
// Ends the minute-addition helper.

function clinicNow(): Date {
  // Provides the current appointment clock, with an environment override for deterministic tests.
  const mockNow = process.env.CLINIC_MOCK_NOW;
  // Reads an optional test-only fixed timestamp from the environment.
  return mockNow ? new Date(mockNow) : new Date();
  // Uses the mock timestamp when configured, otherwise uses the real system time.
}
// Ends the clinic-clock helper.

type SlotValidation =
  // Defines the possible validation failure categories for an appointment slot.
  | { kind: "hours" }
  // Indicates that the slot starts or ends outside PM hours.
  | { kind: "grid" }
  // Indicates that the slot does not align with the 30-minute grid.
  | { kind: "past" };
  // Indicates that the proposed slot is already in the past.
// Ends the slot-validation union.

// Validates that a scheduled datetime is a future PM slot on the 30-minute grid
// whose duration fits before 17:00 local. Returns undefined when valid.
function validatePmSlot(
  // Validates all clinic scheduling rules for a proposed PM appointment.
  scheduled: Date,
  // Supplies the proposed absolute appointment start time.
  durationMinutes: number,
  // Supplies the selected appointment type's duration in minutes.
  now: Date,
  // Supplies the time against which future-scheduling rules are evaluated.
): SlotValidation | undefined {
  // Returns a specific validation category or undefined when the slot is valid.
  const local = localDateParts(scheduled);
  // Converts the proposed time into clinic-local calendar components.
  const scheduledMinutes = local.hour * 60 + local.minute;
  // Converts the proposed local hour and minute into minutes after midnight.
  if (scheduledMinutes < PM_START_MINUTES || scheduledMinutes >= PM_END_MINUTES) {
    // Rejects a proposed start outside the 12:00-17:00 PM window.
    return { kind: "hours" };
    // Returns the PM-hours validation category.
  }
  if (scheduledMinutes % SLOT_INTERVAL_MINUTES !== 0) {
    // Rejects a proposed start that is not on a 30-minute grid boundary.
    return { kind: "grid" };
    // Returns the grid-alignment validation category.
  }
  if (scheduled <= now) {
    // Rejects a proposal that is not strictly in the future.
    return { kind: "past" };
    // Returns the past-slot validation category.
  }
  if (scheduledMinutes + durationMinutes > PM_END_MINUTES) {
    // Rejects a slot whose appointment duration would run past 17:00.
    return { kind: "hours" };
    // Returns the PM-hours category because the appointment would extend outside clinic hours.
  }
  return undefined;
  // Indicates that every PM slot validation rule passed.
}
// Ends the PM-slot validation helper.

function checkinWindowStart(scheduled: Date): Date {
  return addMinutes(scheduled, -CHECKIN_OPENS_BEFORE_MINUTES);
}

function checkinWindowEnd(scheduled: Date): Date {
  // Calculates the final instant of the check-in window, 15 minutes after the slot time.
  return addMinutes(scheduled, CHECKIN_WINDOW_MINUTES);
  // Adds 15 minutes to the scheduled appointment start.
}
// Ends the check-in-window helper.

async function loadAppointment(appointmentId: string): Promise<AppointmentWithRelations | null> {
  // Loads one appointment together with the relations needed for authorization and responses.
  return prisma.appointment.findUnique({
    // Uses the appointment UUID as the unique lookup key.
    where: { appointment_id: appointmentId },
    // Requests Prisma to include the configured appointment relations.
    include: appointmentInclude,
    // Applies the shared type and relation include shape.
  });
  // Returns the complete appointment or null.
}
// Ends the appointment-loading helper.

function isCheckinActorAllowed(
  request: AuthenticatedRequest,
  appointment: AppointmentWithRelations,
): boolean {
  //A patient may only check in their own appointment; staff may check in any.
  if (request.auth!.actorType === "patient") {
    //Tells typescript that the request will not be null
    return appointment.patient_id === request.auth!.patientId;
  }
  return true;
}
//This returns true for all roles aside from patients leaving a potential security risk

// Statuses a check-in may still transition away from.
const CHECKIN_ELIGIBLE_STATUSES = [AppointmentStatus.pending, AppointmentStatus.confirmed];
// Defines the only statuses that may transition into checked-in or no-show outcomes.

const TERMINAL_CHECKIN_STATUSES: AppointmentStatus[] = [
  // Lists statuses from which check-in is permanently unavailable.
  AppointmentStatus.cancelled,
  // A cancelled appointment cannot be checked in.
  AppointmentStatus.no_show,
  // A recorded no-show cannot be checked in afterward.
  AppointmentStatus.completed,
  // A completed appointment cannot enter the check-in state again.
];
// Ends the terminal check-in status array.

function isTerminalForCheckin(status: AppointmentStatus): boolean {
  // Reports whether an appointment status prohibits any check-in transition.
  return TERMINAL_CHECKIN_STATUSES.includes(status);
  // Checks membership in the terminal-status array.
}
// Ends the terminal check-in status helper.

// The guarded update makes a concurrent second check-in a no-op rather than a
// second transition. A zero count means another request already moved the row,
// so the current status is re-read and reported back to the caller.
async function transitionCheckinStatus(
  appointmentId: string,
  target: AppointmentStatus,
): Promise<{ updated: boolean; appointment: AppointmentWithRelations | null }> {
  // Atomically attempts a guarded status transition and reloads the row when blocked.
  const updated = await prisma.appointment.updateMany({
    // Updates all matching rows, although the unique appointment ID should yield at most one.
    where: {
      // Restricts the transition by appointment identity and eligible starting statuses.
      appointment_id: appointmentId,
      // Targets only the requested appointment.
      status: { in: CHECKIN_ELIGIBLE_STATUSES },
      // Prevents a second or invalid transition from an ineligible status.
    },
    data: { status: target },
    // Writes the requested check-in or no-show target status.
  });
  // Finishes the guarded database update.
  if (updated.count === 0) {
    // Branches when another request or state change won the update race.
    return { updated: false, appointment: await loadAppointment(appointmentId) };
    // Reports failure and returns the current persisted appointment for conflict messaging.
  }
  return { updated: true, appointment: await loadAppointment(appointmentId) };
  // Reports success and reloads the appointment so the response reflects persisted data.
}
// Ends the check-in status transition helper.

// The status and the queue ticket are saved together, so a failure leaves the visit confirmed.
// Returns false, changing nothing, when another request moved the visit first.
async function checkInAndQueue(appointment: AppointmentWithRelations, arrivedAt: Date): Promise<boolean> {
  const { appointment_id, doctor_id, patient_id, scheduled_datetime } = appointment;
  return prisma.$transaction(async (transaction) => {
    // The same lock walk-in registration takes, so two arrivals cannot get one queue number.
    await lockDoctorDay(transaction, doctor_id, scheduled_datetime);
    const { count } = await transaction.appointment.updateMany({
      where: { appointment_id, status: { in: CHECKIN_ELIGIBLE_STATUSES } },
      data: { status: AppointmentStatus.checked_in },
    });
    if (count === 0) return false;
    if (await transaction.queueTicket.findUnique({ where: { appointment_id } })) return true;

    const queueDate = queueDateFor(scheduled_datetime);
    const position = 1 + await transaction.queueTicket.count({ where: { doctor_id, queue_date: queueDate } });
    await transaction.queueTicket.create({
      data: {
        appointment_id,
        patient_id,
        doctor_id,
        queue_date: queueDate,
        queue_number: `B-${String(position).padStart(3, "0")}`,
        queue_status: "waiting",
        original_position: position,
        current_position: position,
        checkin_method: "manual",
        is_checkin_verified: false,
        arrived_at: arrivedAt,
      },
    });
    return true;
  });
}

function actorId(request: AuthenticatedRequest): string {
  // Returns the ID of the authenticated staff or patient responsible for an action.
  return request.auth!.staffId ?? request.auth!.patientId!;
  // Prefers staff identity and falls back to patient identity.
}
// Ends the actor-ID helper.

function overlaps(startA: Date, endA: Date, startB: Date, endB: Date): boolean {
  // Determines whether two half-open time intervals share any instant.
  return startA < endB && endA > startB;
  // Touching endpoints do not overlap, while positive interval intersection does.
}
// Ends the interval-overlap helper.


type DbClient = Prisma.TransactionClient | typeof prisma;
// Allows resolution helpers to use either a transaction client or the shared Prisma client.

async function resolveAppointmentType(
  client: DbClient,
  appointmentTypeId?: string,
) {
  // Resolves an active appointment type, preferring a client-selected ID or seeded default.
  if (appointmentTypeId) {
    // Branches when the caller supplied a specific appointment type.
    return client.appointmentType.findFirst({
      // Searches for an active row with the exact requested ID.
      where: { appointment_type_id: appointmentTypeId, is_active: true },
      // Excludes inactive types and unrelated IDs.
    });
    // Returns the requested active type or null.
  }
  const preferred = await client.appointmentType.findFirst({
    // Looks for the clinic's seeded default appointment type.
    where: { appointment_type_id: DEFAULT_APPOINTMENT_TYPE_ID, is_active: true },
    // Restricts fallback lookup to active types.
  });
  return preferred ?? client.appointmentType.findFirst({
    // Falls back to the first active appointment type when the seeded default is unavailable.
    where: { is_active: true },
    // Excludes inactive types.
    orderBy: { appointment_type: "asc" },
    // Chooses a stable alphabetical fallback.
  });
  // Returns the preferred, fallback, or null appointment type.
}
// Ends the appointment-type resolver.

async function resolveDoctor(client: DbClient, doctorId?: string) {
  // Resolves an active doctor, optionally honoring a caller-selected doctor.
  if (doctorId) {
    // Branches when the caller supplied a specific doctor.
    return client.doctor.findFirst({
      // Searches for an active doctor row with the exact doctor ID.
      where: { doctor_id: doctorId, deleted_at: null },
      // Excludes deleted and unrelated doctors.
      select: doctorSelection,
      // Returns only the selected doctor fields.
    });
    // Returns the requested active doctor or null.
  }
  const preferred = await client.doctor.findFirst({
    // Looks for the clinic's seeded default doctor.
    where: { doctor_id: DEFAULT_DOCTOR_ID, deleted_at: null },
    // Restricts fallback lookup to active doctors.
    select: doctorSelection,
    // Keeps the doctor response shape consistent.
  });
  return preferred ?? client.doctor.findFirst({
    // Falls back to the earliest active doctor when the seeded default is unavailable.
    where: { deleted_at: null },
    // Excludes deleted doctors.
    orderBy: { created_at: "asc" },
    // Uses creation order as a deterministic fallback.
    select: doctorSelection,
    // Returns only identifier and display name.
  });
  // Returns the preferred, fallback, or null doctor.
}
// Ends the doctor resolver.

type ConflictResult =
  | { kind: "occupied" }
  | { kind: "block" }
  | { kind: "ok" };

// Checks the requested slot against existing appointments and active time blocks
// inside a transaction. `excludeAppointmentId` lets a reschedule keep its own
// current slot's neighbourhood without self-colliding.
async function assertNoConflict(
  client: Prisma.TransactionClient,
  doctorId: string,
  scheduled: Date,
  durationMinutes: number,
  excludeAppointmentId?: string,
): Promise<ConflictResult> {
  // Checks all appointment and time-block conflicts for the proposed slot inside the caller's transaction.
  const scheduledEnd = addMinutes(scheduled, durationMinutes);
  // Calculates the proposed interval's exclusive end time.
  const dayStart = startOfLocalDay(scheduled);
  // Gets the clinic-local day start for limiting database candidates.
  const dayEnd = addMinutes(dayStart, 24 * 60);
  // Gets the start of the following local day as the exclusive upper boundary.

  const overlapCandidates = await client.appointment.findMany({
    // Loads potentially conflicting appointments from the proposed doctor's same clinic day.
    where: {
      // Defines candidate filters for active appointments.
      doctor_id: doctorId,
      // Matches only appointments assigned to the proposed doctor.
      scheduled_datetime: { gte: dayStart, lt: dayEnd },
      // Limits candidates to the proposed local day.
      status: {
        // Excludes terminal appointments that no longer occupy a slot.
        in: [
          // Lists all statuses that remain slot occupants.
          AppointmentStatus.pending,
          // Pending appointments still reserve their slot.
          AppointmentStatus.confirmed,
          // Confirmed appointments reserve their slot.
          AppointmentStatus.checked_in,
          // Checked-in appointments continue to occupy their slot.
        ],
        // Ends the active-status list.
      },
      // Ends the appointment status filter.
      ...(excludeAppointmentId
        ? { appointment_id: { not: excludeAppointmentId } }
        : {}),
      // Excludes the current appointment only during rescheduling.
    },
    include: { appointment_type: true },
    // Loads each candidate's duration through its appointment type.
  });
  // Completes the candidate appointment query.

  const occupied = overlapCandidates.some((appointment) => {
    // Tests every candidate interval against the proposed interval.
    const appointmentEnd = addMinutes(
      // Calculates the candidate's exclusive end timestamp.
      appointment.scheduled_datetime,
      // Starts from the candidate's scheduled time.
      appointment.appointment_type.default_duration_minutes,
      // Adds the candidate's configured service duration.
    );
    // Completes candidate-end calculation.
    return overlaps(scheduled, scheduledEnd, appointment.scheduled_datetime, appointmentEnd);
    // Returns true if the proposed and candidate intervals overlap.
  });
  // Completes the candidate-overlap calculation.
  if (occupied) return { kind: "occupied" };
  // Reports an appointment conflict before checking time blocks.

  const block = await client.timeBlock.findFirst({
    // Searches for an active time block that intersects the proposed slot.
    where: {
      // Defines block conflict filters.
      doctor_id: doctorId,
      // Matches blocks belonging to the proposed doctor.
      deleted_at: null,
      // Excludes released soft-deleted blocks.
      start_datetime: { lt: scheduledEnd },
      // Finds blocks that begin before the proposed slot ends.
      end_datetime: { gt: scheduled },
      // Finds blocks that end after the proposed slot begins.
    },
    // Ends the time-block conflict filter.
  });
  // Completes the time-block lookup.
  if (block) return { kind: "block" };
  // Reports a conflict with a clinic time block.

  return { kind: "ok" };
  // Reports that neither appointments nor time blocks occupy the slot.
}
// Ends the conflict-check helper.

// PATCH /appointments/:id/reschedule body
const rescheduleSchema = z.object({
  // Validates the body for appointment rescheduling.
  scheduled_datetime: z.coerce.date(),
  // Coerces the proposed new date/time into a JavaScript Date.
  reason: z.string().trim().min(1).max(500).optional(),
  // Accepts an optional trimmed reason with a maximum of 500 characters.
});
// Ends the reschedule request schema.

// PATCH /appointments/:id/cancel body
const cancelSchema = z.object({
  // Validates the body for appointment cancellation.
  cancellation_reason_id: z.string().uuid(),
  // Requires a valid UUID identifying an active non-system cancellation reason.
});
// Ends the cancellation request schema.

type BookingRefusal = "start_hours" | "hours" | "grid" | "past" | "patient" | "doctor" | "type" | "occupied" | "block";
type BookingResult = { kind: "created"; appointment: AppointmentWithRelations } | { kind: BookingRefusal };

/**
 * Every F-04 booking rule, shared by patient bookings, staff bookings (F-18) and follow-ups (F-16): PM window,
 * slot grid, future time, active doctor and service, patient not suspended, no overlap, no active time block.
 */
async function createBooking(input: {
  patientId: string;
  scheduled: Date;
  doctorId?: string;
  appointmentTypeId?: string;
  parentAppointmentId?: string;
}): Promise<BookingResult> {
  const local = localDateParts(input.scheduled);
  const minutes = local.hour * 60 + local.minute;
  if (minutes < PM_START_MINUTES || minutes >= PM_END_MINUTES) return { kind: "start_hours" };
  if (minutes % SLOT_INTERVAL_MINUTES !== 0) return { kind: "grid" };
  if (input.scheduled <= clinicNow()) return { kind: "past" };

  return prisma.$transaction(async (transaction): Promise<BookingResult> => {
    const [appointmentType, doctor] = await Promise.all([
      resolveAppointmentType(transaction, input.appointmentTypeId),
      resolveDoctor(transaction, input.doctorId),
    ]);
    if (!doctor) return { kind: "doctor" };
    if (!appointmentType) return { kind: "type" };

    // Serializes all writes for this doctor and local clinic day.
    await lockDoctorDay(transaction, doctor.doctor_id, input.scheduled);
    // Refuses a doctor deleted since it was resolved, and blocks a delete until this booking commits.
    if (!(await lockActiveDoctor(transaction, doctor.doctor_id))) return { kind: "doctor" };
    if (!(await holdPatient(transaction, input.patientId))) return { kind: "patient" };
    const patient = await transaction.patient.findUnique({ where: { patient_id: input.patientId } });
    if (!patient || patient.account_status === "suspended") return { kind: "patient" };

    const slotValidation = validatePmSlot(input.scheduled, appointmentType.default_duration_minutes, clinicNow());
    if (slotValidation) return { kind: slotValidation.kind };
    const conflict = await assertNoConflict(
      transaction,
      doctor.doctor_id,
      input.scheduled,
      appointmentType.default_duration_minutes,
    );
    if (conflict.kind !== "ok") return { kind: conflict.kind };

    const appointment = await transaction.appointment.create({
      data: {
        patient_id: input.patientId,
        appointment_type_id: appointmentType.appointment_type_id,
        doctor_id: doctor.doctor_id,
        scheduled_datetime: input.scheduled,
        booking_channel: "online",
        status: AppointmentStatus.confirmed,
        ...(input.parentAppointmentId
          ? { is_follow_up: true, parent_appointment_id: input.parentAppointmentId }
          : {}),
      },
      include: appointmentInclude,
    });
    return { kind: "created", appointment };
  });
}

const bookingRefusals: Record<BookingRefusal, [number, string]> = {
  start_hours: [409, "Scheduled time must be within PM hours"],
  hours: [409, "Appointment would end outside PM hours"],
  grid: [400, "Scheduled time must use the 30-minute slot grid"],
  past: [400, "Scheduled time must be in the future"],
  patient: [403, "Patient account is unavailable"],
  doctor: [404, "Doctor not found"],
  type: [404, "Appointment type not found"],
  occupied: [409, "Time slot is already taken"],
  block: [409, "Time slot overlaps an active time block"],
};

function sendBookingRefusal(kind: BookingRefusal, response: Response): void {
  const [status, error] = bookingRefusals[kind];
  response.status(status).json({ error });
}

const WEEKEND_REFUSAL = "Appointments cannot be booked on weekends";

// F-16 follow-up body: the patient comes from the visit, so only the slot can be chosen.
const followUpSchema = z.object({
  appointment_type_id: z.string().uuid().optional(),
  doctor_id: z.string().uuid().optional(),
  scheduled_datetime: z.coerce.date(),
});

export function createAppointmentsRouter(): Router {
  // Creates the Express router containing all appointment workflows.
  const router = Router();
  // Instantiates an isolated router to mount beneath /api/appointments.

  router.get("/availability", requireAuth(), async (request: AuthenticatedRequest, response) => {
    // Returns all currently available PM slots for a date, doctor, and appointment type.
    const date = typeof request.query.date === "string" ? request.query.date : undefined;
    // Reads the optional date query parameter and keeps only string values.
    const doctorId = typeof request.query.doctor_id === "string"
      // Reads the optional doctor filter and keeps only string values.
      ? request.query.doctor_id
      // Uses the supplied doctor UUID when present.
      : undefined;
      // Uses no doctor filter when the parameter is absent or not a string.
    const appointmentTypeId = typeof request.query.appointment_type_id === "string"
      // Reads the optional appointment-type filter and keeps only string values.
      ? request.query.appointment_type_id
      // Uses the supplied appointment-type UUID when present.
      : undefined;
      // Uses no type filter when the parameter is absent or not a string.
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      // Requires a date in strict YYYY-MM-DD format.
      response.status(400).json({ error: "date is required" });
      // Returns HTTP 400 for a missing or malformed date.
      return;
      // Stops availability processing.
    }
    if ((doctorId && !z.string().uuid().safeParse(doctorId).success) ||
      // Checks the optional doctor UUID if the parameter was supplied.
        (appointmentTypeId && !z.string().uuid().safeParse(appointmentTypeId).success)) {
      // Checks the optional appointment-type UUID if the parameter was supplied.
      response.status(400).json({ error: "Invalid doctor or appointment type" });
      // Returns HTTP 400 when either optional UUID is malformed.
      return;
      // Stops availability processing.
    }
    // Set when moving a visit: it keeps its own doctor and service, even one no longer offered (FR-SVC-04).
    const appointmentId = request.query.appointment_id;
    if (appointmentId !== undefined && !z.string().uuid().safeParse(appointmentId).success) {
      response.status(400).json({ error: "Invalid appointment id" });
      return;
    }

    try {
      // Runs all availability lookups inside a controlled error handler.
      const [year, month, day] = date.split("-").map(Number);
      // Parses the validated date components into numbers.
      const moving = appointmentId ? await loadAppointment(appointmentId as string) : null;
      if (appointmentId && !moving) {
        response.status(404).json({ error: "Appointment not found" });
        return;
      }
      if (moving && request.auth!.actorType === "patient" && moving.patient_id !== request.auth!.patientId) {
        response.status(403).json({ error: "Cannot reschedule another appointment" });
        return;
      }
      const [appointmentType, doctor] = await Promise.all([
        // Resolves the appointment type and doctor concurrently.
        moving ? moving.appointment_type : resolveAppointmentType(prisma, appointmentTypeId),
        // Uses the requested type or the server's default/fallback type.
        resolveDoctor(prisma, moving?.doctor_id ?? doctorId),
        // Uses the requested doctor or the server's default/fallback doctor.
      ]);
      // Finishes both resolution queries.
      if (!appointmentType) {
        // Branches when no active appointment type can be resolved.
        response.status(404).json({ error: "Appointment type not found" });
        // Returns HTTP 404 for a missing appointment type.
        return;
        // Stops availability processing.
      }
      if (!doctor) {
        response.status(404).json({ error: "Clinic doctor resource is not configured" });
        return;
      }

      const dayStart = utcFromLocalDate(year, month, day, 0, 0);
      const dayEnd = addMinutes(dayStart, 24 * 60);
      const [blocks, appointments] = await Promise.all([
        prisma.timeBlock.findMany({
          where: {
            doctor_id: doctor.doctor_id,
            deleted_at: null,
            start_datetime: { lt: dayEnd },
            end_datetime: { gt: dayStart },
          },
        }),
        prisma.appointment.findMany({
          where: {
            doctor_id: doctor.doctor_id,
            scheduled_datetime: { gte: dayStart, lt: dayEnd },
            status: { in: [
              AppointmentStatus.pending,
              AppointmentStatus.confirmed,
              AppointmentStatus.checked_in,
            ] },
          },
          include: { appointment_type: true },
        }),
      ]);

      // FR-BOOK-12: patients are offered nothing at the weekend; staff still see the day.
      if (request.auth!.actorType === "patient" && isWeekend(dayStart)) {
        response.json({ slots: [], appointment_type: appointmentType, doctor });
        return;
      }

      const now = clinicNow();
      const slots: Array<{ scheduled_datetime: string }> = [];
      for (
        let startMinutes = PM_START_MINUTES;
        startMinutes + appointmentType.default_duration_minutes <= PM_END_MINUTES;
        startMinutes += SLOT_INTERVAL_MINUTES
      ) {
        const hour = Math.floor(startMinutes / 60);
        const minute = startMinutes % 60;
        const slotStart = utcFromLocalDate(year, month, day, hour, minute);
        // Elapsed slots (already started in Asia/Kuala_Lumpur) are never bookable.
        if (slotStart <= now) continue;
        const slotEnd = addMinutes(slotStart, appointmentType.default_duration_minutes);
        const blocked = blocks.some((block) => overlaps(slotStart, slotEnd, block.start_datetime, block.end_datetime));
        const occupied = appointments.some((appointment) => {
          const appointmentEnd = addMinutes(
            appointment.scheduled_datetime,
            appointment.appointment_type.default_duration_minutes,
          );
          return overlaps(slotStart, slotEnd, appointment.scheduled_datetime, appointmentEnd);
        });
        if (!blocked && !occupied) {
          slots.push({ scheduled_datetime: slotStart.toISOString() });
        }
      }
      response.json({ slots, appointment_type: appointmentType, doctor });
    } catch (error) {
      console.error("Availability query failed", error);
      response.status(500).json({ error: "Unable to query availability" });
    }
  });

  // F-18: one clinic day's PM grid for every active doctor (admin only).
  router.get("/schedule", requireAuth([StaffRole.admin]), async (request, response) => {
    const date = typeof request.query.date === "string" ? request.query.date : "";
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    const [year, month, day] = match ? match.slice(1).map(Number) : [0, 0, 0];
    const calendar = new Date(Date.UTC(year, month - 1, day));
    if (
      !match ||
      calendar.getUTCFullYear() !== year ||
      calendar.getUTCMonth() !== month - 1 ||
      calendar.getUTCDate() !== day
    ) {
      response.status(400).json({ error: "Invalid date" });
      return;
    }

    try {
      const dayStart = utcFromLocalDate(year, month, day, 0, 0);
      const dayEnd = addMinutes(dayStart, 24 * 60);
      const windowStart = utcFromLocalDate(year, month, day, 12, 0);
      const windowEnd = utcFromLocalDate(year, month, day, 17, 0);
      const [doctors, appointments, blocks] = await Promise.all([
        prisma.doctor.findMany({ where: { deleted_at: null }, select: doctorSelection }),
        prisma.appointment.findMany({
          where: {
            scheduled_datetime: { gte: dayStart, lt: dayEnd },
            status: { not: AppointmentStatus.cancelled },
            doctor: { deleted_at: null },
          },
          select: {
            appointment_id: true,
            doctor_id: true,
            scheduled_datetime: true,
            status: true,
            // F-16: follow-ups show their tag and the visit they continue.
            is_follow_up: true,
            parent_appointment: { select: { appointment_id: true, scheduled_datetime: true } },
            appointment_type: {
              select: { appointment_type_id: true, appointment_type: true, default_duration_minutes: true },
            },
            patient: { select: { patient_id: true, full_name: true, email: true, phone_number: true } },
          },
          orderBy: { scheduled_datetime: "asc" },
        }),
        prisma.timeBlock.findMany({
          where: {
            deleted_at: null,
            start_datetime: { lt: windowEnd },
            end_datetime: { gt: windowStart },
          },
          select: {
            block_id: true,
            doctor_id: true,
            start_datetime: true,
            end_datetime: true,
            block_reason: true,
            notes: true,
          },
          orderBy: { start_datetime: "asc" },
        }),
      ]);

      const now = clinicNow();
      const today = localDateParts(now);
      const isToday = today.year === year && today.month === month && today.day === day;
      // Away means time off covers this moment, which may be outside the PM window (decision 2).
      const awayDoctorIds = new Set(isToday
        ? (await prisma.timeBlock.findMany({
          where: { deleted_at: null, start_datetime: { lte: now }, end_datetime: { gt: now } },
          select: { doctor_id: true },
        })).map((block) => block.doctor_id)
        : []);
      const sorted = [...doctors].sort((a, b) =>
        a.full_name.localeCompare(b.full_name, undefined, { sensitivity: "base" }));

      response.setHeader("Cache-Control", "no-store");
      response.json({
        date,
        window: { start: windowStart.toISOString(), end: windowEnd.toISOString() },
        doctors: sorted.map((doctor) => {
          const doctorBlocks = blocks.filter((block) => block.doctor_id === doctor.doctor_id);
          return {
            doctor_id: doctor.doctor_id,
            full_name: doctor.full_name,
            status: isToday ? (awayDoctorIds.has(doctor.doctor_id) ? "away" : "available") : null,
            appointments: appointments
              .filter((appointment) => appointment.doctor_id === doctor.doctor_id)
              .map(({ doctor_id: _doctorId, appointment_type, parent_appointment, ...appointment }) => ({
                ...appointment,
                parent: parent_appointment,
                end_datetime: addMinutes(
                  appointment.scheduled_datetime,
                  appointment_type.default_duration_minutes,
                ),
                appointment_type: {
                  appointment_type_id: appointment_type.appointment_type_id,
                  appointment_type: appointment_type.appointment_type,
                },
              })),
            blocks: doctorBlocks.map(({ doctor_id: _doctorId, ...block }) => block),
          };
        }),
      });
    } catch (error) {
      console.error("Schedule query failed", error);
      response.status(500).json({ error: "Unable to load the schedule" });
    }
  });

  router.get("/", requireAuth(), async (request: AuthenticatedRequest, response) => {
    // Lists appointments owned by a patient or filtered/searchable appointments for clinic staff.
    const date = typeof request.query.date === "string" ? request.query.date : undefined;
    const doctorId = typeof request.query.doctor_id === "string"
      ? request.query.doctor_id
      : undefined;
    try {
      let where: Prisma.AppointmentWhereInput = {};
      if (request.auth!.actorType === "patient") {
        where.patient_id = request.auth!.patientId!;
      } else {
        if (date) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            response.status(400).json({ error: "Invalid date" });
            return;
          }
          const [year, month, day] = date.split("-").map(Number);
          where.scheduled_datetime = {
            gte: utcFromLocalDate(year, month, day, 0, 0),
            lt: addMinutes(utcFromLocalDate(year, month, day, 0, 0), 24 * 60),
          };
        }
        if (doctorId) {
          if (!z.string().uuid().safeParse(doctorId).success) {
            response.status(400).json({ error: "Invalid doctor_id" });
            return;
          }
          where.doctor_id = doctorId;
        }
      }
      const appointments = await prisma.appointment.findMany({
        where,
        include: { appointment_type: true, doctor: { select: doctorSelection }, patient: patientWithoutHash },
        orderBy: { scheduled_datetime: "asc" },
      });
      // `now` lets the patient pages follow the clock that decides check-in.
      response.json({ appointments, now: clinicNow().toISOString() });
    } catch (error) {
      console.error("Appointment listing failed", error);
      response.status(500).json({ error: "Unable to list appointments" });
    }
  });

  router.post("/", requireAuth(), async (request: AuthenticatedRequest, response) => {
    // Creates a confirmed appointment after validating ownership, PM hours, duration, and conflicts.
    const input = parse(bookingSchema, request.body, response);
    // Parses and validates the booking body before any database operations.
    if (!input) return;
    // Stops booking when validation fails.

    let patientId = request.auth!.patientId;
    // Starts with the authenticated patient ID when the actor is a patient.
    if (request.auth!.actorType === "staff") {
      // Staff-assisted bookings require the target patient to be supplied explicitly.
      patientId = input.patient_id;
      // Uses the staff-provided patient UUID as the booking owner.
      if (!patientId) {
        // Rejects staff booking when no target patient is identified.
        response.status(400).json({ error: "patient_id is required for staff bookings" });
        // Returns HTTP 400 for missing patient ownership.
        return;
        // Stops staff booking processing.
      }
    } else if (input.patient_id && input.patient_id !== patientId) {
      // Prevents a patient actor from supplying another patient's ID.
      response.status(403).json({ error: "Cannot book for another patient" });
      // Returns HTTP 403 for cross-patient booking.
      return;
      // Stops patient booking processing.
    }
    if (!patientId) {
      // Rejects authenticated actors that cannot resolve to a patient account.
      response.status(403).json({ error: "Patient actor required" });
      // Returns HTTP 403 because only a patient or authorized staff booking can proceed.
      return;
      // Stops the route after ownership validation.
    }
    if (request.auth!.actorType === "patient" && isWeekend(input.scheduled_datetime)) {
      response.status(409).json({ error: WEEKEND_REFUSAL });
      return;
    }

    try {
      const result = await createBooking({
        patientId,
        scheduled: input.scheduled_datetime,
        doctorId: input.doctor_id,
        appointmentTypeId: input.appointment_type_id,
      });
      if (result.kind !== "created") {
        sendBookingRefusal(result.kind, response);
        return;
      }
      await recordAudit(
        actorFrom(request),
        "appointment.book",
        "POST",
        "/appointments",
        request.auth!.actorType === "staff"
          // FR-SBOOK-08: a booking made for a patient records whose it is.
          ? { appointment_id: result.appointment.appointment_id, patient_id: patientId, on_behalf: true }
          : { appointment_id: result.appointment.appointment_id },
      );
      // FR-NOTIF-01/06, FR-SBOOK-07: one confirmation, after commit, never holding up the response.
      sendBookingConfirmation(result.appointment);
      response.status(201).json({ appointment: result.appointment });
    } catch (error) {
      console.error("Appointment booking failed", error);
      response.status(500).json({ error: "Unable to create appointment" });
    }
  });

  // F-16: an admin books the next visit of a completed one, linked to it. Chains may be any depth.
  router.post("/:id/follow-up", requireAuth([StaffRole.admin]), async (request: AuthenticatedRequest, response) => {
    const parentId = typeof request.params.id === "string" ? request.params.id : "";
    if (!z.string().uuid().safeParse(parentId).success) {
      response.status(400).json({ error: "Invalid appointment id" });
      return;
    }
    const input = parse(followUpSchema, request.body, response);
    if (!input) return;

    try {
      const parent = await prisma.appointment.findUnique({
        where: { appointment_id: parentId },
        select: { appointment_id: true, patient_id: true, doctor_id: true, status: true },
      });
      if (!parent) {
        response.status(404).json({ error: "Appointment not found" });
        return;
      }
      if (parent.status !== AppointmentStatus.completed) {
        response.status(409).json({ error: "Only a completed visit can have a follow-up" });
        return;
      }
      const result = await createBooking({
        patientId: parent.patient_id,
        scheduled: input.scheduled_datetime,
        // The same doctor by default; refused if they have since been removed and no other was chosen.
        doctorId: input.doctor_id ?? parent.doctor_id,
        appointmentTypeId: input.appointment_type_id,
        parentAppointmentId: parent.appointment_id,
      });
      if (result.kind !== "created") {
        sendBookingRefusal(result.kind, response);
        return;
      }
      await recordAudit(actorFrom(request), "appointment.follow_up", "POST", `/appointments/${parentId}/follow-up`, {
        appointment_id: result.appointment.appointment_id,
        parent_appointment_id: parent.appointment_id,
        patient_id: parent.patient_id,
        on_behalf: true,
      });
      // FR-FUP-06: a follow-up is confirmed like any booking.
      sendBookingConfirmation(result.appointment);
      response.status(201).json({ appointment: result.appointment });
    } catch (error) {
      console.error("Follow-up booking failed", error);
      response.status(500).json({ error: "Unable to create follow-up" });
    }
  });

  router.post("/:id/checkin", requireAuth(), async (request: AuthenticatedRequest, response) => {
    // Checks in an appointment when the actor owns it or is staff and the time window is valid.
    const appointmentId = typeof request.params.id === "string" ? request.params.id : "";
    // Reads the appointment UUID from the route or uses an empty string for validation.
    if (!z.string().uuid().safeParse(appointmentId).success) {
      // Rejects malformed appointment IDs before database lookup.
      response.status(400).json({ error: "Invalid appointment id" });
      // Returns HTTP 400 for an invalid route parameter.
      return;
      // Stops check-in processing.
    }

    try {
      // Contains appointment lookup, ownership, status, timing, and audit operations.
      const appointment = await loadAppointment(appointmentId);
      // Loads the appointment and its relations for authorization and status checks.
      if (!appointment) {
        // Branches when no appointment exists for the supplied ID.
        response.status(404).json({ error: "Appointment not found" });
        // Returns HTTP 404 for unknown appointments.
        return;
        // Stops check-in processing.
      }
      if (!isCheckinActorAllowed(request, appointment)) {
        response.status(403).json({ error: "Cannot check in for another appointment" });
        return;
      }
      if (appointment.status === AppointmentStatus.checked_in) {
        response.status(409).json({ error: "Appointment is already checked in", appointment });
        return;
      }
      if (isTerminalForCheckin(appointment.status)) {
        response.status(409).json({
          error: `Appointment cannot be checked in from status ${appointment.status}`,
          appointment,
        });
        return;
      }

      const now = clinicNow();
      const scheduled = appointment.scheduled_datetime;

      if (now > checkinWindowEnd(scheduled)) {
        // Missing the window marks the appointment as a no-show and prompts a reschedule.
        const result = await transitionCheckinStatus(appointmentId, AppointmentStatus.no_show);
        if (!result.updated) {
          response.status(409).json({
            error: `Appointment cannot be checked in from status ${result.appointment?.status ?? "unknown"}`,
            appointment: result.appointment,
          });
          return;
        }
        await recordAudit(
          actorFrom(request),
          "appointment.no_show",
          "POST",
          `/appointments/${appointmentId}/checkin`,
          { appointment_id: appointmentId, outcome: "no_show" },
        );
        response.status(409).json({
          error: "Check-in window has passed",
          appointment: result.appointment,
          reschedule_required: true,
        });
        return;
      }

      if (now < checkinWindowStart(scheduled)) {
        response.status(409).json({
          error: `Check-in opens ${CHECKIN_OPENS_BEFORE_MINUTES} minutes before the scheduled time`,
          appointment,
        });
        return;
      }

      const checkedIn = await checkInAndQueue(appointment, now);
      const current = await loadAppointment(appointmentId);
      if (!checkedIn) {
        response.status(409).json({
          error: `Appointment cannot be checked in from status ${current?.status ?? "unknown"}`,
          appointment: current,
        });
        return;
      }
      await recordAudit(
        actorFrom(request),
        "appointment.checkin",
        "POST",
        `/appointments/${appointmentId}/checkin`,
        { appointment_id: appointmentId, outcome: "checked_in" },
      );
      response.status(200).json({ appointment: current });
    } catch (error) {
      console.error("Appointment check-in failed", error);
      response.status(500).json({ error: "Unable to check in appointment" });
    }
  });

  router.get("/policy-limits", requireAuth(), async (request: AuthenticatedRequest, response) => {
    // Reports the rolling reschedule budget and remaining allowance for the current actor or selected patient.
    let patientId: string;
    if (request.auth!.actorType === "patient") {
      patientId = request.auth!.patientId!;
    } else {
      const queryPatientId =
        typeof request.query.patient_id === "string" ? request.query.patient_id : undefined;
      if (!queryPatientId || !z.string().uuid().safeParse(queryPatientId).success) {
        response.status(400).json({ error: "patient_id is required" });
        return;
      }
      patientId = queryPatientId;
    }

    try {
      const now = clinicNow();
      const windowStart = rescheduleWindowStart(now);
      const used = await prisma.rescheduleLog.count({
        where: {
          patient_id: patientId,
          rescheduled_at: { gt: windowStart },
        },
      });
      response.json({
        limit: RESCHEDULE_LIMIT,
        window_days: RESCHEDULE_WINDOW_DAYS,
        used,
        remaining: remainingReschedules(used),
        window_start: windowStart.toISOString(),
        evaluated_at: now.toISOString(),
      });
    } catch (error) {
      console.error("Policy limits query failed", error);
      response.status(500).json({ error: "Unable to query policy limits" });
    }
  });

  router.patch("/:id/reschedule", requireAuth(), async (request: AuthenticatedRequest, response) => {
    // Moves an eligible appointment to a new PM slot while enforcing the reschedule limit and conflicts.
    const appointmentId = typeof request.params.id === "string" ? request.params.id : "";
    // Reads the route appointment ID or uses an empty string for validation.
    if (!z.string().uuid().safeParse(appointmentId).success) {
      // Rejects malformed UUID values before any database operation.
      response.status(400).json({ error: "Invalid appointment id" });
      // Returns HTTP 400 for invalid route syntax.
      return;
      // Stops rescheduling processing.
    }
    const input = parse(rescheduleSchema, request.body, response);
    // Validates the proposed datetime and optional reschedule reason.
    if (!input) return;
    // Stops when the reschedule body is invalid.

    try {
      // Contains ownership, eligibility, policy, conflict, and update operations.
      const appointment = await loadAppointment(appointmentId);
      // Loads the current appointment and relations for policy decisions.
      if (!appointment) {
        response.status(404).json({ error: "Appointment not found" });
        return;
      }
      if (request.auth!.actorType === "patient" && appointment.patient_id !== request.auth!.patientId) {
        response.status(403).json({ error: "Cannot reschedule another appointment" });
        return;
      }
      if (
        appointment.status === AppointmentStatus.cancelled ||
        appointment.status === AppointmentStatus.completed ||
        appointment.status === AppointmentStatus.no_show ||
        appointment.status === AppointmentStatus.checked_in
      ) {
        response.status(409).json({
          error: `Appointment cannot be rescheduled from status ${appointment.status}`,
          appointment,
        });
        return;
      }
      // FR-BOOK-12: a patient cannot reach a weekend by moving a weekday visit either.
      if (request.auth!.actorType === "patient" && isWeekend(input.scheduled_datetime)) {
        response.status(409).json({ error: WEEKEND_REFUSAL });
        return;
      }

      const now = clinicNow();
      const windowStart = rescheduleWindowStart(now);
      const result = await prisma.$transaction(async (transaction) => {
        await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`reschedule:${appointment.patient_id}`}))`;
        const used = await transaction.rescheduleLog.count({
          where: {
            patient_id: appointment.patient_id,
            rescheduled_at: { gt: windowStart },
          },
        });
        if (isRescheduleBudgetExhausted(used)) {
          if (!(await holdPatient(transaction, appointment.patient_id))) return { kind: "erased" as const };
          await transaction.suspensionRecord.create({
            data: {
              patient_id: appointment.patient_id,
              flagging_reason: "BR-02 reschedule limit exceeded",
              triggered_by: "system",
              outcome: "pending",
            },
          });
          await transaction.patient.update({
            where: { patient_id: appointment.patient_id },
            data: {
              account_status: "flagged",
              suspension_reason: "BR-02 reschedule limit exceeded",
            },
          });
          return { kind: "exhausted" as const, used };
        }

        await lockDoctorDay(transaction, appointment.doctor_id, input.scheduled_datetime);
        if (!(await holdPatient(transaction, appointment.patient_id))) return { kind: "erased" as const };
        if (!(await lockActiveDoctor(transaction, appointment.doctor_id))) return { kind: "doctor" as const };

        const slotValidation = validatePmSlot(
          input.scheduled_datetime,
          appointment.appointment_type.default_duration_minutes,
          now,
        );
        if (slotValidation) return { kind: slotValidation.kind };

        const conflict = await assertNoConflict(
          transaction,
          appointment.doctor_id,
          input.scheduled_datetime,
          appointment.appointment_type.default_duration_minutes,
          appointment.appointment_id,
        );
        if (conflict.kind !== "ok") return { kind: conflict.kind };

        const oldScheduled = appointment.scheduled_datetime;
        const updated = await transaction.appointment.update({
          where: { appointment_id: appointmentId },
          // FR-NOTIF-07: a moved visit is reminded again for its new day, never for the old one.
          data: { scheduled_datetime: input.scheduled_datetime, reminder_sent_at: null },
          include: { appointment_type: true, doctor: { select: doctorSelection }, patient: patientWithoutHash },
        });
        await transaction.rescheduleLog.create({
          data: {
            appointment_id: appointmentId,
            patient_id: appointment.patient_id,
            old_scheduled_datetime: oldScheduled,
            new_scheduled_datetime: input.scheduled_datetime,
            reason: input.reason ?? "Patient requested reschedule",
            // The clinic clock, the same one the BR-02 window is measured on.
            rescheduled_at: now,
          },
        });
        return {
          kind: "ok" as const,
          appointment: updated,
          used: used + 1,
        };
      });

      if (result.kind === "exhausted") {
        // BR-02: the flag is the system's decision; the reschedule's actor is kept in details.
        await recordAudit(
          SYSTEM_ACTOR,
          "account.system_flag",
          "PATCH",
          `/appointments/${appointmentId}/reschedule`,
          {
            appointment_id: appointmentId,
            patient_id: appointment.patient_id,
            triggered_by: actorId(request),
            outcome: "flagged",
            reschedules_used: result.used,
          },
        );
        response.status(409).json({
          error: "Reschedule limit reached",
          flagged: true,
          reschedules_used: result.used,
          limit: RESCHEDULE_LIMIT,
        });
        return;
      }
      if (result.kind === "erased") {
        response.status(409).json({ error: "Appointment cannot be rescheduled from status cancelled" });
        return;
      }
      if (result.kind === "doctor") {
        response.status(409).json({ error: "The assigned doctor is no longer available" });
        return;
      }
      if (result.kind === "hours") {
        response.status(409).json({ error: "Scheduled time must be within PM hours" });
        return;
      }
      if (result.kind === "grid") {
        response.status(400).json({ error: "Scheduled time must use the 30-minute slot grid" });
        return;
      }
      if (result.kind === "past") {
        response.status(400).json({ error: "Scheduled time must be in the future" });
        return;
      }
      if (result.kind === "occupied") {
        response.status(409).json({ error: "Time slot is already taken" });
        return;
      }
      if (result.kind === "block") {
        response.status(409).json({ error: "Time slot overlaps an active time block" });
        return;
      }

      await recordAudit(
        actorFrom(request),
        "appointment.reschedule",
        "PATCH",
        `/appointments/${appointmentId}/reschedule`,
        {
          appointment_id: appointmentId,
          old_scheduled_datetime: appointment.scheduled_datetime.toISOString(),
          new_scheduled_datetime: input.scheduled_datetime.toISOString(),
          outcome: "rescheduled",
        },
      );
      response.status(200).json({
        appointment: result.appointment,
        reschedules_used: result.used,
        reschedules_remaining: remainingReschedules(result.used!),
      });
    } catch (error) {
      console.error("Appointment reschedule failed", error);
      response.status(500).json({ error: "Unable to reschedule appointment" });
    }
  });

  router.patch("/:id/cancel", requireAuth(), async (request: AuthenticatedRequest, response) => {
    // Cancels an eligible appointment and records who/why/which cancellation path was used.
    const appointmentId = typeof request.params.id === "string" ? request.params.id : "";
    // Reads the route ID or substitutes an empty string for UUID validation.
    if (!z.string().uuid().safeParse(appointmentId).success) {
      // Rejects malformed appointment IDs.
      response.status(400).json({ error: "Invalid appointment id" });
      // Returns HTTP 400 for invalid route syntax.
      return;
      // Stops cancellation processing.
    }
    const input = parse(cancelSchema, request.body, response);
    // Validates the required cancellation reason UUID.
    if (!input) return;
    // Stops if the cancellation body is invalid.

    try {
      // Contains ownership checks, reason lookup, status update, audit, and response handling.
      const appointment = await loadAppointment(appointmentId);
      // Loads the appointment and its related records before cancellation.
      if (!appointment) {
        response.status(404).json({ error: "Appointment not found" });
        return;
      }
      if (request.auth!.actorType === "patient" && appointment.patient_id !== request.auth!.patientId) {
        response.status(403).json({ error: "Cannot cancel another appointment" });
        return;
      }
      // A missed visit stays a no-show (OQ-24, 2026-12-23): it can no longer be cancelled (OQ-25 reversed).
      if (
        appointment.status === AppointmentStatus.cancelled ||
        appointment.status === AppointmentStatus.completed ||
        appointment.status === AppointmentStatus.checked_in ||
        appointment.status === AppointmentStatus.no_show
      ) {
        response.status(409).json({
          error: `Appointment is already ${appointment.status.replace("_", " ")}`,
          appointment,
        });
        return;
      }

      const reason = await prisma.cancellationReason.findFirst({
        where: {
          reason_id: input.cancellation_reason_id,
          is_active: true,
          is_system: false,
        },
      });
      if (!reason) {
        response.status(404).json({ error: "Cancellation reason not found" });
        return;
      }

      // Conditional on the status read above, so a check-in made meanwhile is not overwritten.
      const { count } = await prisma.appointment.updateMany({
        where: { appointment_id: appointmentId, status: appointment.status },
        data: {
          status: AppointmentStatus.cancelled,
          cancellation_reason_id: input.cancellation_reason_id,
          // FR-MED-18: the clinic clock at commit, so F-19 can tell a late cancellation.
          cancelled_at: clinicNow(),
          ...(request.auth!.actorType === "patient"
            ? { cancelled_by_patient_id: request.auth!.patientId }
            : { cancelled_by_staff_id: request.auth!.staffId! }),
        },
      });
      if (count === 0) {
        response.status(409).json({
          error: "Appointment status changed. Reload and try again.",
          appointment: await loadAppointment(appointmentId),
        });
        return;
      }
      const updated = await prisma.appointment.findUniqueOrThrow({
        where: { appointment_id: appointmentId },
        include: { cancellation_reason: true },
      });

      await recordAudit(
        actorFrom(request),
        "appointment.cancel",
        "PATCH",
        `/appointments/${appointmentId}/cancel`,
        { appointment_id: appointmentId, cancellation_reason_id: input.cancellation_reason_id, path: "direct" },
      );
      response.status(200).json({ appointment: updated });
    } catch (error) {
      console.error("Appointment cancel failed", error);
      response.status(500).json({ error: "Unable to cancel appointment" });
    }
  });

  return router;
}
