-- HOSP-3f: photos (and one short video link) for a property and for each room type. Run after 2026_12_19_hosp_3.sql.
CREATE TABLE IF NOT EXISTS hotel_media (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  property_id    uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  unit_type_id   uuid REFERENCES unit_types(id) ON DELETE CASCADE,        -- null = the property's own gallery
  kind           text NOT NULL CHECK (kind IN ('photo', 'video')),
  url            text,                                                    -- photos: the stored picture
  storage_path   text,
  video_provider text CHECK (video_provider IS NULL OR video_provider IN ('youtube', 'vimeo')),
  video_ref      text CHECK (video_ref IS NULL OR video_ref ~ '^[A-Za-z0-9_-]{4,20}$'),
  position       integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hotel_media_shape_chk CHECK ((kind = 'photo' AND url IS NOT NULL) OR (kind = 'video' AND video_provider IS NOT NULL AND video_ref IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS hotel_media_scope_idx ON hotel_media (property_id, unit_type_id, kind, position);
-- one video per room type, and one for the property itself
CREATE UNIQUE INDEX IF NOT EXISTS hotel_media_one_video_uq
  ON hotel_media (property_id, COALESCE(unit_type_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE kind = 'video';

ALTER TABLE hotel_media ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'hotel_media'::regclass AND polname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON hotel_media TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;
