-- KITCHEN-PROGRESS-1: who started an item in the kitchen or bar, and when.
ALTER TABLE public.pos_order_lines ADD COLUMN IF NOT EXISTS started_at timestamptz;
ALTER TABLE public.pos_order_lines ADD COLUMN IF NOT EXISTS started_by uuid;
