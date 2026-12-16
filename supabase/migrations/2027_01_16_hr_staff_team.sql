-- HR-5: the staff list copies every Opsra login into hr_staff, and that copy also saves the person's team.
-- hr_staff has no team column, so every copy failed quietly and old users never appeared. Additive. Safe to run twice.
alter table public.hr_staff add column if not exists team text;

-- Lead Assignment can take who is on duty from an HR department's published roster. Empty = keep using the shift windows.
alter table public.organisations add column if not exists lead_roster_department_id text;
