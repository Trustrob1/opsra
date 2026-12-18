-- PLACE-LEVEL-1: an optional low-stock level per product size per place (the Bar is low at 20, the Rooftop is fine at 4).
-- Empty for every existing row, so nothing changes until a manager sets one. The business-wide level on stock_items is untouched.
-- Safe to run twice.
ALTER TABLE public.stock_levels
  ADD COLUMN IF NOT EXISTS reorder_level integer;
