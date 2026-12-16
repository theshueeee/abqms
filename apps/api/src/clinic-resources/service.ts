import { AppointmentStatus } from "@prisma/client";
import { prisma } from "../db";
import { ACTIVE_QUEUE_STATUSES, clinicNow, queueDateFor } from "../queue/routes";
import { lockDoctorForDelete, lockRoomForDelete } from "./locks";

export const doctorSelection = { doctor_id: true, full_name: true } as const;
const roomSelection = { room_id: true, name: true } as const;

type DeleteResult =
  | { kind: "deleted" }
  | { kind: "missing" }
  | { kind: "blocked"; name: string; blocking: Record<string, number> };

/** The operations the routes need, so doctors and rooms share one set of handlers. */
export type ClinicResource = {
  label: "doctor" | "room";
  nameField: "full_name" | "name";
  list: () => Promise<unknown[]>;
  create: (name: string) => Promise<{ id: string; row: unknown }>;
  rename: (id: string, name: string) => Promise<unknown>;
  remove: (id: string) => Promise<DeleteResult>;
};

export const doctorResource: ClinicResource = {
  label: "doctor",
  nameField: "full_name",
  list: () => prisma.doctor.findMany({
    where: { deleted_at: null },
    select: doctorSelection,
    orderBy: { full_name: "asc" },
  }),
  create: async (name) => {
    const row = await prisma.doctor.create({ data: { full_name: name }, select: doctorSelection });
    return { id: row.doctor_id, row };
  },
  rename: (id, name) => prisma.doctor.update({
    where: { doctor_id: id, deleted_at: null },
    data: { full_name: name },
    select: doctorSelection,
  }),
  remove: (id) => prisma.$transaction(async (transaction) => {
    const name = await lockDoctorForDelete(transaction, id);
    if (name === undefined) return { kind: "missing" };

    const now = clinicNow();
    const activeTickets = await transaction.queueTicket.count({
      where: {
        doctor_id: id,
        queue_date: queueDateFor(now),
        queue_status: { in: ACTIVE_QUEUE_STATUSES },
      },
    });
    const upcomingAppointments = await transaction.appointment.count({
      where: {
        doctor_id: id,
        status: { in: [AppointmentStatus.pending, AppointmentStatus.confirmed] },
        scheduled_datetime: { gte: now },
      },
    });
    if (activeTickets > 0 || upcomingAppointments > 0) {
      return {
        kind: "blocked",
        name,
        blocking: { active_tickets: activeTickets, upcoming_appointments: upcomingAppointments },
      };
    }
    await transaction.doctor.update({ where: { doctor_id: id }, data: { deleted_at: new Date() } });
    return { kind: "deleted" };
  }),
};

export const roomResource: ClinicResource = {
  label: "room",
  nameField: "name",
  list: () => prisma.room.findMany({
    where: { deleted_at: null },
    select: roomSelection,
    orderBy: { name: "asc" },
  }),
  create: async (name) => {
    const row = await prisma.room.create({ data: { name }, select: roomSelection });
    return { id: row.room_id, row };
  },
  rename: (id, name) => prisma.room.update({
    where: { room_id: id, deleted_at: null },
    data: { name },
    select: roomSelection,
  }),
  remove: (id) => prisma.$transaction(async (transaction) => {
    const name = await lockRoomForDelete(transaction, id);
    if (name === undefined) return { kind: "missing" };

    const activeTickets = await transaction.queueTicket.count({
      where: {
        room_id: id,
        queue_date: queueDateFor(clinicNow()),
        queue_status: { in: ACTIVE_QUEUE_STATUSES },
      },
    });
    if (activeTickets > 0) {
      return { kind: "blocked", name, blocking: { active_tickets: activeTickets } };
    }
    await transaction.room.update({ where: { room_id: id }, data: { deleted_at: new Date() } });
    return { kind: "deleted" };
  }),
};
