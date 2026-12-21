import { Prisma, QueueStatus, StaffRole } from "@prisma/client";
import { Response, Router } from "express";
import { z } from "zod";
import { recordAudit } from "../audit";
import { AuthenticatedRequest, requireAuth } from "../auth/middleware";
import { prisma } from "../db";
import { clinicDateString, lockDoctorDay } from "./locks";
import { OverridePlan, planOverride, renumber } from "./override";

const TIME_ZONE = "Asia/Kuala_Lumpur";
export const ACTIVE_QUEUE_STATUSES: QueueStatus[] = ["waiting", "called", "in_progress"];
const WAITING_STATUSES: QueueStatus[] = ["waiting", "called"];
const doctorIdSchema = z.string().uuid();
const QUEUE_ORDER: Prisma.QueueTicketOrderByWithRelationInput[] = [
  { current_position: "asc" },
  { created_at: "asc" },
  { ticket_id: "asc" },
];
const callNextSchema = z.object({
  doctor_id: z.string().uuid(),
  // The ticket the caller sees in consultation; a stale value means someone else already advanced.
  expected_current_ticket_id: z.string().uuid().nullable(),
});

const ticketIdSchema = z.string().uuid();
const overrideSchema = z.object({
  ticket_id: z.string().uuid(),
  // Free text; the dialog's quick-reason chips fill it with a label (BR-05). Stored as typed.
  reason: z.string().max(500).refine((value) => value.trim().length > 0),
  // The waiting order the caller's preview showed; a different order means the preview is stale.
  expected_waiting_ticket_ids: z.array(z.string().uuid()),
});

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

const localDateString = clinicDateString;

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
        orderBy: QUEUE_ORDER,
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

  router.get("/master-view", requireAuth([StaffRole.admin]), async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    let doctorId: string | undefined;
    if (request.query.doctor_id !== undefined) {
      const parsed = doctorIdSchema.safeParse(request.query.doctor_id);
      if (!parsed.success) {
        response.status(400).json({ error: "Invalid doctor_id" });
        return;
      }
      doctorId = parsed.data;
    }
    try {
      const view = await loadMasterView(clinicNow(), doctorId);
      if (doctorId && view.doctors.length === 0) {
        response.status(404).json({ error: "Doctor not found" });
        return;
      }
      response.json(view);
    } catch (error) {
      console.error("Master view lookup failed", error);
      response.status(500).json({ error: "Unable to load the queue" });
    }
  });

  router.post("/call-next", requireAuth([StaffRole.admin]), async (request: AuthenticatedRequest, response) => {
    response.setHeader("Cache-Control", "no-store");
    const parsed = callNextSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "doctor_id and expected_current_ticket_id are required" });
      return;
    }
    const { doctor_id: doctorId, expected_current_ticket_id: expected } = parsed.data;
    const now = clinicNow();
    try {
      if (!(await prisma.doctor.findUnique({ where: { doctor_id: doctorId } }))) {
        response.status(404).json({ error: "Doctor not found" });
        return;
      }
      const outcome = await callNext(doctorId, expected, now);
      const [doctorView] = (await loadMasterView(now, doctorId)).doctors;
      if (outcome.kind === "stale") {
        response.status(409).json({ error: "Queue already advanced", doctor: doctorView });
        return;
      }
      if (outcome.kind === "empty") {
        response.json({ advanced: false, doctor: doctorView });
        return;
      }
      await recordAudit(request.auth!.staffId!, "POST", "/queue/call-next", {
        doctor_id: doctorId,
        completed_ticket_id: outcome.completedTicketId,
        called_ticket_id: outcome.calledTicketId,
      });
      response.json({
        advanced: true,
        completed_ticket_id: outcome.completedTicketId,
        called_ticket_id: outcome.calledTicketId,
        doctor: doctorView,
      });
    } catch (error) {
      console.error("Call next failed", error);
      response.status(500).json({ error: "Unable to call the next patient" });
    }
  });

  router.get(
    "/emergency-override/preview",
    requireAuth([StaffRole.admin]),
    async (request, response) => {
      response.setHeader("Cache-Control", "no-store");
      const ticketId = ticketIdSchema.safeParse(request.query.ticket_id);
      if (!ticketId.success) {
        response.status(400).json({ error: "Invalid ticket_id" });
        return;
      }
      try {
        const context = await loadOverrideContext(prisma, ticketId.data, clinicNow());
        if (context.kind !== "ok") {
          sendOverrideRefusal(response, context);
          return;
        }
        response.json(context.preview);
      } catch (error) {
        console.error("Override preview failed", error);
        response.status(500).json({ error: "Unable to preview the override" });
      }
    },
  );

  router.post(
    "/emergency-override",
    requireAuth([StaffRole.admin]),
    async (request: AuthenticatedRequest, response) => {
      response.setHeader("Cache-Control", "no-store");
      const parsed = overrideSchema.safeParse(request.body);
      if (!parsed.success) {
        response.status(400).json({ error: "ticket_id, a reason and expected_waiting_ticket_ids are required" });
        return;
      }
      const body = parsed.data;
      const reason = body.reason;
      const staffId = request.auth!.staffId!;
      const now = clinicNow();
      try {
        const outcome = await applyOverride(body.ticket_id, body.expected_waiting_ticket_ids, reason, staffId, now);
        if (outcome.kind !== "applied") {
          sendOverrideRefusal(response, outcome);
          return;
        }
        await recordAudit(staffId, "POST", "/queue/emergency-override", {
          ticket_id: body.ticket_id,
          patient_id: outcome.patientId,
          doctor_id: outcome.doctorId,
          reason,
          original_position: outcome.originalPosition,
          previous_position: outcome.previousPosition,
          new_position: outcome.newPosition,
          displaced_count: outcome.plan.displaced.length,
        });
        const [doctorView] = (await loadMasterView(now, outcome.doctorId)).doctors;
        response.json({ ticket_id: body.ticket_id, new_place: outcome.plan.target.new_place, doctor: doctorView });
      } catch (error) {
        console.error("Emergency override failed", error);
        response.status(500).json({ error: "Unable to apply the override" });
      }
    },
  );

  return router;
}

