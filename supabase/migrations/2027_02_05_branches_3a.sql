-- BRANCHES-3a: which branches (properties) a person works at. Run in the Supabase SQL editor BEFORE deploying. Safe to run twice.
-- No rows for a person = they see every branch, as today. So nothing changes for anyone until you choose branches for them.
BEGIN;

CREATE TABLE IF NOT EXISTS public.user_properties (
  org_id      uuid NOT NULL,
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  property_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid,
  PRIMARY KEY (user_id, property_id)
);
CREATE INDEX IF NOT EXISTS user_properties_org_idx ON public.user_properties (org_id);

ALTER TABLE public.user_properties ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.user_properties'::regclass AND polname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON public.user_properties FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

COMMIT;
