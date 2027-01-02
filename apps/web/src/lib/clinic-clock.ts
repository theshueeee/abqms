// The API's clock minus this device's. The API decides check-in, and CLINIC_MOCK_NOW can move its clock.
let offsetMs = 0;

/** Follows the clock sent with `GET /appointments`. Keeps the last known one if the time is missing. */
export function syncClinicClock(serverNow: string | undefined): void {
  const time = Date.parse(serverNow ?? "");
  if (!Number.isNaN(time)) offsetMs = time - Date.now();
}

/** The clinic's current time in milliseconds; this device's time until the first sync. */
export function clinicNow(): number {
  return Date.now() + offsetMs;
}
