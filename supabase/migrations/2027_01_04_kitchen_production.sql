-- KITCHEN-1 (Accounts stage 3): kitchen production.
-- 1) Stock cost becomes an average cost. 2) Prepared bases and cooked batches. 3) Making a batch in one step.
-- Safe to run twice.

alter table public.stock_items alter column cost_price type numeric(18,4);
alter table public.stock_moves alter column unit_cost type numeric(18,4);

-- stock_apply: as STOCK-2, except (a) goods received are averaged with what is already held,
-- and (b) every movement keeps the cost at the time it happened.
CREATE OR REPLACE FUNCTION public.stock_apply(p_org uuid, p_product uuid, p_variant text, p_location uuid, p_kind text,
  p_on_hand integer DEFAULT 0, p_held integer DEFAULT 0, p_sold integer DEFAULT 0, p_transit integer DEFAULT 0,
  p_set_on_hand integer DEFAULT NULL, p_user uuid DEFAULT NULL, p_reason text DEFAULT NULL, p_unit_cost numeric DEFAULT NULL,
  p_invoice uuid DEFAULT NULL, p_invoice_item uuid DEFAULT NULL, p_transfer uuid DEFAULT NULL, p_ref text DEFAULT NULL,
  p_sku text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_variant text := coalesce(btrim(p_variant), '');
  v_item uuid;
  v_lvl stock_levels%ROWTYPE;
  v_on integer; v_held integer; v_sold integer; v_tr integer; v_d_on integer;
  v_move uuid;
  v_cost numeric; v_new_cost numeric; v_before bigint;
BEGIN
  PERFORM 1 FROM stock_locations WHERE id = p_location AND org_id = p_org AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'STOCK_BAD_LOCATION'; END IF;
  PERFORM 1 FROM products WHERE id = p_product AND org_id = p_org;
  IF NOT FOUND THEN RAISE EXCEPTION 'STOCK_BAD_PRODUCT'; END IF;

  INSERT INTO stock_items (org_id, product_id, variant, sku) VALUES (p_org, p_product, v_variant, p_sku)
  ON CONFLICT (org_id, product_id, variant) DO NOTHING;
  SELECT id INTO v_item FROM stock_items WHERE org_id = p_org AND product_id = p_product AND variant = v_variant;

  INSERT INTO stock_levels (org_id, item_id, location_id) VALUES (p_org, v_item, p_location)
  ON CONFLICT (item_id, location_id) DO NOTHING;
  SELECT * INTO v_lvl FROM stock_levels WHERE item_id = v_item AND location_id = p_location FOR UPDATE;

  v_d_on := CASE WHEN p_set_on_hand IS NOT NULL THEN p_set_on_hand - v_lvl.on_hand ELSE coalesce(p_on_hand, 0) END;
  v_on   := v_lvl.on_hand + v_d_on;
  v_held := v_lvl.held + coalesce(p_held, 0);
  v_sold := v_lvl.sold_pending + coalesce(p_sold, 0);
  v_tr   := v_lvl.in_transit_in + coalesce(p_transit, 0);

  IF v_on < 0 THEN RAISE EXCEPTION 'STOCK_NEGATIVE|on_hand|%', v_lvl.on_hand - v_lvl.held - v_lvl.sold_pending; END IF;
  IF v_held < 0 THEN RAISE EXCEPTION 'STOCK_NEGATIVE|held|%', v_lvl.held; END IF;
  IF v_sold < 0 THEN RAISE EXCEPTION 'STOCK_NEGATIVE|sold_pending|%', v_lvl.sold_pending; END IF;
  IF v_tr < 0 THEN RAISE EXCEPTION 'STOCK_NEGATIVE|in_transit_in|%', v_lvl.in_transit_in; END IF;
  IF v_held + v_sold > v_on THEN
    RAISE EXCEPTION 'STOCK_SHORT|%', v_lvl.on_hand - v_lvl.held - v_lvl.sold_pending;
  END IF;

  -- the item row is locked before the levels change, so two deliveries cannot average over each other
  SELECT cost_price INTO v_cost FROM stock_items WHERE id = v_item FOR UPDATE;

  UPDATE stock_levels SET on_hand = v_on, held = v_held, sold_pending = v_sold, in_transit_in = v_tr, updated_at = now()
  WHERE id = v_lvl.id;

  IF p_invoice_item IS NOT NULL THEN
    UPDATE invoice_items SET
      stock_held = stock_held + coalesce(p_held, 0),
      stock_sold = stock_sold + coalesce(p_sold, 0),
      stock_delivered = stock_delivered + CASE WHEN p_kind = 'deliver' THEN -v_d_on ELSE 0 END
    WHERE id = p_invoice_item AND org_id = p_org AND (p_invoice IS NULL OR invoice_id = p_invoice);
    IF NOT FOUND THEN RAISE EXCEPTION 'STOCK_BAD_INVOICE_ITEM'; END IF;
  END IF;

  v_new_cost := coalesce(p_unit_cost, v_cost);
  IF p_kind = 'receive' AND p_unit_cost IS NOT NULL AND v_cost IS NOT NULL AND v_d_on > 0 THEN
    SELECT coalesce(sum(on_hand), 0) - v_d_on INTO v_before FROM stock_levels WHERE item_id = v_item;
    IF v_before > 0 THEN
      v_new_cost := round((v_cost * v_before + p_unit_cost * v_d_on) / (v_before + v_d_on), 4);
    END IF;
  END IF;

  IF p_unit_cost IS NOT NULL OR (p_sku IS NOT NULL AND btrim(p_sku) <> '') THEN
    UPDATE stock_items SET cost_price = v_new_cost,
                           sku = coalesce(nullif(btrim(p_sku), ''), sku), updated_at = now()
    WHERE id = v_item;
  END IF;

  INSERT INTO stock_moves (org_id, item_id, location_id, kind, d_on_hand, d_held, d_sold, d_transit,
                           on_hand_after, held_after, sold_after, transit_after, unit_cost, reason, ref,
                           invoice_id, invoice_item_id, transfer_id, created_by)
  VALUES (p_org, v_item, p_location, p_kind, v_d_on, coalesce(p_held, 0), coalesce(p_sold, 0), coalesce(p_transit, 0),
          v_on, v_held, v_sold, v_tr, coalesce(p_unit_cost, v_cost), left(p_reason, 500), left(p_ref, 200),
          p_invoice, p_invoice_item, p_transfer, p_user)
  RETURNING id INTO v_move;

  UPDATE products SET inventory_count = (
    SELECT coalesce(sum(l.on_hand - l.held - l.sold_pending), 0)
    FROM stock_levels l JOIN stock_items i ON i.id = l.item_id
    WHERE i.org_id = p_org AND i.product_id = p_product)
  WHERE id = p_product AND org_id = p_org;

  RETURN jsonb_build_object('item_id', v_item, 'location_id', p_location, 'move_id', v_move,
    'on_hand', v_on, 'held', v_held, 'sold_pending', v_sold, 'in_transit_in', v_tr,
    'available', v_on - v_held - v_sold, 'change', v_d_on);
END;
$function$;

create table if not exists public.prep_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  property_id uuid not null,
  product_id uuid not null references public.products(id) on delete cascade,
  style text not null default 'base' check (style in ('base', 'batch')),
  yield_qty integer not null check (yield_qty > 0),
  keeps_days integer check (keeps_days is null or keeps_days between 0 and 3650),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, product_id)
);
create index if not exists prep_items_property on public.prep_items (org_id, property_id);

