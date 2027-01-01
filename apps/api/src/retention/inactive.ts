import { Prisma } from "@prisma/client";
import { prisma } from "../db";

// F-24 FR-RET-01: patients the clinic may no longer need to keep (PDPA s.10; Standard 2015 item 6).

export const RETENTION_MONTHS = 24;
const LIST_SIZE = 50;

/** The same clock time, 24 calendar months earlier. */
export function retentionCutoff(now: Date): Date {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - RETENTION_MONTHS);
  return cutoff;
}

type InactiveRow = {
  patient_id: string;
  full_name: string;
  email: string;
  phone_number: string;
  created_at: Date;
  last_visit: Date | null;
  total: number;
};

/** Registered before the cutoff, with no visit and no sign-in since. The longest inactive come first. */
export async function listInactivePatients(now: Date) {
  // For `timestamp without time zone` columns, which hold UTC.
  const cutoff = Prisma.sql`${retentionCutoff(now).toISOString().replace("Z", "")}::timestamp`;
  const rows = await prisma.$queryRaw<InactiveRow[]>`
    SELECT p."patient_id"::text AS patient_id, p."full_name", p."email", p."phone_number", p."created_at",
           visit.last_visit, count(*) OVER ()::int AS total
    FROM "Patient" p
    LEFT JOIN LATERAL (
      SELECT max(a."scheduled_datetime") AS last_visit FROM "Appointment" a WHERE a."patient_id" = p."patient_id"
    ) visit ON true
    WHERE p."erased_at" IS NULL
      AND p."created_at" < ${cutoff}
      AND (visit.last_visit IS NULL OR visit.last_visit < ${cutoff})
      AND NOT EXISTS (
        SELECT 1 FROM "AuditLog" l
        WHERE l."user_id" = p."patient_id"::text AND l."event" = 'auth.login' AND l."created_at" >= ${cutoff}
      )
    ORDER BY greatest(visit.last_visit, p."created_at"), p."patient_id"
    LIMIT ${LIST_SIZE}`;
  return { patients: rows.map(({ total: _total, ...patient }) => patient), total: rows[0]?.total ?? 0 };
}