type OverrideRefusal =
  | { kind: "not_found" }
  | { kind: "not_waiting" }
  | { kind: "already_emergency" }
  | { kind: "stale"; preview: OverridePreview };

function sendOverrideRefusal(response: Response, refusal: OverrideRefusal): void {
  switch (refusal.kind) {
    case "not_found":
      response.status(404).json({ error: "Queue ticket not found for today" });
      return;
    case "not_waiting":
      response.status(409).json({ error: "Only a waiting patient can be moved to the front", code: "not_waiting" });
      return;
    case "already_emergency":
      response.status(409).json({ error: "This patient is already an emergency", code: "already_emergency" });
      return;
    case "stale":
      response.status(409).json({ error: "The queue changed since the preview", code: "stale", preview: refusal.preview });
  }
}

type OverridePreview = {
  ticket: {
    ticket_id: string;
    queue_number: string;
    patient_name: string;
    service: string;
    duration_minutes: number;
    current_place: number;
    new_place: number;
  };
  displaced: {
    ticket_id: string;
    queue_number: string;
    patient_name: string;
    current_place: number;
    new_place: number;
    /** The queue number that held the new place before the override ("pushed to slot B-013"). */
    pushed_to_slot: string;
    delay_minutes: number;
  }[];
  waiting_ticket_ids: string[];
};

const overrideTicketSelect = {
  ticket_id: true,
  patient_id: true,
  doctor_id: true,
  queue_date: true,
  queue_number: true,
  queue_status: true,
  is_emergency_override: true,
  original_position: true,
  current_position: true,
  patient: { select: { full_name: true } },
  appointment: {
    select: { appointment_type: { select: { appointment_type: true, default_duration_minutes: true } } },
  },
} satisfies Prisma.QueueTicketSelect;

type OverrideTicketRow = Prisma.QueueTicketGetPayload<{ select: typeof overrideTicketSelect }>;

type OverrideContext =
  | OverrideRefusal
  | {
      kind: "ok";
      target: OverrideTicketRow;
      waiting: OverrideTicketRow[];
      inProgressPosition: number | null;
      plan: OverridePlan;
      preview: OverridePreview;
    };

