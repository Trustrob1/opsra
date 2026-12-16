-- PREP-3: some menu items need nothing made (a bottle, a can). They are ready to carry the moment the order is sent
-- and never show on Kitchen & bar. needs_prep = false marks them. Run this in the Supabase SQL editor BEFORE deploying.

alter table public.menu_items      add column if not exists needs_prep boolean not null default true;
alter table public.pos_order_lines add column if not exists needs_prep boolean not null default true;

-- Existing drinks counted in pieces (every recipe line is a stock item of kind drink in pieces) start as "Ready at once".
-- Everything else, including cocktails and all food, stays "Needs preparing". Items with no recipe stay "Needs preparing".
update public.menu_items m
   set needs_prep = false
 where exists (select 1 from public.recipe_lines r where r.menu_item_id = m.id)
   and not exists (
         select 1 from public.recipe_lines r
           left join public.products p on p.id = r.product_id
          where r.menu_item_id = m.id
            and not (coalesce(p.custom_fields->>'item_kind', '') = 'drink' and coalesce(p.custom_fields->>'unit', 'pcs') = 'pcs'));

-- Check: which items were set to Ready at once
-- select name, category from public.menu_items where needs_prep = false order by name;
