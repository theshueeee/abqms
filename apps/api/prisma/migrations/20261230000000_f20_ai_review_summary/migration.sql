-- F-20 part 2: one row per AI summary, with exactly what was sent and what the admin then did.
CREATE TYPE "AiReviewAction" AS ENUM ('flag', 'dismiss', 'suspend', 'warn', 'clear_flag', 'reinstate', 'keep_suspended');

CREATE TABLE "AiReviewSummary" (
    "summary_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "requested_by_staff_id" UUID NOT NULL,
    "facts" JSONB NOT NULL,
    "facts_key" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "suggested_action" "AiReviewAction" NOT NULL,
    "model" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "admin_action" "AiReviewAction",
    "decided_by_staff_id" UUID,
    "decided_at" TIMESTAMP(3),

    CONSTRAINT "AiReviewSummary_pkey" PRIMARY KEY ("summary_id")
);

CREATE INDEX "AiReviewSummary_patient_id_facts_key_idx" ON "AiReviewSummary"("patient_id", "facts_key");

ALTER TABLE "AiReviewSummary"
    ADD CONSTRAINT "AiReviewSummary_patient_id_fkey"
    FOREIGN KEY ("patient_id") REFERENCES "Patient"("patient_id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AiReviewSummary"
    ADD CONSTRAINT "AiReviewSummary_requested_by_staff_id_fkey"
    FOREIGN KEY ("requested_by_staff_id") REFERENCES "Staff"("staff_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "AiReviewSummary"
    ADD CONSTRAINT "AiReviewSummary_decided_by_staff_id_fkey"
    FOREIGN KEY ("decided_by_staff_id") REFERENCES "Staff"("staff_id") ON DELETE SET NULL ON UPDATE CASCADE;
