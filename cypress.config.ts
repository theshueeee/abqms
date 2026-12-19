import { PrismaClient } from "@prisma/client";
import { defineConfig } from "cypress";

/** Lets end-to-end tests confirm what was stored. Only ever connects to a local database. */
async function findQueueTicket(ticketId: string) {
  const url = process.env.E2E_DATABASE_URL;
  if (!url || !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
    throw new Error("E2E_DATABASE_URL must point to a local database.");
  }
  const prisma = new PrismaClient({ datasourceUrl: url });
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
      on("task", { findQueueTicket });
    },
  },
});
