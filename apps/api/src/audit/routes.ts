import { AuditActorType, Prisma, StaffRole } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { AUDIT_EVENTS, AUDIT_MODULES, AuditModule, moduleOf } from "../audit";
import { requireAuth } from "../auth/middleware";
import { prisma } from "../db";

// The clinic is UTC+8 all year (Asia/Kuala_Lumpur), so a calendar day is a fixed 24-hour range.
const CLINIC_OFFSET = "+08:00";
const DAY_MS = 24 * 60 * 60 * 1000;

const moduleKeys = Object.keys(AUDIT_MODULES) as [AuditModule, ...AuditModule[]];

const querySchema = z
  .object({
    // A real calendar date: 2001-13-01 and 2001-02-30 are refused, not dropped or rolled over.
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .refine((value) => {
        const parsed = new Date(`${value}T00:00:00Z`);
        return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
      }, "Invalid date")
      .optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    actor_type: z.nativeEnum(AuditActorType).optional(),
    actor_id: z.string().uuid().optional(),
    module: z.enum(moduleKeys).optional(),
    event: z.enum(AUDIT_EVENTS).optional(),
    page: z.coerce.number().int().min(1).default(1),
    page_size: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine((query) => !(query.date && (query.from || query.to)), {
    message: "Use either date or from/to, not both",
  });

type AuditQuery = z.infer<typeof querySchema>;

function createdAtRange(query: AuditQuery): Prisma.DateTimeFilter | undefined {
  if (query.date) {
    const start = new Date(`${query.date}T00:00:00${CLINIC_OFFSET}`);
    return { gte: start, lt: new Date(start.getTime() + DAY_MS) };
  }
  if (!query.from && !query.to) return undefined;
  return {
    ...(query.from ? { gte: new Date(query.from) } : {}),
    ...(query.to ? { lt: new Date(query.to) } : {}),
  };
}

function whereFor(query: AuditQuery): Prisma.AuditLogWhereInput {
  const where: Prisma.AuditLogWhereInput = {};
  const createdAt = createdAtRange(query);
  if (createdAt) where.created_at = createdAt;
  if (query.actor_type) where.actor_type = query.actor_type;
  if (query.actor_id) where.user_id = query.actor_id;
  if (query.event) {
    where.event = query.event;
  } else if (query.module) {
    where.OR = AUDIT_MODULES[query.module].prefixes.map((prefix) => ({ event: { startsWith: `${prefix}.` } }));
  }
  return where;
}

/** Display names for the actors on one page, in two batched lookups. */
async function actorNames(rows: { user_id: string | null; actor_type: AuditActorType }[]): Promise<Map<string, string>> {
  const idsOf = (type: AuditActorType) =>
    [...new Set(rows.filter((row) => row.actor_type === type && row.user_id).map((row) => row.user_id!))];
  const [patients, staff] = await Promise.all([
    prisma.patient.findMany({ where: { patient_id: { in: idsOf("patient") } }, select: { patient_id: true, full_name: true } }),
    prisma.staff.findMany({ where: { staff_id: { in: idsOf("staff") } }, select: { staff_id: true, full_name: true } }),
  ]);
  return new Map([
    ...patients.map((row) => [row.patient_id, row.full_name] as const),
    ...staff.map((row) => [row.staff_id, row.full_name] as const),
  ]);
}

export function createAuditRouter(): Router {
  const router = Router();

  // FR-AUDIT-06: admin only. There is deliberately no write, update or delete route (FR-AUDIT-08).
  router.get("/", requireAuth([StaffRole.admin]), async (request, response) => {
    const parsed = querySchema.safeParse(request.query);
    if (!parsed.success) {
      response.status(400).json({ error: "Invalid audit log filters", details: parsed.error.flatten() });
      return;
    }
    const query = parsed.data;
    const where = whereFor(query);
    try {
      const [rows, total] = await prisma.$transaction([
        prisma.auditLog.findMany({
          where,
          orderBy: [{ created_at: "desc" }, { log_id: "desc" }],
          skip: (query.page - 1) * query.page_size,
          take: query.page_size,
        }),
        prisma.auditLog.count({ where }),
      ]);
      const names = await actorNames(rows);
      response.json({
        entries: rows.map((row) => ({
          log_id: row.log_id,
          created_at: row.created_at.toISOString(),
          actor_type: row.actor_type,
          actor_id: row.user_id,
          actor_name: row.actor_type === "system" ? "System" : (row.user_id && names.get(row.user_id)) ?? null,
          event: row.event,
          module: moduleOf(row.event),
          action: row.action,
          resource: row.resource,
          ip_address: row.ip_address,
          details: row.details,
        })),
        page: query.page,
        page_size: query.page_size,
        total,
      });
    } catch (error) {
      console.error("Audit log read failed", error);
      response.status(500).json({ error: "Unable to load audit logs" });
    }
  });

  return router;
}
