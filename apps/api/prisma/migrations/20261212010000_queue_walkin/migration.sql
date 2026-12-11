CREATE TYPE "QueueStatus" AS ENUM ('waiting', 'called', 'in_progress', 'completed', 'no_show');
CREATE TYPE "CheckinMethod" AS ENUM ('ocr', 'manual');

CREATE TABLE "QueueTicket" (
    "ticket_id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "doctor_staff_id" UUID NOT NULL,
    "queue_date" DATE NOT NULL,
    "queue_number" TEXT NOT NULL,
    "queue_status" "QueueStatus" NOT NULL DEFAULT 'waiting',
    "is_emergency_override" BOOLEAN NOT NULL DEFAULT false,
    "override_reason" TEXT,
    "override_by_staff_id" UUID,
    "original_position" INTEGER NOT NULL,
    "current_position" INTEGER NOT NULL,
    "checkin_method" "CheckinMethod" NOT NULL,
    "ocr_id_type" TEXT,
    "ocr_id_number" TEXT,
    "is_checkin_verified" BOOLEAN NOT NULL DEFAULT false,
    "called_at" TIMESTAMP(3),
    "arrived_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QueueTicket_pkey" PRIMARY KEY ("ticket_id")
);

CREATE UNIQUE INDEX "QueueTicket_appointment_id_key" ON "QueueTicket"("appointment_id");
CREATE UNIQUE INDEX "QueueTicket_doctor_staff_id_queue_date_queue_number_key"
    ON "QueueTicket"("doctor_staff_id", "queue_date", "queue_number");
CREATE INDEX "QueueTicket_doctor_staff_id_queue_date_queue_status_current_position_idx"
    ON "QueueTicket"("doctor_staff_id", "queue_date", "queue_status", "current_position");
CREATE INDEX "QueueTicket_patient_id_queue_date_idx" ON "QueueTicket"("patient_id", "queue_date");

ALTER TABLE "QueueTicket"
    ADD CONSTRAINT "QueueTicket_appointment_id_fkey"
    FOREIGN KEY ("appointment_id") REFERENCES "Appointment"("appointment_id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "QueueTicket"
    ADD CONSTRAINT "QueueTicket_patient_id_fkey"
    FOREIGN KEY ("patient_id") REFERENCES "Patient"("patient_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QueueTicket"
    ADD CONSTRAINT "QueueTicket_doctor_staff_id_fkey"
    FOREIGN KEY ("doctor_staff_id") REFERENCES "Staff"("staff_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QueueTicket"
    ADD CONSTRAINT "QueueTicket_override_by_staff_id_fkey"
    FOREIGN KEY ("override_by_staff_id") REFERENCES "Staff"("staff_id")
    ON DELETE SET NULL ON UPDATE CASCADE;