// Reads the target and the doctor's waiting tickets for today. Inside the override transaction it runs
// after the doctor-day lock, so the plan it returns is the one that gets written.
async function loadOverrideContext(
  client: Prisma.TransactionClient,
  ticketId: string,
  now: Date,
): Promise<Exclude<OverrideContext, { kind: "stale" }>> {
  const queueDate = queueDateFor(now);
  const target = await client.queueTicket.findUnique({ where: { ticket_id: ticketId }, select: overrideTicketSelect });
  // queue_date is a @db.Date: Prisma stores the UTC date of queueDateFor(now) and reads it back as UTC
  // midnight, so compare the dates the way they were written (the same value every queue filter uses).
  const storedDay = (date: Date) => date.toISOString().slice(0, 10);
  if (!target || storedDay(target.queue_date) !== storedDay(queueDate)) return { kind: "not_found" };
  const today = { doctor_id: target.doctor_id, queue_date: queueDate };
  if (!WAITING_STATUSES.includes(target.queue_status)) return { kind: "not_waiting" };
  if (target.is_emergency_override) return { kind: "already_emergency" };

  const [waiting, inProgress] = await Promise.all([
    client.queueTicket.findMany({
      where: { ...today, queue_status: { in: WAITING_STATUSES } },
      orderBy: QUEUE_ORDER,
      select: overrideTicketSelect,
    }),
    client.queueTicket.findFirst({
      where: { ...today, queue_status: "in_progress" },
      orderBy: QUEUE_ORDER,
      select: { current_position: true },
    }),
  ]);
  const plan = planOverride(
    waiting.map((row) => ({
      ticket_id: row.ticket_id,
      is_emergency_override: row.is_emergency_override,
      duration_minutes: row.appointment.appointment_type.default_duration_minutes,
    })),
    ticketId,
  );
  const byId = new Map(waiting.map((row) => [row.ticket_id, row]));
  const preview: OverridePreview = {
    ticket: {
      ticket_id: target.ticket_id,
      queue_number: target.queue_number,
      patient_name: target.patient.full_name,
      service: target.appointment.appointment_type.appointment_type,
      duration_minutes: target.appointment.appointment_type.default_duration_minutes,
      current_place: plan.target.current_place,
      new_place: plan.target.new_place,
    },
    displaced: plan.displaced.map((entry) => ({
      ...entry,
      queue_number: byId.get(entry.ticket_id)!.queue_number,
      patient_name: byId.get(entry.ticket_id)!.patient.full_name,
      pushed_to_slot: waiting[entry.new_place - 1].queue_number,
    })),
    waiting_ticket_ids: waiting.map((row) => row.ticket_id),
  };
  return { kind: "ok", target, waiting, inProgressPosition: inProgress?.current_position ?? null, plan, preview };
}

type OverrideOutcome =
  | OverrideRefusal
  | {
      kind: "applied";
      patientId: string;
      doctorId: string;
      originalPosition: number;
      previousPosition: number;
      newPosition: number;
      plan: OverridePlan;
    };

// One transaction under the doctor-day lock that call-next, check-in, booking and walk-in also take (OQ-13).
async function applyOverride(
  ticketId: string,
  expectedWaiting: string[],
  reason: string,
  staffId: string,
  now: Date,
): Promise<OverrideOutcome> {
  const doctor = await prisma.queueTicket.findUnique({ where: { ticket_id: ticketId }, select: { doctor_id: true } });
  if (!doctor) return { kind: "not_found" };
  return prisma.$transaction(async (transaction) => {
    await lockDoctorDay(transaction, doctor.doctor_id, now);
    const context = await loadOverrideContext(transaction, ticketId, now);
    if (context.kind !== "ok") return context;
    const current = context.waiting.map((row) => row.ticket_id);
    if (current.length !== expectedWaiting.length || current.some((id, index) => id !== expectedWaiting[index])) {
      return { kind: "stale", preview: context.preview };
    }

    const positions = renumber(context.plan.order, context.inProgressPosition);
    for (const row of context.waiting) {
      const position = positions.get(row.ticket_id)!;
      const isTarget = row.ticket_id === ticketId;
      if (position === row.current_position && !isTarget) continue;
      await transaction.queueTicket.update({
        where: { ticket_id: row.ticket_id },
        data: {
          current_position: position,
          ...(isTarget
            ? { is_emergency_override: true, override_reason: reason, override_by_staff_id: staffId }
            : {}),
        },
      });
    }
    return {
      kind: "applied",
      patientId: context.target.patient_id,
      doctorId: context.target.doctor_id,
      originalPosition: context.target.original_position,
      previousPosition: context.target.current_position,
      newPosition: positions.get(ticketId)!,
      plan: context.plan,
    };
  });
}

type CallNextOutcome =
  | { kind: "stale" }
  | { kind: "empty" }
  | { kind: "advanced"; completedTicketId: string | null; calledTicketId: string | null };

