BEGIN;

CREATE FUNCTION pg_temp.has_check(tbl regclass, pattern text) RETURNS boolean
LANGUAGE sql AS $$
  SELECT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = tbl AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE pattern
  )
$$;

DO $$
BEGIN
  IF NOT pg_temp.has_check('book', '%year_of_publication%') THEN
    ALTER TABLE book ADD CONSTRAINT chk_book_year
      CHECK (year_of_publication > 0 AND year_of_publication <= EXTRACT(YEAR FROM CURRENT_DATE));
  END IF;
  IF NOT pg_temp.has_check('borrowing', '%due_date >= borrow_date%') THEN
    ALTER TABLE borrowing ADD CONSTRAINT chk_borrowing_due_after_borrow
      CHECK (due_date >= borrow_date);
  END IF;
  IF NOT pg_temp.has_check('borrowing', '%return_date >= borrow_date%') THEN
    ALTER TABLE borrowing ADD CONSTRAINT chk_borrowing_return_after_borrow
      CHECK (return_date IS NULL OR return_date >= borrow_date);
  END IF;
  IF NOT pg_temp.has_check('fine', '%amount >= 0%') THEN
    ALTER TABLE fine ADD CONSTRAINT chk_fine_amount_non_negative CHECK (amount >= 0.00);
  END IF;
END $$;

DROP INDEX IF EXISTS unique_active_borrow;
CREATE UNIQUE INDEX IF NOT EXISTS uq_borrowing_active_copy
  ON borrowing (copy_id) WHERE return_date IS NULL;

CREATE INDEX IF NOT EXISTS idx_borrowing_reader_id ON borrowing (reader_id);
CREATE INDEX IF NOT EXISTS idx_borrowing_copy_id   ON borrowing (copy_id);

COMMIT;