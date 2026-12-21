-- F-19 suspension mediation portal.
-- Adds the `warned` review outcome, the ModerationAction table (one row per
-- review action) and Appointment.cancelled_at. No backfill: older
-- cancellations keep a null cancelled_at and are never counted as late.

ALTER TYPE "SuspensionOutcome" ADD VALUE 'warned';

CREATE TYPE "ModerationActionType" AS ENUM ('suspended', 'reinstated', 'flag_cleared', 'warned', 'kept_suspended');

CREATE TABLE "ModerationAction" (
    "action_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "suspension_id" UUID,
    "action" "ModerationActionType" NOT NULL,
    "staff_id" UUID NOT NULL,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ModerationAction_pkey" PRIMARY KEY ("action_id")
);

CREATE INDEX "ModerationAction_patient_id_created_at_idx" ON "ModerationAction"("patient_id", "created_at");

ALTER TABLE "ModerationAction"
    ADD CONSTRAINT "ModerationAction_patient_id_fkey"
    FOREIGN KEY ("patient_id") REFERENCES "Patient"("patient_id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ModerationAction"
    ADD CONSTRAINT "ModerationAction_suspension_id_fkey"
    FOREIGN KEY ("suspension_id") REFERENCES "SuspensionRecord"("suspension_id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ModerationAction"
    ADD CONSTRAINT "ModerationAction_staff_id_fkey"
    FOREIGN KEY ("staff_id") REFERENCES "Staff"("staff_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Appointment" ADD COLUMN "cancelled_at" TIMESTAMP(3);
