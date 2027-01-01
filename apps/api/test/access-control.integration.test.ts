import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import type { Router } from "express";
import { createAccountsRouter } from "../src/accounts/routes";
import { createApp } from "../src/app";
import { createAppointmentsRouter } from "../src/appointments/routes";
import { createAuthRouter } from "../src/auth/routes";
import { createClinicResourcesRouter } from "../src/clinic-resources/routes";
import { prisma } from "../src/db";
import { createPatientsRouter } from "../src/patients/routes";
import { createQueueRouter } from "../src/queue/routes";
import { createReferenceRouter } from "../src/reference/routes";
import { createAuditRouter } from "../src/audit/routes";
import { createAnalyticsRouter } from "../src/analytics/routes";
import { createNotificationsRouter } from "../src/notifications/routes";
import { createServicesRouter } from "../src/services/routes";
import { createTimeblocksRouter } from "../src/timeblocks/routes";
import { createWalkinRouter } from "../src/walkin/routes";
import { hashPassword } from "../src/auth/security";

// FR-STAFF-06 and FR-STAFF-07: who may call each route. A new route fails here until it is listed.
type Access = "public" | "signed-in" | "patient" | "admin";

const routes: Record<Access, string[]> = {
  public: [
    "GET /health",
    "POST /auth/signup",
    "POST /auth/login",
    "POST /auth/forgot-password",
    "POST /auth/reset-password",
    "GET /notifications/vapid-public-key",
  ],
  "signed-in": [
    "POST /auth/logout",
    "GET /auth/me",
    "GET /appointment-types",
    "GET /cancellation-reasons",
    "GET /doctors",
    "GET /rooms",
    "GET /timeblocks",
    "GET /appointments",
    "POST /appointments",
    "GET /appointments/availability",
    "GET /appointments/policy-limits",
    "POST /appointments/:id/checkin",
    "PATCH /appointments/:id/reschedule",
    "PATCH /appointments/:id/cancel",
  ],
  patient: [
    "GET /queue/live/:doctor_id",
    "GET /patients/me/records",
    "POST /patients/me/consent",
    "GET /patients/me",
    "PATCH /patients/me",
    "PUT /patients/me/ai-consent",
    "POST /patients/me/erase",
    "POST /notifications/subscriptions",
    "DELETE /notifications/subscriptions",
  ],
  admin: [
    "POST /auth/staff/create",
    "GET /auth/staff",
    "PATCH /auth/staff/:id",
    "GET /appointment-types/all",
    "POST /appointment-types",
    "PATCH /appointment-types/:id",
    "POST /walkin/ocr",
    "POST /walkin/register",
    "GET /accounts/flagged",
    "GET /accounts/suspended",
    "PATCH /accounts/:id/suspend",
    "PATCH /accounts/:id/reinstate",
    "GET /accounts/review",
    "GET /accounts/:id/timeline",
    "PATCH /accounts/:id/warn",
    "PATCH /accounts/:id/keep-suspended",
    "PATCH /accounts/:id/flag",
    "PATCH /accounts/:id/dismiss-suggestion",
    "POST /accounts/:id/ai-summary",
    "POST /accounts/:id/erase",
    "POST /timeblocks",
    "DELETE /timeblocks/:id",
    "POST /doctors",
    "PATCH /doctors/:id",
    "DELETE /doctors/:id",
    "POST /rooms",
    "PATCH /rooms/:id",
    "DELETE /rooms/:id",
    "GET /queue/master-view",
    "POST /queue/call-next",
    "GET /queue/emergency-override/preview",
    "POST /queue/emergency-override",
    "GET /appointments/schedule",
    "GET /patients/search",
    "GET /patients/inactive",
    "POST /appointments/:id/follow-up",
    "GET /audit-logs",
    "GET /analytics/dashboard",
  ],
};

// The same routers, under the same prefixes, as src/app.ts.
const mounted: [string, () => Router][] = [
  ["/auth", createAuthRouter],
  ["/timeblocks", createTimeblocksRouter],
  ["/appointments", createAppointmentsRouter],
  ["/accounts", createAccountsRouter],
  ["/walkin", createWalkinRouter],
  ["/queue", createQueueRouter],
  ["/patients", createPatientsRouter],
  ["", createClinicResourcesRouter],
  ["", createServicesRouter],
  ["", createReferenceRouter],
  ["/audit-logs", createAuditRouter],
  ["/analytics", createAnalyticsRouter],
  ["/notifications", createNotificationsRouter],
];

type Layer = { name: string; route?: { path: string; methods: Record<string, boolean> } };

function declaredIn(layers: Layer[], prefix: string): string[] {
  return layers.flatMap(({ route }) => {
    if (!route) return [];
    const path = `${prefix}${route.path === "/" ? "" : route.path}`.replace(/^\/api/, "");
    return Object.keys(route.methods).map((method) => `${method.toUpperCase()} ${path}`);
  });
}

const marker = `access-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const password = "correct horse battery staple";
const unknownId = "00000000-0000-4000-8000-000000000000";
let server: Server;
let baseUrl: string;
let patientCookie: string;
let adminCookie: string;

async function call(route: string, cookie?: string): Promise<number> {
  const [method, path] = route.split(" ");
  const response = await fetch(`${baseUrl}/api${path.replace(/:\w+/g, unknownId)}`, {
    method,
    headers: cookie ? { cookie } : {},
  });
  await response.arrayBuffer();
  return response.status;
}

async function signIn(email: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, "expected a session cookie");
  return cookie;
}

before(async () => {
  server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;

  const person = { full_name: "Access Test", phone_number: "0123456789", password_hash: await hashPassword(password) };
  await prisma.patient.create({
    data: { ...person, email: `${marker}-patient@example.com`, date_of_birth: new Date("1998-01-01") },
  });
  await prisma.staff.create({ data: { ...person, email: `${marker}-admin@example.com`, role: "admin" } });
  patientCookie = await signIn(`${marker}-patient@example.com`);
  adminCookie = await signIn(`${marker}-admin@example.com`);
});

after(async () => {
  const mine = { email: { startsWith: marker } };
  await prisma.session.deleteMany({ where: { OR: [{ patient: mine }, { staff: mine }] } });
  await prisma.patient.deleteMany({ where: mine });
  await prisma.staff.deleteMany({ where: mine });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

test("every declared route is listed in the access table", () => {
  const app = createApp() as unknown as { router: { stack: Layer[] } };
  const mountedCount = app.router.stack.filter((layer) => layer.name === "router").length;
  assert.equal(mountedCount, mounted.length, "a router was added to app.ts but not to this test");

  const declared = [
    ...declaredIn(app.router.stack, ""),
    ...mounted.flatMap(([prefix, create]) =>
      declaredIn((create() as unknown as { stack: Layer[] }).stack, prefix),
    ),
  ];
  assert.deepEqual(declared.sort(), Object.values(routes).flat().sort());
});

test("public routes need no session", async () => {
  for (const route of routes.public) {
    assert.ok(![401, 403].includes(await call(route)), route);
  }
});

test("every other route refuses a call without a session", async () => {
  for (const route of [...routes["signed-in"], ...routes.patient, ...routes.admin]) {
    assert.equal(await call(route), 401, route);
  }
});

test("admin routes refuse a patient, and patient routes refuse an admin", async () => {
  for (const route of routes.admin) {
    assert.equal(await call(route, patientCookie), 403, route);
  }
  for (const route of routes.patient) {
    assert.equal(await call(route, adminCookie), 403, route);
  }
});
