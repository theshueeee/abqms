-- QueueTicket.queue_date was written as local midnight (16:00 UTC the previous day), and a DATE column
-- keeps that instant's UTC date, so every row holds the day before its clinic day. The code now writes
-- UTC midnight of the clinic day; move the existing rows forward one day to match.
--
-- Shift one day at a time, newest first: (doctor_id, queue_date, queue_number) is unique, so moving an
-- older day before the next day has moved could collide (B-001 on D meeting B-001 on D + 1).
DO $$
DECLARE
  day DATE;
BEGIN
  FOR day IN SELECT DISTINCT "queue_date" FROM "QueueTicket" ORDER BY "queue_date" DESC LOOP
    UPDATE "QueueTicket" SET "queue_date" = "queue_date" + 1 WHERE "queue_date" = day;
  END LOOP;
END $$;
