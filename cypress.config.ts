import { PrismaClient } from "@prisma/client";
import { defineConfig } from "cypress";

/** Test tasks may only ever connect to a local database. */
function localDatabase(): PrismaClient {
  const url = process.env.E2E_DATABASE_URL;
  if (!url || !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
    throw new Error("E2E_DATABASE_URL must point to a local database.");
  }
  return new PrismaClient({ datasourceUrl: url });
}

/** Finishes one ticket directly; call-next (F-09) would also start the next patient, which the F-08 spec does not want. */
async function completeQueueTicket(ticketId: string) {
  const prisma = localDatabase();
  try {
    await prisma.queueTicket.update({
      where: { ticket_id: ticketId },
      data: { queue_status: "completed", completed_at: new Date(), appointment: { update: { status: "completed" } } },
    });
    return null;
  } finally {
    await prisma.$disconnect();
  }
}

/** Lets end-to-end tests confirm what was stored. */
async function findQueueTicket(ticketId: string) {
  const prisma = localDatabase();
  try {
    const ticket = await prisma.queueTicket.findUnique({
      where: { ticket_id: ticketId },
      include: { appointment: { select: { booking_channel: true, status: true } } },
    });
    if (!ticket) return null;
    const { appointment, ...fields } = ticket;
    return { ...fields, booking_channel: appointment.booking_channel, appointment_status: appointment.status };
  } finally {
    await prisma.$disconnect();
  }
}

export default defineConfig({
  e2e: {
    baseUrl: "http://localhost:4000",
    specPattern: "cypress/e2e/**/*.cy.ts",
    supportFile: false,
    setupNodeEvents(on) {
      on("task", { findQueueTicket, completeQueueTicket });
    },
  },
});
