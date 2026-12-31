-- INV-DELIVERY-1: an optional delivery fee on quotes and invoices. Safe to run more than once. Additive only.
-- Run this BEFORE deploying the code.
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS delivery_fee numeric(14,2) NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0);
