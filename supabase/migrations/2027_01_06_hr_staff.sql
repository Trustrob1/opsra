-- HR-1: staff records and staff files. Departments and teams stay where they are
-- (organisations.departments / .teams), so everything that reads them keeps working.
-- Safe to run twice.

create table if not exists public.hr_staff (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  user_id uuid references public.users(id) on delete set null,
  full_name text not null check (char_length(full_name) between 1 and 120),
  phone text check (phone is null or char_length(phone) <= 30),
  department_id text,
  job_title text check (job_title is null or char_length(job_title) <= 80),
  property_id uuid references public.properties(id) on delete set null,
  other_property_ids uuid[] not null default '{}',
  employment_type text not null default 'full_time' check (employment_type in ('full_time', 'part_time', 'casual', 'contract')),
  start_date date,
  date_of_birth date,
  home_address text check (home_address is null or char_length(home_address) <= 200),
  next_of_kin_name text check (next_of_kin_name is null or char_length(next_of_kin_name) <= 120),
  next_of_kin_phone text check (next_of_kin_phone is null or char_length(next_of_kin_phone) <= 30),
  guarantor_name text check (guarantor_name is null or char_length(guarantor_name) <= 120),
  guarantor_phone text check (guarantor_phone is null or char_length(guarantor_phone) <= 30),
  status text not null default 'active' check (status in ('active', 'suspended', 'left')),
  status_from date,
  back_on date,
  leaving_on date,
  leaving_reason text check (leaving_reason is null or leaving_reason in ('resigned', 'dismissed', 'contract_ended', 'other')),
  status_note text check (status_note is null or char_length(status_note) <= 300),
  login_off boolean not null default false,
  switch_login_on_leaving boolean not null default false,
  handover_plan jsonb,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists hr_staff_user_once on public.hr_staff (org_id, user_id) where user_id is not null;
create index if not exists hr_staff_org_idx on public.hr_staff (org_id, status, full_name);

-- notes, items issued, documents and the history of what happened
create table if not exists public.hr_staff_records (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  staff_id uuid not null references public.hr_staff(id) on delete cascade,
  kind text not null check (kind in ('note', 'item', 'document', 'event')),
  category text check (category is null or char_length(category) <= 30),
  title text not null check (char_length(title) between 1 and 300),
  file_path text,
  on_date date,
  expires_on date,
  returned_on date,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists hr_staff_records_idx on public.hr_staff_records (org_id, staff_id, created_at desc);

alter table public.hr_staff enable row level security;
alter table public.hr_staff_records enable row level security;
drop policy if exists service_role_bypass on public.hr_staff;
create policy service_role_bypass on public.hr_staff for all to service_role using (true) with check (true);
drop policy if exists service_role_bypass on public.hr_staff_records;
create policy service_role_bypass on public.hr_staff_records for all to service_role using (true) with check (true);

insert into storage.buckets (id, name, public, file_size_limit)
values ('hr-files', 'hr-files', false, 8388608)
on conflict (id) do nothing;
