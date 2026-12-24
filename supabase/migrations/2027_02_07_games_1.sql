-- GAMES-1: games (snooker coins and the like) are their own kind of sale, apart from restaurant, bar and room service.
ALTER TABLE public.menu_items DROP CONSTRAINT IF EXISTS menu_items_outlet_check;
ALTER TABLE public.menu_items ADD CONSTRAINT menu_items_outlet_check CHECK (outlet IN ('restaurant', 'bar', 'room_service', 'games'));
ALTER TABLE public.pos_order_lines DROP CONSTRAINT IF EXISTS pos_order_lines_outlet_check;
ALTER TABLE public.pos_order_lines ADD CONSTRAINT pos_order_lines_outlet_check CHECK (outlet IN ('restaurant', 'bar', 'room_service', 'games'));
