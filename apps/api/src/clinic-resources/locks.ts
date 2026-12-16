import { Prisma } from "@prisma/client";

/**
 * Row locks keep work from being assigned to a doctor or room while it is being deleted (FR-CLIN-10).
 *
 * The doctor-day advisory lock is not enough here: a room is shared by several doctors, and a booking
 * may be for another day than the one the delete runs on. Assigning work takes a shared lock, so
 * registrations do not wait for each other; deleting takes an exclusive one.
 *
 * Take any doctor-day advisory lock before these, and the doctor before the room, to avoid deadlocks.
 */
export async function lockActiveDoctor(
  transaction: Prisma.TransactionClient,
  doctorId: string,
): Promise<boolean> {
  const rows = await transaction.$queryRaw<unknown[]>`
    SELECT "doctor_id" FROM "Doctor"
    WHERE "doctor_id" = ${doctorId}::uuid AND "deleted_at" IS NULL
    FOR SHARE`;
  return rows.length > 0;
}

export async function lockActiveRoom(
  transaction: Prisma.TransactionClient,
  roomId: string,
): Promise<boolean> {
  const rows = await transaction.$queryRaw<unknown[]>`
    SELECT "room_id" FROM "Room"
    WHERE "room_id" = ${roomId}::uuid AND "deleted_at" IS NULL
    FOR SHARE`;
  return rows.length > 0;
}

export async function lockDoctorForDelete(
  transaction: Prisma.TransactionClient,
  doctorId: string,
): Promise<string | undefined> {
  const rows = await transaction.$queryRaw<Array<{ full_name: string }>>`
    SELECT "full_name" FROM "Doctor"
    WHERE "doctor_id" = ${doctorId}::uuid AND "deleted_at" IS NULL
    FOR UPDATE`;
  return rows[0]?.full_name;
}

export async function lockRoomForDelete(
  transaction: Prisma.TransactionClient,
  roomId: string,
): Promise<string | undefined> {
  const rows = await transaction.$queryRaw<Array<{ name: string }>>`
    SELECT "name" FROM "Room"
    WHERE "room_id" = ${roomId}::uuid AND "deleted_at" IS NULL
    FOR UPDATE`;
  return rows[0]?.name;
}
