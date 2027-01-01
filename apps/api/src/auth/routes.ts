import { Request, Response, Router } from "express";
import { Prisma, StaffRole } from "@prisma/client";
import { z } from "zod";
import { actorFrom, recordAudit } from "../audit";
import { prisma } from "../db";
import { config } from "../config";
import { deliverPasswordResetToken } from "./delivery";
import { AuthenticatedRequest, requireAuth } from "./middleware";
import { consentAudit, consentData, consentFields, consentStatus, GUARDIAN_REQUIRED, guardianMissing } from "../privacy/consent";
import { clinicNow } from "../queue/routes";
import { createToken, hashPassword, hashToken, MIN_PASSWORD_LENGTH, verifyPassword } from "./security";

const credentialsSchema = z.object({
  // Validates login and signup fields that require an email and sufficiently long password.
  email: z.string().email(),
  // Requires a syntactically valid email address.
  password: z.string().min(MIN_PASSWORD_LENGTH),
  // Requires the password to meet the shared minimum-length policy.
});
// Completes the reusable credentials validation shape.

const signupSchema = credentialsSchema.extend({
  // Adds patient identity fields to the shared credentials schema.
  full_name: z.string().trim().min(1),
  // Removes surrounding whitespace and requires a non-empty patient name.
  phone_number: z.string().trim().min(1),
  // Removes surrounding whitespace and requires a non-empty phone number.
  date_of_birth: z.coerce.date(),
  // Converts the submitted date value into a JavaScript Date for Prisma.
  ...consentFields,
});
// Completes patient-signup validation.

const staffSchema = credentialsSchema.extend({
  // Adds staff identity and role fields to the shared credentials schema.
  full_name: z.string().trim().min(1),
  // Requires a trimmed, non-empty staff display name.
  phone_number: z.string().trim().min(1),
  // Requires a trimmed, non-empty staff phone number.
  role: z.nativeEnum(StaffRole),
  // Restricts the staff role to one of the Prisma-generated StaffRole enum values.
});
// Completes staff-account creation validation.

const resetSchema = z.object({
  // Defines the fields required to consume a password-reset token.
  token: z.string().min(1),
  // Requires a non-empty raw reset token.
  password: z.string().min(MIN_PASSWORD_LENGTH),
  // Requires the replacement password to meet the security minimum.
});
// Completes password-reset validation.

const maxFailures = 5;
// Sets the number of login failures that triggers temporary account/IP blocking.
const blockDurationMs = 15 * 60 * 1000;
// Defines a 15-minute lockout period in milliseconds.

function setSessionCookie(response: Response, token: string): void {
  // Writes a browser session cookie containing the raw token while keeping it inaccessible to JavaScript.
  const secure = config.NODE_ENV === "production" ? "; Secure" : "";
  // Adds the Secure cookie attribute only in production so local HTTP development remains usable.
  response.setHeader("Set-Cookie", `dq_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${config.SESSION_TTL_HOURS * 3600}${secure}`);
  // Sets cookie security, scope, lifetime, and an optional secure transport requirement.
}
// Completes session-cookie creation.

function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, value: unknown, response: Response): T | undefined {
  // Validates untrusted request input and sends the standard bad-request response on failure.
  const result = schema.safeParse(value);
  // Parses without throwing so validation failures can be converted into HTTP responses.
  if (!result.success) {
    // Branches when Zod found one or more invalid fields.
    response.status(400).json({ error: "Invalid request", details: result.error.flatten() });
    // Sends HTTP 400 together with a field-oriented flattened validation report.
    return undefined;
    // Indicates to the route that validation failed and request processing should stop.
  }
  return result.data;
  // Returns the successfully parsed and normalized value.
}
// Completes generic Zod request parsing.

