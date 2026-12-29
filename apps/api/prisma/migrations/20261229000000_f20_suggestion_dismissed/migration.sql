-- F-20 (FR-AIR-03): an admin can dismiss a suggested account review. Additive only; no backfill.
ALTER TYPE "ModerationActionType" ADD VALUE 'suggestion_dismissed';
