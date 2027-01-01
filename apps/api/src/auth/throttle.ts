import { prisma } from "../db";

// FR-AUTH-07: wrong passwords are counted per address and email, at sign-in and wherever a password is asked again.

const MAX_FAILURES = 5;
const BLOCK_MS = 15 * 60 * 1000;

export const attemptKey = (ip: string | undefined, email: string): string => `${ip}:${email.toLowerCase()}`;

export async function isBlocked(key: string): Promise<boolean> {
  const attempt = await prisma.loginAttempt.findUnique({ where: { attempt_key: key } });
  return Boolean(attempt?.blocked_until && attempt.blocked_until > new Date());
}

export async function recordFailure(key: string): Promise<void> {
  const attempt = await prisma.loginAttempt.findUnique({ where: { attempt_key: key } });
  const failures = (attempt?.failures ?? 0) + 1;
  const data = { failures, blocked_until: failures >= MAX_FAILURES ? new Date(Date.now() + BLOCK_MS) : null };
  await prisma.loginAttempt.upsert({ where: { attempt_key: key }, create: { attempt_key: key, ...data }, update: data });
}

export async function clearFailures(key: string): Promise<void> {
  await prisma.loginAttempt.deleteMany({ where: { attempt_key: key } });
}
