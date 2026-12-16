-- F-17 stage A: doctors and rooms become their own non-login resources (OQ-02).

CREATE TABLE "Doctor" (
    "doctor_id" UUID NOT NULL,
    "full_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "Doctor_pkey" PRIMARY KEY ("doctor_id")
);

CREATE TABLE "Room" (
    "room_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "Room_pkey" PRIMARY KEY ("room_id")
);

-- The seeded clinic doctor stays active and selectable, with its existing id.
INSERT INTO "Doctor" ("doctor_id", "full_name", "created_at", "updated_at")
VALUES (
    '20000000-0000-4000-8000-000000000001',
    COALESCE(
        (SELECT "full_name" FROM "Staff" WHERE "staff_id" = '20000000-0000-4000-8000-000000000001'),
        'General Clinic Doctor'
    ),
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
);

-- Other staff rows used as doctors are kept for history only, so staff accounts
-- never appear in the doctor selector.
INSERT INTO "Doctor" ("doctor_id", "full_name", "created_at", "updated_at", "deleted_at")
SELECT s."staff_id", s."full_name", s."created_at", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Staff" s
WHERE s."staff_id" IN (
    SELECT "doctor_staff_id" FROM "Appointment"
    UNION SELECT "doctor_staff_id" FROM "QueueTicket"
    UNION SELECT "doctor_staff_id" FROM "TimeBlock"
)
ON CONFLICT ("doctor_id") DO NOTHING;

INSERT INTO "Room" ("room_id", "name", "updated_at")
VALUES ('30000000-0000-4000-8000-000000000001', 'General Clinic Room', CURRENT_TIMESTAMP);

-- A deleted name can be reused, so uniqueness only covers active rows.
CREATE UNIQUE INDEX "Doctor_active_full_name_key" ON "Doctor" (LOWER("full_name")) WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "Room_active_name_key" ON "Room" (LOWER("name")) WHERE "deleted_at" IS NULL;

ALTER TABLE "Appointment" DROP CONSTRAINT "Appointment_doctor_staff_id_fkey";
ALTER TABLE "Appointment" RENAME COLUMN "doctor_staff_id" TO "doctor_id";
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_doctor_id_fkey"
    FOREIGN KEY ("doctor_id") REFERENCES "Doctor"("doctor_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER INDEX "Appointment_doctor_staff_id_scheduled_datetime_status_idx"
    RENAME TO "Appointment_doctor_id_scheduled_datetime_status_idx";

ALTER TABLE "TimeBlock" DROP CONSTRAINT "TimeBlock_doctor_staff_id_fkey";
ALTER TABLE "TimeBlock" RENAME COLUMN "doctor_staff_id" TO "doctor_id";
ALTER TABLE "TimeBlock" ADD CONSTRAINT "TimeBlock_doctor_id_fkey"
    FOREIGN KEY ("doctor_id") REFERENCES "Doctor"("doctor_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER INDEX "TimeBlock_doctor_staff_id_start_datetime_end_datetime_idx"
    RENAME TO "TimeBlock_doctor_id_start_datetime_end_datetime_idx";
ALTER INDEX "TimeBlock_doctor_staff_id_deleted_at_idx"
    RENAME TO "TimeBlock_doctor_id_deleted_at_idx";

ALTER TABLE "QueueTicket" DROP CONSTRAINT "QueueTicket_doctor_staff_id_fkey";
ALTER TABLE "QueueTicket" RENAME COLUMN "doctor_staff_id" TO "doctor_id";
ALTER TABLE "QueueTicket" ADD CONSTRAINT "QueueTicket_doctor_id_fkey"
    FOREIGN KEY ("doctor_id") REFERENCES "Doctor"("doctor_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER INDEX "QueueTicket_doctor_staff_id_queue_date_queue_number_key"
    RENAME TO "QueueTicket_doctor_id_queue_date_queue_number_key";
ALTER INDEX "QueueTicket_doctor_staff_id_queue_date_queue_status_current_position_idx"
    RENAME TO "QueueTicket_doctor_id_queue_date_queue_status_current_posit_idx";

-- Nullable so tickets issued before F-17 stay valid; the API requires a room.
ALTER TABLE "QueueTicket" ADD COLUMN "room_id" UUID;
ALTER TABLE "QueueTicket" ADD CONSTRAINT "QueueTicket_room_id_fkey"
    FOREIGN KEY ("room_id") REFERENCES "Room"("room_id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "QueueTicket_room_id_queue_date_queue_status_idx"
    ON "QueueTicket"("room_id", "queue_date", "queue_status");
