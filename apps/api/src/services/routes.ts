import { AppointmentStatus, AppointmentType, Prisma, StaffRole } from "@prisma/client";
import { Response, Router } from "express";
import { z } from "zod";
import { actorFrom, recordAudit } from "../audit";
import { AuthenticatedRequest, requireAuth } from "../auth/middleware";
import { prisma } from "../db";
import { ACTIVE_QUEUE_STATUSES, clinicNow, queueDateFor } from "../queue/routes";

// Booking uses 30-minute slots inside a 5-hour window.
const SLOT_MINUTES = 30;
const MAX_MINUTES = 300;

const nameSchema = z.string().trim().min(1).max(100);
const durationSchema = z.number().int().min(SLOT_MINUTES).max(MAX_MINUTES).multipleOf(SLOT_MINUTES);
const createSchema = z.object({ appointment_type: nameSchema, default_duration_minutes: durationSchema });
const updateSchema = createSchema
  .extend({ is_active: z.boolean() })
  .partial()
  .refine((input) => Object.keys(input).length > 0, "Nothing to change");

type ServiceChanges = z.infer<typeof updateSchema>;
type Blocking = { active_tickets: number; upcoming_appointments: number };
type Refusal =
  | { kind: "missing" }
  | { kind: "duplicate" }
  | { kind: "lastActive" }
  | { kind: "inUse"; name: string; blocking: Blocking };
type SaveResult = { kind: "saved"; service: AppointmentType } | Refusal;

/** One lock for every service write: no index enforces unique names or keeps one service active. */
async function lockServices(transaction: Prisma.TransactionClient): Promise<void> {
  await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('dentaqueue-services'))`;
}

async function nameTaken(transaction: Prisma.TransactionClient, name: string, ownId?: string): Promise<boolean> {
  // Raw SQL, because Prisma's case-insensitive match treats "_" and "%" in a name as wildcards.
  const rows = await transaction.$queryRaw<Array<{ appointment_type_id: string }>>`
    SELECT "appointment_type_id" FROM "AppointmentType" WHERE lower("appointment_type") = lower(${name})`;
  return rows.some((row) => row.appointment_type_id !== ownId);
}

/** Work that reads the duration live, so changing it would move bookings and estimated waits. */
async function workUsing(transaction: Prisma.TransactionClient, id: string): Promise<Blocking> {
  const now = clinicNow();
  const activeTickets = await transaction.queueTicket.count({
    where: {
      appointment: { appointment_type_id: id },
      queue_date: queueDateFor(now),
      queue_status: { in: ACTIVE_QUEUE_STATUSES },
    },
  });
  const upcomingAppointments = await transaction.appointment.count({
    where: {
      appointment_type_id: id,
      status: { in: [AppointmentStatus.pending, AppointmentStatus.confirmed] },
      scheduled_datetime: { gte: now },
    },
  });
  return { active_tickets: activeTickets, upcoming_appointments: upcomingAppointments };
}

async function refusal(
  transaction: Prisma.TransactionClient,
  current: AppointmentType,
  changes: ServiceChanges,
): Promise<Refusal | undefined> {
  const id = current.appointment_type_id;
  const { appointment_type: name, default_duration_minutes: duration, is_active: active } = changes;
  if (name !== undefined && (await nameTaken(transaction, name, id))) return { kind: "duplicate" };
  if (duration !== undefined && duration !== current.default_duration_minutes) {
    const blocking = await workUsing(transaction, id);
    if (blocking.active_tickets > 0 || blocking.upcoming_appointments > 0) {
      return { kind: "inUse", name: current.appointment_type, blocking };
    }
  }
  if (active === false && current.is_active) {
    const others = await transaction.appointmentType.count({
      where: { is_active: true, appointment_type_id: { not: id } },
    });
    if (others === 0) return { kind: "lastActive" };
  }
  return undefined;
}

function createService(input: z.infer<typeof createSchema>): Promise<SaveResult> {
  return prisma.$transaction(async (transaction) => {
    await lockServices(transaction);
    if (await nameTaken(transaction, input.appointment_type)) return { kind: "duplicate" };
    return { kind: "saved", service: await transaction.appointmentType.create({ data: input }) };
  });
}

function updateService(id: string, changes: ServiceChanges): Promise<SaveResult> {
  return prisma.$transaction(async (transaction) => {
    await lockServices(transaction);
    const current = await transaction.appointmentType.findUnique({ where: { appointment_type_id: id } });
    if (!current) return { kind: "missing" };
    const refused = await refusal(transaction, current, changes);
    if (refused) return refused;
    const service = await transaction.appointmentType.update({
      where: { appointment_type_id: id },
      data: changes,
    });
    return { kind: "saved", service };
  });
}

function sendRefusal(result: Refusal, response: Response): void {
  if (result.kind === "missing") {
    response.status(404).json({ error: "Service not found" });
  } else if (result.kind === "duplicate") {
    response.status(409).json({ error: "A service with this name already exists" });
  } else if (result.kind === "lastActive") {
    response.status(409).json({ error: "The last active service cannot be deactivated, or booking would stop" });
  } else {
    response.status(409).json({
      error: `The duration of ${result.name} cannot change while it has active work`,
      blocking: result.blocking,
    });
  }
}

async function listAll(_request: AuthenticatedRequest, response: Response): Promise<void> {
  try {
    const services = await prisma.appointmentType.findMany({ orderBy: { appointment_type: "asc" } });
    response.json({ appointment_types: services });
  } catch (error) {
    console.error("Unable to list services", error);
    response.status(500).json({ error: "Unable to list services" });
  }
}

async function create(request: AuthenticatedRequest, response: Response): Promise<void> {
  const input = createSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: "Invalid request", details: input.error.flatten() });
    return;
  }
  try {
    const result = await createService(input.data);
    if (result.kind !== "saved") return sendRefusal(result, response);
    await recordAudit(actorFrom(request), "service.create", "POST", "/appointment-types", {
      id: result.service.appointment_type_id,
      ...input.data,
    });
    response.status(201).json({ appointment_type: result.service });
  } catch (error) {
    console.error("Unable to create service", error);
    response.status(500).json({ error: "Unable to create service" });
  }
}

async function update(request: AuthenticatedRequest, response: Response): Promise<void> {
  const id = z.string().uuid().safeParse(request.params.id);
  if (!id.success) {
    response.status(400).json({ error: "Invalid service id" });
    return;
  }
  const changes = updateSchema.safeParse(request.body);
  if (!changes.success) {
    response.status(400).json({ error: "Invalid request", details: changes.error.flatten() });
    return;
  }
  try {
    const result = await updateService(id.data, changes.data);
    if (result.kind !== "saved") return sendRefusal(result, response);
    await recordAudit(actorFrom(request), "service.update", "PATCH", `/appointment-types/${id.data}`, {
      id: id.data,
      ...changes.data,
    });
    response.json({ appointment_type: result.service });
  } catch (error) {
    console.error("Unable to update service", error);
    response.status(500).json({ error: "Unable to update service" });
  }
}

/** Admin management of services (F-04). The active list for everyone else is in reference/routes. */
export function createServicesRouter(): Router {
  const router = Router();
  const adminOnly = requireAuth([StaffRole.admin]);
  router.get("/appointment-types/all", adminOnly, listAll);
  router.post("/appointment-types", adminOnly, create);
  router.patch("/appointment-types/:id", adminOnly, update);
  return router;
}
