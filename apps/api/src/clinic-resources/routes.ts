import { Prisma, StaffRole } from "@prisma/client";
import { Response, Router } from "express";
import { z } from "zod";
import { actorFrom, recordAudit } from "../audit";
import { AuthenticatedRequest, requireAuth } from "../auth/middleware";
import { ClinicResource, doctorResource, roomResource } from "./service";

const nameSchema = z.string().trim().min(1).max(100);
const idSchema = z.string().uuid();

function parseName(resource: ClinicResource, body: unknown, response: Response): string | undefined {
  const result = z.object({ [resource.nameField]: nameSchema }).safeParse(body);
  if (!result.success) {
    response.status(400).json({ error: "Invalid request", details: result.error.flatten() });
    return undefined;
  }
  return result.data[resource.nameField];
}

function parseId(resource: ClinicResource, request: AuthenticatedRequest, response: Response): string | undefined {
  const result = idSchema.safeParse(request.params.id);
  if (!result.success) {
    response.status(400).json({ error: `Invalid ${resource.label} id` });
    return undefined;
  }
  return result.data;
}

function handleFailure(resource: ClinicResource, action: string, error: unknown, response: Response): void {
  const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;
  if (code === "P2002") {
    response.status(409).json({ error: `A ${resource.label} with this name already exists` });
    return;
  }
  if (code === "P2025") {
    sendMissing(resource, response);
    return;
  }
  console.error(`Unable to ${action} ${resource.label}`, error);
  response.status(500).json({ error: `Unable to ${action} ${resource.label}` });
}

function sendMissing(resource: ClinicResource, response: Response): void {
  const label = resource.label === "doctor" ? "Doctor" : "Room";
  response.status(404).json({ error: `${label} not found` });
}

function registerWriteRoutes(router: Router, resource: ClinicResource): void {
  const path = `/${resource.label}s`;
  const adminOnly = requireAuth([StaffRole.admin]);

  router.post(path, adminOnly, async (request: AuthenticatedRequest, response) => {
    const name = parseName(resource, request.body, response);
    if (name === undefined) return;
    try {
      const { id, row } = await resource.create(name);
      await recordAudit(actorFrom(request), `${resource.label}.create`, "POST", path, { id, name });
      response.status(201).json({ [resource.label]: row });
    } catch (error) {
      handleFailure(resource, "create", error, response);
    }
  });

  router.patch(`${path}/:id`, adminOnly, async (request: AuthenticatedRequest, response) => {
    const id = parseId(resource, request, response);
    if (id === undefined) return;
    const name = parseName(resource, request.body, response);
    if (name === undefined) return;
    try {
      const row = await resource.rename(id, name);
      await recordAudit(actorFrom(request), `${resource.label}.update`, "PATCH", `${path}/${id}`, { id, name });
      response.json({ [resource.label]: row });
    } catch (error) {
      handleFailure(resource, "update", error, response);
    }
  });

  router.delete(`${path}/:id`, adminOnly, async (request: AuthenticatedRequest, response) => {
    const id = parseId(resource, request, response);
    if (id === undefined) return;
    try {
      const result = await resource.remove(id);
      if (result.kind === "missing") {
        sendMissing(resource, response);
        return;
      }
      if (result.kind === "blocked") {
        response.status(409).json({
          error: `${result.name} cannot be deleted while it has active work`,
          blocking: result.blocking,
        });
        return;
      }
      await recordAudit(actorFrom(request), `${resource.label}.delete`, "DELETE", `${path}/${id}`, { id });
      response.status(204).end();
    } catch (error) {
      handleFailure(resource, "delete", error, response);
    }
  });
}

/** Doctors and rooms: any signed-in user can list them, only admins can change them (F-17). */
export function createClinicResourcesRouter(): Router {
  const router = Router();
  for (const resource of [doctorResource, roomResource]) {
    router.get(`/${resource.label}s`, requireAuth(), async (_request, response) => {
      try {
        response.json({ [`${resource.label}s`]: await resource.list() });
      } catch (error) {
        handleFailure(resource, "list", error, response);
      }
    });
    registerWriteRoutes(router, resource);
  }
  return router;
}
