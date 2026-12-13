ALTER TABLE "Patient"
    ADD COLUMN "registration_no" TEXT,
    ADD COLUMN "registration_date" DATE,
    ADD COLUMN "auto_rn" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "use_parent_id_number" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "is_external_patient" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "title" TEXT,
    ADD COLUMN "gender" TEXT,
    ADD COLUMN "race" TEXT,
    ADD COLUMN "nationality" TEXT,
    ADD COLUMN "marital_status" TEXT,
    ADD COLUMN "religion" TEXT,
    ADD COLUMN "educational_level" TEXT,
    ADD COLUMN "occupation_status" TEXT,
    ADD COLUMN "occupation" TEXT,
    ADD COLUMN "referred_by" TEXT,
    ADD COLUMN "oku_no" TEXT,
    ADD COLUMN "pensioner_no" TEXT,
    ADD COLUMN "home_address" TEXT,
    ADD COLUMN "home_postcode" TEXT,
    ADD COLUMN "home_city" TEXT,
    ADD COLUMN "home_state" TEXT,
    ADD COLUMN "office_address" TEXT,
    ADD COLUMN "office_postcode" TEXT,
    ADD COLUMN "office_city" TEXT,
    ADD COLUMN "office_state" TEXT,
    ADD COLUMN "home_office_phone" TEXT,
    ADD COLUMN "mobile_phone" TEXT,
    ADD COLUMN "matric_no" TEXT,
    ADD COLUMN "matric_year" INTEGER,
    ADD COLUMN "faculty" TEXT;

CREATE UNIQUE INDEX "Patient_registration_no_key" ON "Patient"("registration_no");

CREATE TABLE "PatientNextOfKin" (
    "next_of_kin_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "relationship" TEXT,
    "contact" TEXT NOT NULL,
    "email" TEXT,
    "address" TEXT,

    CONSTRAINT "PatientNextOfKin_pkey" PRIMARY KEY ("next_of_kin_id")
);

CREATE UNIQUE INDEX "PatientNextOfKin_patient_id_key" ON "PatientNextOfKin"("patient_id");

ALTER TABLE "PatientNextOfKin"
    ADD CONSTRAINT "PatientNextOfKin_patient_id_fkey"
    FOREIGN KEY ("patient_id") REFERENCES "Patient"("patient_id")
    ON DELETE CASCADE ON UPDATE CASCADE;
