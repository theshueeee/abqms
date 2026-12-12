import { PrismaClient } from "@prisma/client";
// Imports Prisma's generated client, which provides typed database operations for this application.

export const prisma = new PrismaClient();
// Creates one reusable Prisma connection/client instance to prevent duplicate database clients.
