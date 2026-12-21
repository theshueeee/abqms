-- F-15 / OQ-08: every audit row names its actor type and a semantic event.
-- action and resource keep the HTTP verb and path; existing rows are backfilled.

CREATE TYPE "AuditActorType" AS ENUM ('patient', 'staff', 'system');

ALTER TABLE "AuditLog"
    ADD COLUMN "actor_type" "AuditActorType",
    ADD COLUMN "event" TEXT,
    ADD COLUMN "ip_address" TEXT,
    ALTER COLUMN "user_id" DROP NOT NULL;

-- Every writer before F-15 was signed in, so a row that matches neither table was staff.
UPDATE "AuditLog" a SET "actor_type" = CASE
    WHEN EXISTS (SELECT 1 FROM "Patient" p WHERE p."patient_id"::text = a."user_id") THEN 'patient'::"AuditActorType"
    ELSE 'staff'::"AuditActorType"
END;

UPDATE "AuditLog" SET "event" = CASE
    WHEN "resource" LIKE '/appointments/%/reschedule' AND "details"->>'outcome' = 'flagged' THEN 'account.system_flag'
    WHEN "resource" LIKE '/appointments/%/reschedule' THEN 'appointment.reschedule'
    WHEN "resource" LIKE '/appointments/%/cancel' THEN 'appointment.cancel'
    WHEN "resource" LIKE '/appointments/%/checkin' AND "details"->>'outcome' = 'no_show' THEN 'appointment.no_show'
    WHEN "resource" LIKE '/appointments/%/checkin' THEN 'appointment.checkin'
    WHEN "resource" LIKE '/appointments/%/follow-up' THEN 'appointment.follow_up'
    WHEN "resource" = '/appointments' THEN 'appointment.book'
    WHEN "resource" LIKE '/accounts/%/suspend' THEN 'account.suspend'
    WHEN "resource" LIKE '/accounts/%/reinstate' THEN 'account.reinstate'
    WHEN "resource" LIKE '/accounts/%/warn' THEN 'account.warn'
    WHEN "resource" LIKE '/accounts/%/keep-suspended' THEN 'account.keep_suspended'
    WHEN "resource" = '/auth/staff/create' THEN 'staff.create'
    WHEN "resource" LIKE '/auth/staff/%' AND "details"->>'is_active' = 'false' THEN 'staff.deactivate'
    WHEN "resource" LIKE '/auth/staff/%' THEN 'staff.activate'
    WHEN "resource" = '/timeblocks' THEN 'timeblock.create'
    WHEN "resource" LIKE '/timeblocks/%' THEN 'timeblock.release'
    WHEN "resource" = '/queue/call-next' THEN 'queue.call_next'
    WHEN "resource" = '/queue/emergency-override' THEN 'queue.emergency_override'
    WHEN "resource" = '/walkin/register' THEN 'walkin.register'
    WHEN "resource" = '/appointment-types' THEN 'service.create'
    WHEN "resource" LIKE '/appointment-types/%' THEN 'service.update'
    WHEN "resource" = '/doctors' THEN 'doctor.create'
    WHEN "resource" LIKE '/doctors/%' AND "action" = 'DELETE' THEN 'doctor.delete'
    WHEN "resource" LIKE '/doctors/%' THEN 'doctor.update'
    WHEN "resource" = '/rooms' THEN 'room.create'
    WHEN "resource" LIKE '/rooms/%' AND "action" = 'DELETE' THEN 'room.delete'
    WHEN "resource" LIKE '/rooms/%' THEN 'room.update'
    ELSE 'legacy.' || lower("action")
END;

-- The automatic BR-02 flag is the system's decision. The flagged patient and whoever
-- made the triggering reschedule move into details, so nothing is lost.
UPDATE "AuditLog" a SET
    "details" = COALESCE(a."details", '{}'::jsonb) || jsonb_build_object(
        'patient_id', (SELECT ap."patient_id"::text FROM "Appointment" ap
                       WHERE ap."appointment_id"::text = a."details"->>'appointment_id'),
        'triggered_by', a."user_id"
    ),
    "actor_type" = 'system',
    "user_id" = NULL
WHERE a."event" = 'account.system_flag';

ALTER TABLE "AuditLog"
    ALTER COLUMN "actor_type" SET NOT NULL,
    ALTER COLUMN "event" SET NOT NULL;

CREATE INDEX "AuditLog_created_at_idx" ON "AuditLog"("created_at");
CREATE INDEX "AuditLog_event_created_at_idx" ON "AuditLog"("event", "created_at");
CREATE INDEX "AuditLog_actor_type_created_at_idx" ON "AuditLog"("actor_type", "created_at");
