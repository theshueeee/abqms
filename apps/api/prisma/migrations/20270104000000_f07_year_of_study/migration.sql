-- F-07: the clinic asks for the year of study (1 to 6), not the matric year.
-- This permanently deletes the old values: a matric year cannot be converted to a year of study.
ALTER TABLE "Patient" DROP COLUMN "matric_year";
ALTER TABLE "Patient" ADD COLUMN "year_of_study" INTEGER;
