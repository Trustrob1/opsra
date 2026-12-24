-- OPSRA-AI-1: a manager's saved check of what a staff member's book or printed receipts show against what Opsra recorded.
CREATE TABLE IF NOT EXISTS public.staff_book_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  day date NOT NULL,
  property_id uuid,
  staff_id uuid,
  recorded jsonb NOT NULL,
  book jsonb NOT NULL,
  difference_kobo bigint NOT NULL,
  ticked jsonb NOT NULL DEFAULT '[]'::jsonb,
  note text,
  checked_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS staff_book_checks_org_day ON public.staff_book_checks (org_id, day);
ALTER TABLE public.staff_book_checks ENABLE ROW LEVEL SECURITY;
