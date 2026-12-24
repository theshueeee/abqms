// F-14 (D-06, OQ-28): the two channel adapters behind NotificationService. Web Push carries every
// patient message; SMTP email carries password-reset links only. Each adapter turns itself off,
// with one warning, when its settings are missing, so development and tests run without secrets.
import nodemailer from "nodemailer";
import webpush from "web-push";
import { config } from "../config";

export type PushMessage = { title: string; body: string; url: string; tag?: string };
export type EmailMessage = { subject: string; text: string };
export type PushTarget = { endpoint: string; p256dh: string; auth: string };
/** `gone`: the push service says the subscription no longer exists (404/410), so it is deleted. */
export type PushResult = "sent" | "gone" | "failed";

export interface PushAdapter {
  readonly enabled: boolean;
  send(target: PushTarget, message: PushMessage): Promise<PushResult>;
}

export interface EmailAdapter {
  readonly enabled: boolean;
  send(to: string, message: EmailMessage): Promise<void>;
}

// A reminder or confirmation is stale after a day; the push service drops it rather than deliver late.
const PUSH_TTL_SECONDS = 24 * 60 * 60;

export function createWebPushAdapter(): PushAdapter {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey } = config;
  if (!publicKey || !privateKey) {
    if (config.NODE_ENV !== "test") console.warn("Web Push is off: VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not set");
    return { enabled: false, send: async () => "failed" };
  }
  const vapidDetails = { subject: config.VAPID_SUBJECT ?? "mailto:clinic@example.com", publicKey, privateKey };
  return {
    enabled: true,
    async send(target, message) {
      try {
        await webpush.sendNotification(
          { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
          JSON.stringify(message),
          { TTL: PUSH_TTL_SECONDS, vapidDetails },
        );
        return "sent";
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) return "gone";
        console.error("Web Push send failed", { status, endpoint_host: hostOf(target.endpoint) });
        return "failed";
      }
    },
  };
}

export function createEmailAdapter(): EmailAdapter {
  const { SMTP_HOST: host, SMTP_PORT: port, SMTP_USER: user, SMTP_PASS: pass, MAIL_FROM: from } = config;
  if (!host || !from) {
    if (config.NODE_ENV !== "test") console.warn("Email is off: SMTP_HOST and MAIL_FROM are not set");
    return {
      enabled: false,
      send: async () => {
        throw new Error("Email is not configured");
      },
    };
  }
  const transport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: user ? { user, pass } : undefined,
  });
  return {
    enabled: true,
    async send(to, message) {
      await transport.sendMail({ from, to, subject: message.subject, text: message.text });
    },
  };
}

/** Logs only the push service's host, never the full endpoint, which identifies the device. */
function hostOf(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return "invalid";
  }
}