async function createSession(response: Response, actorType: "patient" | "staff", id: string): Promise<void> {
  // Creates a database session and sends its raw token to the browser as an HttpOnly cookie.
  const token = createToken();
  // Generates a cryptographically random session token.
  await prisma.session.create({
    // Inserts the new session and waits for it to persist.
    data: {
      // Maps the session fields to Prisma creation values.
      token_hash: hashToken(token),
      // Stores only a SHA-256 hash so possession of the database cannot reveal raw bearer tokens.
      actor_type: actorType,
      // Records whether the session belongs to a patient or staff member.
      patient_id: actorType === "patient" ? id : undefined,
      // Associates the session with a patient only for patient actor types.
      staff_id: actorType === "staff" ? id : undefined,
      // Associates the session with a staff member only for staff actor types.
      expires_at: new Date(Date.now() + config.SESSION_TTL_HOURS * 60 * 60 * 1000),
      // Calculates the absolute expiration timestamp from the configured lifetime.
    },
    // Completes session creation data.
  });
  // Finishes writing the session row.
  setSessionCookie(response, token);
  // Sends the raw token to the browser because only that browser copy authenticates requests.
}
// Completes database session creation.

// An explicit select, so the password hash can never reach a response.
const staffSelection = {
  staff_id: true,
  full_name: true,
  email: true,
  phone_number: true,
  is_active: true,
  created_at: true,
  provisioner: { select: { full_name: true } },
} satisfies Prisma.StaffSelect;

function presentStaff(staff: Prisma.StaffGetPayload<{ select: typeof staffSelection }>) {
  const { provisioner, ...fields } = staff;
  return { ...fields, added_by: provisioner?.full_name ?? null };
}

type ActiveChange =
  | { kind: "ok"; changed: boolean; staff: ReturnType<typeof presentStaff> }
  | { kind: "missing" }
  | { kind: "last" }
  | { kind: "actor" };

/** Activates or deactivates an admin, never leaving the clinic without an active one. */
async function setStaffActive(actorId: string, staffId: string, isActive: boolean): Promise<ActiveChange> {
  return prisma.$transaction(async (transaction) => {
    // Locking the active admins makes two admins deactivating each other take turns.
    const active = await transaction.$queryRaw<{ staff_id: string }[]>`
      SELECT "staff_id" FROM "Staff" WHERE "is_active" AND "role" = 'admin' ORDER BY "staff_id" FOR UPDATE`;
    const target = await transaction.staff.findUnique({ where: { staff_id: staffId } });
    if (!target) return { kind: "missing" };
    if (!isActive) {
      if (target.is_active && active.length <= 1) return { kind: "last" };
      // The signed-in admin may have been deactivated while waiting for the lock.
      if (!active.some((admin) => admin.staff_id === actorId)) return { kind: "actor" };
      await transaction.session.updateMany({
        where: { staff_id: staffId, revoked_at: null },
        data: { revoked_at: new Date() },
      });
    }
    const staff = await transaction.staff.update({
      where: { staff_id: staffId },
      data: { is_active: isActive },
      select: staffSelection,
    });
    return { kind: "ok", changed: target.is_active !== isActive, staff: presentStaff(staff) };
  });
}

