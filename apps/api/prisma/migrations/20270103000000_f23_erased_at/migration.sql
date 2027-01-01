-- F-23: set when a patient's personal data has been deleted. The row stays so visit counts still work.
ALTER TABLE "Patient" ADD COLUMN "erased_at" TIMESTAMP(3);

-- Every cancelled visit needs a reason. Only the server uses this one.
INSERT INTO "CancellationReason" ("reason_id", "reason_text", "is_active", "is_system")
VALUES ('30000000-0000-4000-8000-000000000098', 'Patient data deleted', true, true)
ON CONFLICT ("reason_id") DO NOTHING;
