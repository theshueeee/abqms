import { apiRequest } from "@/lib/api";

/** The API sends a patient only the first four fields; admins also get the reason and notes. */
export type TimeOff = {
  block_id: string;
  doctor_id: string;
  start_datetime: string;
  end_datetime: string;
  block_reason: string;
  notes: string | null;
};

export type NewTimeOff = {
  doctor_id: string;
  start_datetime: string;
  end_datetime: string;
  block_reason: string;
  notes?: string;
};

export async function listTimeOff(): Promise<TimeOff[]> {
  const body = await apiRequest<{ timeblocks: TimeOff[] }>("/timeblocks", { method: "GET" });
  return body.timeblocks;
}

export async function addTimeOff(input: NewTimeOff): Promise<void> {
  await apiRequest("/timeblocks", { method: "POST", body: JSON.stringify(input) });
}

export async function removeTimeOff(blockId: string): Promise<void> {
  await apiRequest(`/timeblocks/${blockId}`, { method: "DELETE", body: JSON.stringify({ confirm: true }) });
}

/** The same rule as walk-in registration: away from the start until just before the end. */
export function isAway(blocks: TimeOff[], doctorId: string, now = Date.now()): boolean {
  return blocks.some((block) => block.doctor_id === doctorId
    && Date.parse(block.start_datetime) <= now && now < Date.parse(block.end_datetime));
}

// Every date and time here is clinic time (Asia/Kuala_Lumpur, UTC+8 all year), whatever the computer uses.
const CLINIC_OFFSET_MS = 8 * 60 * 60_000;

/** `date` is YYYY-MM-DD and `time` is HH:MM, as date and time inputs give them. */
export function clinicDateTime(date: string, time: string): string {
  return `${date}T${time}:00+08:00`;
}

export function nextDay(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 24 * 60 * 60_000).toISOString().slice(0, 10);
}

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC", day: "numeric", month: "short", year: "numeric",
});
const timeFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", hour: "numeric", minute: "2-digit",
});

/** For example "22 Dec 2030 to 24 Dec 2030, all day" or "22 Dec 2030, 9:00 AM to 12:00 PM". */
export function describeTimeOff(block: Pick<TimeOff, "start_datetime" | "end_datetime">): string {
  // Shifted so that the UTC fields read as clinic time.
  const start = new Date(Date.parse(block.start_datetime) + CLINIC_OFFSET_MS);
  const end = new Date(Date.parse(block.end_datetime) + CLINIC_OFFSET_MS);
  const isMidnight = (date: Date) => date.toISOString().slice(11, 16) === "00:00";
  if (isMidnight(start) && isMidnight(end)) {
    // The stored end is the midnight after the last day off.
    const first = dateFormat.format(start);
    const last = dateFormat.format(new Date(end.getTime() - 1));
    return `${first === last ? first : `${first} to ${last}`}, all day`;
  }
  if (dateFormat.format(start) === dateFormat.format(end)) {
    return `${dateFormat.format(start)}, ${timeFormat.format(start)} to ${timeFormat.format(end)}`;
  }
  return `${dateFormat.format(start)}, ${timeFormat.format(start)} to ${dateFormat.format(end)}, ${timeFormat.format(end)}`;
}
