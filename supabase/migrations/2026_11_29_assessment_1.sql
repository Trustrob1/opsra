-- ASSESS-1: Business Health Check (trustrobert.com/assessment) results and their follow-up sequence.
-- One row per finished check. Scores are worked out by the server from `answers`.
CREATE TABLE IF NOT EXISTS assessment_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  lead_id uuid REFERENCES leads(id) ON DELETE SET NULL,
  first_name text NOT NULL,
  email text NOT NULL,
  whatsapp text,
  business_name text,
  business_type text NOT NULL DEFAULT 'other',      -- retail | service | realestate | other
  team_size text,                                   -- solo | 2-5 | 6-20 | 21-50 | 50+
  timing text,                                      -- this_month | three_months | exploring
  answers jsonb NOT NULL DEFAULT '{}'::jsonb,       -- {"S1": 2, "P3": "na", ...}  (2 yes, 1 sometimes, 0 no)
  score int NOT NULL,
  pillars jsonb NOT NULL DEFAULT '{}'::jsonb,       -- {"S": 75, "T": 92, "P": null}
  band text NOT NULL,                               -- strong | leak | need
  top_leaks jsonb NOT NULL DEFAULT '[]'::jsonb,     -- ["S2", "P1", "T2"]
  priority text NOT NULL DEFAULT 'nurture',         -- hot | warm | nurture
  source jsonb NOT NULL DEFAULT '{}'::jsonb,        -- utm_* and ?for=
  page text,
  ip_hash text,
  consent_at timestamptz NOT NULL,
  consent_version text NOT NULL,
  report_sent_at timestamptz,
  next_step int NOT NULL DEFAULT 1,                 -- 1 Day-1 WhatsApp reminder, 2 Day 2, 3 Day 5, 4 Day 7, 5 finished
  next_due_at timestamptz,
  stopped_at timestamptz,
  stop_reason text,                                 -- booked | unsubscribed | retaken | done
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assessment_submissions_due ON assessment_submissions(next_due_at) WHERE stopped_at IS NULL;
CREATE INDEX IF NOT EXISTS assessment_submissions_org_email ON assessment_submissions(org_id, email);
CREATE INDEX IF NOT EXISTS assessment_submissions_lead ON assessment_submissions(lead_id);

ALTER TABLE assessment_submissions ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'assessment_submissions'::regclass AND polname = 'service_role_bypass') THEN
    CREATE POLICY service_role_bypass ON assessment_submissions TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;