export function createAuthRouter(): Router {
  const router = Router();

  router.post("/signup", async (request, response) => {
    const input = parse(signupSchema, request.body, response);
    if (!input) return;
    const { password, full_name, phone_number, date_of_birth } = input;
    const now = clinicNow();
    if (guardianMissing(input, date_of_birth, now)) {
      response.status(400).json({ error: GUARDIAN_REQUIRED });
      return;
    }
    const email = input.email.toLowerCase();
    // Login looks for patients first, so a patient sharing an admin's email would lock the admin out.
    const existing =
      (await prisma.patient.findUnique({ where: { email } })) ??
      (await prisma.staff.findUnique({ where: { email } }));
    if (existing) {
      response.status(409).json({ error: "Email is already registered" });
      return;
    }
    const patient = await prisma.patient.create({
      data: {
        full_name,
        phone_number,
        date_of_birth,
        email,
        password_hash: await hashPassword(password),
        ...consentData(input, date_of_birth, now),
      },
    });
    await createSession(response, "patient", patient.patient_id);
    await recordAudit({ type: "patient", id: patient.patient_id, ip: request.ip }, "auth.signup", "POST", "/auth/signup", consentAudit(input));
    response.status(201).json({ user: { id: patient.patient_id, role: "patient" } });
  });

  router.post("/login", async (request, response) => {
    const input = parse(credentialsSchema, request.body, response);
    if (!input) return;
    const key = `${request.ip}:${input.email.toLowerCase()}`;
    const now = new Date();
    const attempt = await prisma.loginAttempt.findUnique({ where: { attempt_key: key } });
    if (attempt?.blocked_until && attempt.blocked_until > now) {
      response.status(429).json({ error: "Too many login attempts" });
      return;
    }
    const patient = await prisma.patient.findUnique({ where: { email: input.email.toLowerCase() } });
    const staff = patient ? null : await prisma.staff.findUnique({ where: { email: input.email.toLowerCase() } });
    const valid = patient
      ? patient.account_status !== "suspended" && await verifyPassword(patient.password_hash, input.password)
      : staff
        ? staff.is_active && await verifyPassword(staff.password_hash, input.password)
        : false;
    if (!valid) {
      const failures = (attempt?.failures ?? 0) + 1;
      await prisma.loginAttempt.upsert({
        where: { attempt_key: key },
        create: {
          attempt_key: key,
          failures,
          blocked_until: failures >= maxFailures ? new Date(Date.now() + blockDurationMs) : null,
        },
        update: {
          failures,
          blocked_until: failures >= maxFailures ? new Date(Date.now() + blockDurationMs) : null,
        },
      });
      response.status(401).json({ error: "Invalid email or password" });
      return;
    }
    if (attempt) {
      await prisma.loginAttempt.delete({ where: { attempt_key: key } });
    }
    await createSession(response, patient ? "patient" : "staff", patient?.patient_id ?? staff!.staff_id);
    await recordAudit(
      patient
        ? { type: "patient", id: patient.patient_id, ip: request.ip }
        : { type: "staff", id: staff!.staff_id, ip: request.ip },
      "auth.login",
      "POST",
      "/auth/login",
      {},
    );
    response.json({ user: { id: patient?.patient_id ?? staff!.staff_id, role: patient ? "patient" : staff!.role } });
  });

  router.post("/logout", requireAuth(), async (request: Request, response) => {
    const token = request.header("cookie")?.match(/(?:^|;\s*)dq_session=([^;]+)/)?.[1];
    if (token) await prisma.session.updateMany({ where: { token_hash: hashToken(token), revoked_at: null }, data: { revoked_at: new Date() } });
    response.setHeader("Set-Cookie", "dq_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
    await recordAudit(actorFrom(request), "auth.logout", "POST", "/auth/logout", {});
    response.status(204).send();
  });

  router.get("/me", requireAuth(), async (request: AuthenticatedRequest, response) => {
    // OQ-19 (partial): the client needs the current actor identity/role so it
    // can gate admin-only actions; ownership is still enforced server-side.
    const { patientId, staffId, role } = request.auth!;
    if (!patientId) {
      response.json({ user: { id: staffId, role } });
      return;
    }
    const patient = await prisma.patient.findUniqueOrThrow({
      where: { patient_id: patientId },
      select: { date_of_birth: true, privacy_notice_version: true, consent_guardian_name: true },
    });
    response.json({ user: { id: patientId, role: "patient", ...consentStatus(patient, clinicNow()) } });
  });

  router.post("/staff/create", requireAuth([StaffRole.admin]), async (request: AuthenticatedRequest, response) => {
    const input = parse(staffSchema, request.body, response);
    if (!input) return;
    const { password, ...staffInput } = input;
    const email = input.email.toLowerCase();
    // Login looks for patients first, so an admin sharing a patient's email could never sign in.
    const existing =
      (await prisma.staff.findUnique({ where: { email } })) ??
      (await prisma.patient.findUnique({ where: { email } }));
    if (existing) {
      response.status(409).json({ error: "Email is already registered" });
      return;
    }
    const data = {
      ...staffInput,
      email,
      password_hash: await hashPassword(password),
      provisioned_by: request.auth!.staffId,
    };
    const staff = await prisma.staff.create({ data }).catch((error: unknown) => {
      // Two requests can pass the check above; the unique index refuses the second.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return null;
      throw error;
    });
    if (!staff) {
      response.status(409).json({ error: "Email is already registered" });
      return;
    }
    await recordAudit(actorFrom(request), "staff.create", "POST", "/auth/staff/create", {
      staff_id: staff.staff_id,
      role: staff.role,
    });
    response.status(201).json({ staff: { id: staff.staff_id, role: staff.role } });
  });

  router.get("/staff", requireAuth([StaffRole.admin]), async (_request, response) => {
    const staff = await prisma.staff.findMany({
      where: { role: StaffRole.admin },
      select: staffSelection,
      orderBy: [{ created_at: "asc" }, { staff_id: "asc" }],
    });
    response.json({ staff: staff.map(presentStaff) });
  });

  router.patch("/staff/:id", requireAuth([StaffRole.admin]), async (request: AuthenticatedRequest, response) => {
    const id = z.string().uuid().safeParse(request.params.id);
    if (!id.success) {
      response.status(400).json({ error: "Invalid staff id" });
      return;
    }
    const input = parse(z.object({ is_active: z.boolean() }), request.body, response);
    if (!input) return;
    const actorId = request.auth!.staffId!;
    const staffId = id.data.toLowerCase();
    if (!input.is_active && staffId === actorId) {
      response.status(409).json({ error: "You can't deactivate your own account" });
      return;
    }
    const result = await setStaffActive(actorId, staffId, input.is_active);
    if (result.kind === "missing") {
      response.status(404).json({ error: "Admin account not found" });
      return;
    }
    if (result.kind === "last") {
      response.status(409).json({ error: "At least one admin must stay active" });
      return;
    }
    if (result.kind === "actor") {
      response.status(403).json({ error: "Insufficient permissions" });
      return;
    }
    if (result.changed) {
      await recordAudit(
        actorFrom(request),
        input.is_active ? "staff.activate" : "staff.deactivate",
        "PATCH",
        `/auth/staff/${staffId}`,
        { staff_id: staffId, is_active: input.is_active },
      );
    }
    response.json({ staff: result.staff });
  });

  router.post("/forgot-password", async (request, response) => {
    const input = parse(z.object({ email: z.string().email() }), request.body, response);
    if (!input) return;
    const email = input.email.toLowerCase();
    const patient = await prisma.patient.findUnique({ where: { email } });
    const staff = patient ? null : await prisma.staff.findUnique({ where: { email } });
    if (patient || staff) {
      const rawToken = createToken();
      await prisma.passwordResetToken.create({
        data: {
          token_hash: hashToken(rawToken),
          patient_id: patient?.patient_id,
          staff_id: staff?.staff_id,
          expires_at: new Date(Date.now() + config.RESET_TOKEN_TTL_MINUTES * 60 * 1000),
        },
      });
      deliverPasswordResetToken({ email, token: rawToken });
      // Only known accounts reach here; the response below is identical either way.
      await recordAudit(
        patient
          ? { type: "patient", id: patient.patient_id, ip: request.ip }
          : { type: "staff", id: staff!.staff_id, ip: request.ip },
        "auth.password_reset_requested",
        "POST",
        "/auth/forgot-password",
        {},
      );
    }
    response.status(202).json({ message: "If the account exists, reset instructions have been sent" });
  });

  router.post("/reset-password", async (request, response) => {
    const input = parse(resetSchema, request.body, response);
    if (!input) return;
    const reset = await prisma.passwordResetToken.findUnique({ where: { token_hash: hashToken(input.token) } });
    if (!reset || reset.consumed_at || reset.expires_at <= new Date()) {
      response.status(400).json({ error: "Invalid or expired reset token" });
      return;
    }
    const password_hash = await hashPassword(input.password);
    await prisma.$transaction([
      reset.patient_id
        ? prisma.patient.update({ where: { patient_id: reset.patient_id }, data: { password_hash } })
        : prisma.staff.update({ where: { staff_id: reset.staff_id! }, data: { password_hash } }),
      prisma.passwordResetToken.update({ where: { token_id: reset.token_id }, data: { consumed_at: new Date() } }),
      // FR-AUTH-10: whoever knew the old password may still be signed in.
      prisma.session.updateMany({
        where: {
          ...(reset.patient_id ? { patient_id: reset.patient_id } : { staff_id: reset.staff_id! }),
          revoked_at: null,
        },
        data: { revoked_at: new Date() },
      }),
    ]);
    await recordAudit(
      reset.patient_id
        ? { type: "patient", id: reset.patient_id, ip: request.ip }
        : { type: "staff", id: reset.staff_id!, ip: request.ip },
      "auth.password_reset",
      "POST",
      "/auth/reset-password",
      {},
    );
    response.status(204).send();
  });

  return router;
}
