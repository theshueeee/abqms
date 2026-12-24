import { StaffRole } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth/middleware";
import { clinicNow } from "../queue/routes";
import { loadDashboard } from "./dashboard";
import { clinicDayOf, isClinicDay } from "./metrics";

const querySchema = z.object({
  // A real calendar date: 2030-13-01 and 2030-02-30 are refused, not rolled over.
  date: z.string().refine(isClinicDay, "Invalid date").optional(),
});

export function createAnalyticsRouter(): Router {
  const router = Router();

  // FR-AN-08: admin only. Read-only, so it is not audited.
  router.get("/dashboard", requireAuth([StaffRole.admin]), async (request, response) => {
    const parsed = querySchema.safeParse(request.query);
    if (!parsed.success) {
      response.status(400).json({ error: "Invalid analytics date", details: parsed.error.flatten() });
      return;
    }
    try {
      response.json(await loadDashboard(parsed.data.date ?? clinicDayOf(clinicNow())));
    } catch (error) {
      console.error("Analytics dashboard read failed", error);
      response.status(500).json({ error: "Unable to load analytics" });
    }
  });

  return router;
}
