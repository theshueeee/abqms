// F-14: the one channel-agnostic NotificationService. Callers say who to tell and what; the adapters
// decide how. There is no delivery table (OQ-12): failures go to the server log (FR-NOTIF-05).
import { prisma } from "../db";
import {
  createEmailAdapter,
  createWebPushAdapter,
  EmailAdapter,
  EmailMessage,
  PushAdapter,
  PushMessage,
} from "./adapters";

let pushAdapter: PushAdapter | undefined;
let emailAdapter: EmailAdapter | undefined;

// Built on first use, so importing the routes never reads VAPID or SMTP settings.
const push = () => (pushAdapter ??= createWebPushAdapter());
const email = () => (emailAdapter ??= createEmailAdapter());

/** Replaces the adapters so tests can count, fail or expire sends. Call with no argument to restore. */
export function setNotificationAdaptersForTest(adapters: { push?: PushAdapter; email?: EmailAdapter } = {}): void {
  pushAdapter = adapters.push;
  emailAdapter = adapters.email;
}

/** False when the server has no VAPID key pair, so nothing can be sent by push. */
export function pushEnabled(): boolean {
  return push().enabled;
}

export type PatientDelivery = { sent: number; failed: number; removed: number };

/**
 * Sends one message to every saved subscription of the patient (FR-NOTIF-11). A subscription the push
 * service reports gone is deleted and not retried (FR-NOTIF-10). Never throws for a failed device.
 */
export async function notifyPatient(patientId: string, message: PushMessage): Promise<PatientDelivery> {
  const delivery: PatientDelivery = { sent: 0, failed: 0, removed: 0 };
  const adapter = push();
  if (!adapter.enabled) return delivery;
  const subscriptions = await prisma.pushSubscription.findMany({
    where: { patient_id: patientId },
    select: { endpoint: true, p256dh: true, auth: true },
  });
  for (const subscription of subscriptions) {
    const result = await adapter.send(subscription, message);
    if (result === "sent") {
      delivery.sent += 1;
    } else if (result === "gone") {
      await prisma.pushSubscription.deleteMany({ where: { endpoint: subscription.endpoint } });
      delivery.removed += 1;
    } else {
      delivery.failed += 1;
    }
  }
  if (delivery.failed > 0) {
    console.error("Notification not delivered to every device", { patient_id: patientId, tag: message.tag, ...delivery });
  }
  return delivery;
}

/** Sends an email (password-reset links only, OQ-28). Throws when email is off or the send fails. */
export async function sendEmail(to: string, message: EmailMessage): Promise<void> {
  await email().send(to, message);
}

const pending = new Set<Promise<void>>();

/**
 * Runs a send after the caller's work has committed, without waiting for it: a push service or SMTP
 * failure never fails or delays the request (FR-NOTIF-06). Errors are logged, never rethrown.
 */
export function dispatch(label: string, send: () => Promise<unknown>): void {
  const task = Promise.resolve()
    .then(send)
    .then(
      () => undefined,
      (error: unknown) => {
        console.error(`Notification failed: ${label}`, error instanceof Error ? error.message : error);
      },
    )
    .finally(() => pending.delete(task));
  pending.add(task);
}

/** Waits for every dispatched send to finish. Tests call it before asserting what was sent. */
export async function settleNotificationsForTest(): Promise<void> {
  while (pending.size > 0) await Promise.all([...pending]);
}
