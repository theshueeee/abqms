-- F-22: personal details the clinic does not need. This permanently deletes their values.
-- Deploy the API without these columns first: an older API still reads them.
ALTER TABLE "Patient"
  DROP COLUMN "race",
  DROP COLUMN "marital_status",
  DROP COLUMN "religion",
  DROP COLUMN "educational_level",
  DROP COLUMN "occupation_status",
  DROP COLUMN "occupation",
  DROP COLUMN "oku_no",
  DROP COLUMN "pensioner_no",
  DROP COLUMN "office_address",
  DROP COLUMN "office_postcode",
  DROP COLUMN "office_city",
  DROP COLUMN "office_state";