create table if not exists public.prep_lines (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  prep_id uuid not null references public.prep_items(id) on delete cascade,
  product_id uuid not null references public.products(id),
  quantity integer not null check (quantity > 0)
);
create index if not exists prep_lines_prep on public.prep_lines (org_id, prep_id);
create index if not exists prep_lines_product on public.prep_lines (org_id, product_id);

create table if not exists public.prep_log (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  property_id uuid not null,
  prep_id uuid references public.prep_items(id) on delete set null,
  product_id uuid not null references public.products(id),
  batches integer not null default 1 check (batches > 0),
  quantity integer not null check (quantity > 0),
  total_cost numeric(18,4),
  use_by date,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists prep_log_property on public.prep_log (org_id, property_id, created_at desc);

alter table public.prep_items enable row level security;
alter table public.prep_lines enable row level security;
alter table public.prep_log enable row level security;
drop policy if exists service_role_bypass on public.prep_items;
create policy service_role_bypass on public.prep_items for all to service_role using (true) with check (true);
drop policy if exists service_role_bypass on public.prep_lines;
create policy service_role_bypass on public.prep_lines for all to service_role using (true) with check (true);
drop policy if exists service_role_bypass on public.prep_log;
create policy service_role_bypass on public.prep_log for all to service_role using (true) with check (true);

-- Making a batch: the ingredients leave and the prepared food arrives together, or nothing happens.
-- p_lines: [{"product_id": "...", "quantity": 5000}] in the smallest unit.
CREATE OR REPLACE FUNCTION public.kitchen_make(p_org uuid, p_location uuid, p_user uuid, p_product uuid,
  p_quantity integer, p_lines jsonb, p_label text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  r record; v_res jsonb; v_cost numeric; v_total numeric := 0; v_missing boolean := false; v_unit numeric;
BEGIN
  IF p_quantity IS NULL OR p_quantity <= 0 THEN RAISE EXCEPTION 'STOCK_NEGATIVE|on_hand|0'; END IF;
  FOR r IN SELECT (x->>'product_id')::uuid AS product_id, (x->>'quantity')::integer AS quantity
           FROM jsonb_array_elements(p_lines) x ORDER BY 1 LOOP
    IF r.quantity IS NULL OR r.quantity <= 0 THEN RAISE EXCEPTION 'STOCK_NEGATIVE|on_hand|0'; END IF;
    v_res := stock_apply(p_org => p_org, p_product => r.product_id, p_variant => '', p_location => p_location,
                         p_kind => 'adjust', p_on_hand => -r.quantity, p_user => p_user,
                         p_reason => 'Used in prep: ' || p_label);
    SELECT unit_cost INTO v_cost FROM stock_moves WHERE id = (v_res->>'move_id')::uuid;
    IF v_cost IS NULL THEN v_missing := true; ELSE v_total := v_total + v_cost * r.quantity; END IF;
  END LOOP;
  IF NOT v_missing THEN v_unit := round(v_total / p_quantity, 4); END IF;
  v_res := stock_apply(p_org => p_org, p_product => p_product, p_variant => '', p_location => p_location,
                       p_kind => 'receive', p_on_hand => p_quantity, p_user => p_user,
                       p_reason => 'Made in prep: ' || p_label, p_unit_cost => v_unit);
  RETURN jsonb_build_object('total_cost', CASE WHEN v_missing THEN NULL ELSE round(v_total, 4) END,
                            'unit_cost', v_unit, 'on_hand', v_res->'on_hand', 'available', v_res->'available');
END;
$function$;
REVOKE ALL ON FUNCTION public.kitchen_make(uuid, uuid, uuid, uuid, integer, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kitchen_make(uuid, uuid, uuid, uuid, integer, jsonb, text) TO service_role;
