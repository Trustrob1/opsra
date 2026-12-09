-- BOOKING-FLOW-2b: the hotel's own wording for the payment message sent to guests.
-- Run in the Supabase SQL editor BEFORE deploying BOOKING-FLOW-2b. Safe to run twice.
ALTER TABLE hospitality_settings ADD COLUMN IF NOT EXISTS payment_message_template text
  CHECK (payment_message_template IS NULL OR char_length(payment_message_template) <= 1000);
-- Words that fill in by themselves: {first_name} {hotel} {room} {dates} {amount} {pay_to} {deadline}
-- Check: SELECT column_name FROM information_schema.columns WHERE table_name = 'hospitality_settings' AND column_name = 'payment_message_template';
