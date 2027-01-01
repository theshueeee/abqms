-- F-21: recorded privacy consent. Null means the patient has not agreed yet.
ALTER TABLE "Patient"
  ADD COLUMN "privacy_notice_version" TEXT,
  ADD COLUMN "privacy_consent_at" TIMESTAMP(3),
  ADD COLUMN "consent_guardian_name" TEXT,
  ADD COLUMN "ai_consent_at" TIMESTAMP(3);
