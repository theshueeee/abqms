-- Two roles only: patient and admin. Every dental assistant becomes an admin.

-- The seeded doctor placeholder is not a person. Its real record has lived in
-- "Doctor" since 20261215120000_clinic_resources. Promoting it would make it
-- count as an existing admin and block the first-admin bootstrap. A row that is
-- still referenced makes this fail instead of losing data.
DELETE FROM "Staff" WHERE "staff_id" = '20000000-0000-4000-8000-000000000001';

ALTER TYPE "StaffRole" RENAME TO "StaffRole_old";
CREATE TYPE "StaffRole" AS ENUM ('admin');

-- is_active is untouched, so deactivated accounts stay deactivated.
ALTER TABLE "Staff" ALTER COLUMN "role" TYPE "StaffRole" USING (
    CASE "role"::text WHEN 'dental_assistant' THEN 'admin' ELSE "role"::text END
)::"StaffRole";

DROP TYPE "StaffRole_old";
