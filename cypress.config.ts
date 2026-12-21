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

/**
 * F-10: overrides through the real API with an admin session cookie, from Node, so a spec can keep a
 * patient signed in to the browser while an admin acts.
 */
async function emergencyOverride({ cookie, ticketId, reason }: { cookie: string; ticketId: string; reason: string }) {
  const api = "http://localhost:3000/api/queue/emergency-override";
  const preview = await fetch(`${api}/preview?ticket_id=${ticketId}`, { headers: { cookie } });
  if (!preview.ok) throw new Error(`Preview failed: ${preview.status}`);
  const { waiting_ticket_ids } = (await preview.json()) as { waiting_ticket_ids: string[] };
  const response = await fetch(api, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ ticket_id: ticketId, reason, expected_waiting_ticket_ids: waiting_ticket_ids }),
  });
  if (!response.ok) throw new Error(`Override failed: ${response.status}`);
  return null;
}

export default defineConfig({
  e2e: {
    baseUrl: "http://localhost:4000",
    specPattern: "cypress/e2e/**/*.cy.ts",
    supportFile: false,
    setupNodeEvents(on) {
      on("task", { findQueueTicket, completeQueueTicket, emergencyOverride });
    },
  },
});
