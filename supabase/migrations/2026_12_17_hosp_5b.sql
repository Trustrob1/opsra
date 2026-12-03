-- HOSP-5b: a finished stock count remembers how far off each line was when it was finished (for the variance report).
ALTER TABLE stock_count_lines ADD COLUMN IF NOT EXISTS variance integer;
