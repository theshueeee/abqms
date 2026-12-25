// F-14 (FR-NOTIF-09): the web app reads the VAPID public key, then a signed-in patient saves or
// removes the push subscription of the device they are on. A patient may have several devices.
import { Router } from "express";
import { z } from "zod";
import { config } from "../config";
import { prisma } from "../db";
import { AuthenticatedRequest, requireAuth } from "../auth/middleware";

// The shape of the browser's PushSubscription.toJSON(); unknown fields such as expirationTime are ignored.
const subscriptionSchema = z.object({
  endpoint: z.string().url().max(2048).startsWith("https://"),
  keys: z.object({ p256dh: z.string().min(1).max(512), auth: z.string().min(1).max(512) }),
});
const endpointSchema = z.object({ endpoint: z.string().url().max(2048) });

export function createNotificationsRouter(): Router {
  const router = Router();

  // Public: the key is meant to be shared. null tells the web app push is off on this server.
  router.get("/vapid-public-key", (_request, response) => {
    response.json({ public_key: config.VAPID_PUBLIC_KEY && config.VAPID_PRIVATE_KEY ? config.VAPID_PUBLIC_KEY : null });
  });

  router.post("/subscriptions", requireAuth(), async (request: AuthenticatedRequest, response) => {
    const patientId = request.auth!.patientId;
    if (request.auth!.actorType !== "patient" || !patientId) {
      response.status(403).json({ error: "Patient actor required" });
      return;
    }
    const parsed = subscriptionSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "Invalid request", details: parsed.error.flatten() });
      return;
    }
    const { endpoint, keys } = parsed.data;
    try {
      // One browser has one endpoint. If another patient signed in on it before, it is now this patient's.
      await prisma.pushSubscription.upsert({
        where: { endpoint },
        create: { endpoint, p256dh: keys.p256dh, auth: keys.auth, patient_id: patientId },
        update: { p256dh: keys.p256dh, auth: keys.auth, patient_id: patientId },
      });
      response.status(201).json({ subscribed: true });
    } catch (error) {
      console.error("Saving push subscription failed", error);
      response.status(500).json({ error: "Unable to save notification settings" });
    }
  });

  router.delete("/subscriptions", requireAuth(), async (request: AuthenticatedRequest, response) => {
    const patientId = request.auth!.patientId;
    if (request.auth!.actorType !== "patient" || !patientId) {
      response.status(403).json({ error: "Patient actor required" });
      return;
    }
    const parsed = endpointSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "Invalid request", details: parsed.error.flatten() });
      return;
    }
    try {
      // Only the patient's own subscription; another patient's endpoint is left alone, with the same answer.
      await prisma.pushSubscription.deleteMany({ where: { endpoint: parsed.data.endpoint, patient_id: patientId } });
      response.status(204).end();
    } catch (error) {
      console.error("Removing push subscription failed", error);
      response.status(500).json({ error: "Unable to update notification settings" });
    }
  });

  return router;
}
