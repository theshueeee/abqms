import { prisma } from "../db";
import { retentionCutoff } from "./inactive";

// F-24 FR-RET-02: deletes security records that have done their job. The API runs it at startup and
// every hour (server.ts). Patients are never deleted automatically.

export const CLEANUP_INTERVAL_MS = 60 * 60_000;
const LOGIN_ATTEMPT_MS = 24 * 60 * 60_000;

export type CleanupCounts = { sessions: number; reset_tokens: number; login_attempts: number; audit_addresses: number };

export async function cleanUp(now: Date): Promise<CleanupCounts> {
  const sessions = await prisma.session.deleteMany({
    where: { OR: [{ expires_at: { lte: now } }, { revoked_at: { not: null } }] },
  });
  const tokens = await prisma.passwordResetToken.deleteMany({
    where: { OR: [{ expires_at: { lte: now } }, { consumed_at: { not: null } }] },
  });
  const attempts = await prisma.loginAttempt.deleteMany({
    where: { updated_at: { lt: new Date(now.getTime() - LOGIN_ATTEMPT_MS) } },
  });
  // The audit rows stay (FR-AUDIT-08); only the address goes.
  const addresses = await prisma.auditLog.updateMany({
    where: { created_at: { lt: retentionCutoff(now) }, ip_address: { not: null } },
    data: { ip_address: null },
  });
  return {
    sessions: sessions.count,
    reset_tokens: tokens.count,
    login_attempts: attempts.count,
    audit_addresses: addresses.count,
  };
}

/**
 * Runs the cleanup now and then every `intervalMs`. A run never overlaps the previous one, and a failed
 * run is logged and retried on the next tick. Returns a function that stops the timer.
 */
export function startCleanup(
  intervalMs = CLEANUP_INTERVAL_MS,
  run: (now: Date) => Promise<CleanupCounts> = cleanUp,
): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const counts = await run(new Date());
      if (Object.values(counts).some((count) => count > 0)) console.info("Retention cleanup", counts);
    } catch (error) {
      console.error("Retention cleanup failed", error);
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
