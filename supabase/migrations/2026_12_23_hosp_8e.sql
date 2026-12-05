-- HOSP-8e: a photo for each menu item (shown on the order screen and the room-service page). Safe to run twice.
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS photo_url  text;
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS photo_path text;
