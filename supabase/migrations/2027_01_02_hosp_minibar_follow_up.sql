-- MB-UI-1 (10 Dec 2026): a manager can mark a missing, not-billed mini-bar item as followed up.
-- Adds two empty columns. Safe to run twice.
ALTER TABLE minibar_checks ADD COLUMN IF NOT EXISTS followed_up_at timestamptz;
ALTER TABLE minibar_checks ADD COLUMN IF NOT EXISTS followed_up_by uuid;
