/**
 * F-10 emergency override ordering. Pure, so the arithmetic can be tested without a database.
 *
 * The overridden ticket goes behind emergencies already waiting and ahead of every ordinary waiting ticket
 * (decision 1). A ticket that moves back waits longer by the overridden ticket's service duration, the same
 * arithmetic as the F-08 wait estimate (the sum of service durations ahead).
 */

export type WaitingTicket = {
  ticket_id: string;
  is_emergency_override: boolean;
  duration_minutes: number;
};

export type PlaceChange = { ticket_id: string; current_place: number; new_place: number };

export type OverridePlan = {
  /** The waiting tickets in their new order. */
  order: string[];
  target: PlaceChange;
  /** Tickets that move back, in their new order, each with the extra wait. */
  displaced: (PlaceChange & { delay_minutes: number })[];
};

/** `waiting` is today's waiting/called tickets in queue order; places count from 1. */
export function planOverride(waiting: WaitingTicket[], targetId: string): OverridePlan {
  const target = waiting.find((ticket) => ticket.ticket_id === targetId);
  if (!target) throw new Error("Target ticket is not waiting");
  const others = waiting.filter((ticket) => ticket.ticket_id !== targetId);
  const order = [
    ...others.filter((ticket) => ticket.is_emergency_override),
    target,
    ...others.filter((ticket) => !ticket.is_emergency_override),
  ].map((ticket) => ticket.ticket_id);

  const oldPlace = new Map(waiting.map((ticket, index) => [ticket.ticket_id, index + 1]));
  const newPlace = new Map(order.map((id, index) => [id, index + 1]));
  const displaced = order
    .filter((id) => id !== targetId && newPlace.get(id)! > oldPlace.get(id)!)
    .map((id) => ({
      ticket_id: id,
      current_place: oldPlace.get(id)!,
      new_place: newPlace.get(id)!,
      delay_minutes: target.duration_minutes,
    }));

  return {
    order,
    target: { ticket_id: targetId, current_place: oldPlace.get(targetId)!, new_place: newPlace.get(targetId)! },
    displaced,
  };
}

/** Consecutive positions for the new order, behind the ticket in consultation (or from 1). */
export function renumber(order: string[], inProgressPosition: number | null): Map<string, number> {
  const base = (inProgressPosition ?? 0) + 1;
  return new Map(order.map((id, index) => [id, base + index]));
}
