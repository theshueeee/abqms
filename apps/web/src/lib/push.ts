// F-14 (FR-NOTIF-09/12/13): browser side of Web Push. Works out what this device can do, then saves or
// removes its push subscription with the API.
import { apiRequest } from "./api";

/**
 * - `server-off`: the API has no VAPID key, so there is nothing to offer.
 * - `unsupported`: this browser has no web push.
 * - `needs-install`: an iPhone or iPad outside the home-screen web app, where Safari has no web push.
 * - `denied`: the patient blocked notifications for this site in the browser.
 * - `off` / `on`: this device is or is not subscribed.
 */
export type PushState = "server-off" | "unsupported" | "needs-install" | "denied" | "off" | "on";

const SERVICE_WORKER = "/sw.js";

export function isAppleMobile(): boolean {
  const { userAgent, maxTouchPoints } = navigator;
  // iPadOS reports itself as a Mac; a touch screen tells them apart.
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

export function isHomeScreenApp(): boolean {
  return window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

function pushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

async function publicKey(): Promise<string | null> {
  const { public_key } = await apiRequest<{ public_key: string | null }>("/notifications/vapid-public-key", { method: "GET" });
  return public_key;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

function saveSubscription(subscription: PushSubscription): Promise<unknown> {
  return apiRequest("/notifications/subscriptions", { method: "POST", body: JSON.stringify(subscription.toJSON()) });
}

/** The state of this device. When it is subscribed, the subscription is saved again in case the API dropped it. */
export async function getPushState(): Promise<PushState> {
  if (!(await publicKey())) return "server-off";
  if (isAppleMobile() && !isHomeScreenApp()) return "needs-install";
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  const subscription = Notification.permission === "granted" ? await currentSubscription() : null;
  if (!subscription) return "off";
  await saveSubscription(subscription);
  return "on";
}

/** The VAPID public key (base64url) as the bytes `pushManager.subscribe` expects. */
function keyBytes(base64Url: string): ArrayBuffer {
  const base64 = (base64Url + "=".repeat((4 - (base64Url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0)).buffer as ArrayBuffer;
}

/** Asks for permission (it must follow a tap), subscribes this device and saves it. */
export async function turnOnPush(): Promise<PushState> {
  const key = await publicKey();
  if (!key) return "server-off";
  const permission = await Notification.requestPermission();
  if (permission === "denied") return "denied";
  if (permission !== "granted") return "off";
  const registration = await navigator.serviceWorker.register(SERVICE_WORKER, { scope: "/" });
  await navigator.serviceWorker.ready;
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
  await saveSubscription(subscription);
  return "on";
}

/** Removes this device's subscription from the API and the browser. */
export async function turnOffPush(): Promise<PushState> {
  const subscription = await currentSubscription();
  if (subscription) {
    await apiRequest("/notifications/subscriptions", { method: "DELETE", body: JSON.stringify({ endpoint: subscription.endpoint }) });
    await subscription.unsubscribe();
  }
  return "off";
}