// One transaction under the doctor-day lock, so concurrent presses, walk-ins and check-ins run one at a
// time. The appointment is authoritative (OQ-11): finishing a consultation completes it too.
async function callNext(doctorId: string, expected: string | null, now: Date): Promise<CallNextOutcome> {
  const queueDate = queueDateFor(now);
  return prisma.$transaction(async (transaction) => {
    await lockDoctorDay(transaction, doctorId, now);
    const today = { doctor_id: doctorId, queue_date: queueDate };
    const current = await transaction.queueTicket.findFirst({
      where: { ...today, queue_status: "in_progress" },
      orderBy: QUEUE_ORDER,
      select: { ticket_id: true, appointment_id: true },
    });
    if ((current?.ticket_id ?? null) !== expected) return { kind: "stale" };

    const next = await transaction.queueTicket.findFirst({
      where: { ...today, queue_status: { in: WAITING_STATUSES } },
      orderBy: QUEUE_ORDER,
      select: { ticket_id: true },
    });
    if (!current && !next) return { kind: "empty" };

    if (current) {
      await transaction.queueTicket.update({
        where: { ticket_id: current.ticket_id },
        data: { queue_status: "completed", completed_at: now },
      });
      await transaction.appointment.updateMany({
        where: { appointment_id: current.appointment_id, status: "checked_in" },
        data: { status: "completed" },
      });
    }
    if (next) {
      await transaction.queueTicket.update({
        where: { ticket_id: next.ticket_id },
        data: { queue_status: "in_progress", called_at: now },
      });
    }
    return {
      kind: "advanced",
      completedTicketId: current?.ticket_id ?? null,
      calledTicketId: next?.ticket_id ?? null,
    };
  });
}

const masterTicketSelect = {
  ticket_id: true,
  doctor_id: true,
  queue_number: true,
  queue_status: true,
  is_emergency_override: true,
  arrived_at: true,
  called_at: true,
  completed_at: true,
  created_at: true,
  patient: { select: { full_name: true } },
  doctor: { select: { full_name: true } },
  room: { select: { name: true } },
  appointment_id: true,
  appointment: { select: { is_follow_up: true, appointment_type: { select: { appointment_type: true } } } },
} satisfies Prisma.QueueTicketSelect;

type MasterTicketRow = Prisma.QueueTicketGetPayload<{ select: typeof masterTicketSelect }>;

function masterTicket(row: MasterTicketRow) {
  return {
    ticket_id: row.ticket_id,
    // F-16: a completed visit can be followed up from the Master View.
    appointment_id: row.appointment_id,
    is_follow_up: row.appointment.is_follow_up,
    queue_number: row.queue_number,
    status: row.queue_status,
    patient_name: row.patient.full_name,
    service: row.appointment.appointment_type.appointment_type,
    // Deleted doctors and rooms keep their rows, so history still shows their names (FR-MASTER-10).
    doctor_name: row.doctor.full_name,
    room_name: row.room?.name ?? null,
    is_emergency_override: row.is_emergency_override,
    arrived_at: row.arrived_at?.toISOString() ?? row.created_at.toISOString(),
    called_at: row.called_at?.toISOString() ?? null,
    completed_at: row.completed_at?.toISOString() ?? null,
  };
}

export type MasterViewDoctor = {
  doctor_id: string;
  doctor_name: string;
  current_ticket_id: string | null;
  waiting: ReturnType<typeof masterTicket>[];
  in_progress: ReturnType<typeof masterTicket>[];
  completed: ReturnType<typeof masterTicket>[];
};

// Today's tickets per doctor (FR-MASTER-01). Without a doctor filter it lists every active doctor, plus
// any deleted doctor who still has tickets today. No-show tickets are left out of all three groups.
async function loadMasterView(now: Date, doctorId?: string) {
  const queueDate = queueDateFor(now);
  const [doctors, rows] = await Promise.all([
    prisma.doctor.findMany({
      where: doctorId
        ? { doctor_id: doctorId }
        : { OR: [{ deleted_at: null }, { queue_tickets: { some: { queue_date: queueDate } } }] },
      orderBy: [{ full_name: "asc" }, { doctor_id: "asc" }],
      select: { doctor_id: true, full_name: true },
    }),
    prisma.queueTicket.findMany({
      where: {
        queue_date: queueDate,
        queue_status: { not: "no_show" },
        ...(doctorId ? { doctor_id: doctorId } : {}),
      },
      orderBy: QUEUE_ORDER,
      select: masterTicketSelect,
    }),
  ]);

  const entries = doctors.map((doctor): MasterViewDoctor => {
    const mine = rows.filter((row) => row.doctor_id === doctor.doctor_id);
    const inProgress = mine.filter((row) => row.queue_status === "in_progress");
    const completed = mine
      .filter((row) => row.queue_status === "completed")
      .sort((a, b) => (b.completed_at?.getTime() ?? 0) - (a.completed_at?.getTime() ?? 0));
    return {
      doctor_id: doctor.doctor_id,
      doctor_name: doctor.full_name,
      current_ticket_id: inProgress[0]?.ticket_id ?? null,
      waiting: mine.filter((row) => WAITING_STATUSES.includes(row.queue_status)).map(masterTicket),
      in_progress: inProgress.map(masterTicket),
      completed: completed.map(masterTicket),
    };
  });
  return { queue_date: localDateString(now), doctors: entries };
}
