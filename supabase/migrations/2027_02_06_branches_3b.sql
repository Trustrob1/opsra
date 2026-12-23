-- BRANCHES-3b: a stock place can belong to one branch (property). Empty = shared by all branches.
alter table stock_locations add column if not exists property_id uuid references properties(id) on delete set null;
create index if not exists stock_locations_property_idx on stock_locations (org_id, property_id);
