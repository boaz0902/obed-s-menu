begin;
set local search_path = public, extensions;
select plan(10);

select ok(
  has_table('public', 'inventory_items')
    and has_table('public', 'product_inventory_config')
    and has_table('public', 'product_recipe_lines')
    and has_table('public', 'inventory_item_purchases')
    and has_table('public', 'inventory_item_consumptions')
    and has_table('public', 'inventory_item_cost_allocations')
    and has_table('public', 'inventory_item_movements'),
  'universal inventory and recipe tables exist'
);

select ok(
  (select data_type = 'numeric' from information_schema.columns
   where table_schema = 'public' and table_name = 'inventory_items' and column_name = 'quantity_on_hand')
    and (select data_type = 'numeric' from information_schema.columns
   where table_schema = 'public' and table_name = 'inventory_item_purchases' and column_name = 'quantity')
    and (select data_type = 'numeric' from information_schema.columns
   where table_schema = 'public' and table_name = 'inventory_sale_items' and column_name = 'quantity'),
  'stock and sale quantities support fractional measured units'
);

select ok(
  has_column('public', 'inventory_item_adjustments', 'base_unit')
    and has_column('public', 'inventory_item_consumptions', 'base_unit')
    and has_column('public', 'inventory_item_movements', 'base_unit'),
  'stock adjustments, consumptions, and movements retain their base units'
);

select ok(
  (select relrowsecurity from pg_class where oid = 'public.inventory_items'::regclass)
    and (select relrowsecurity from pg_class where oid = 'public.product_inventory_config'::regclass)
    and (select relrowsecurity from pg_class where oid = 'public.product_recipe_lines'::regclass)
    and (select relrowsecurity from pg_class where oid = 'public.inventory_item_purchases'::regclass)
    and (select relrowsecurity from pg_class where oid = 'public.inventory_item_movements'::regclass),
  'universal inventory tables have row-level security enabled'
);

select ok(
  not has_table_privilege('anon', 'public.inventory_items', 'select')
    and not has_table_privilege('anon', 'public.inventory_item_purchases', 'select')
    and not has_table_privilege('anon', 'public.inventory_item_cost_allocations', 'select'),
  'anonymous customers cannot read inventory or costs'
);

select ok(
  not has_table_privilege('authenticated', 'public.inventory_items', 'insert')
    and not has_table_privilege('authenticated', 'public.inventory_items', 'update')
    and not has_table_privilege('authenticated', 'public.inventory_item_purchases', 'insert'),
  'stock changes must use protected inventory functions'
);

select ok(
  has_function_privilege('authenticated', 'public.configure_product_inventory(uuid,text,text,text,numeric,numeric,numeric,jsonb)', 'execute')
    and has_function_privilege('authenticated', 'public.create_inventory_item(text,text,numeric)', 'execute')
    and has_function_privilege('authenticated', 'public.record_universal_inventory_purchase(uuid,numeric,numeric,integer,date,text,text,text)', 'execute')
    and has_function_privilege('authenticated', 'public.count_universal_inventory_purchase(uuid,numeric)', 'execute')
    and has_function_privilege('authenticated', 'public.record_universal_inventory_adjustment(uuid,numeric,text,text)', 'execute'),
  'authenticated admins can use product configuration and stock RPCs'
);

select ok(
  not has_function_privilege('anon', 'public.record_in_person_sale(jsonb,text)', 'execute')
    and has_function_privilege('authenticated', 'public.record_in_person_sale(jsonb,text)', 'execute'),
  'only authenticated admins can record walk-in sales'
);

select ok(
  exists (
    select 1
    from pg_trigger
    where tgrelid = 'public.order_items'::regclass
      and tgname = 'order_items_record_inventory'
      and not tgisinternal
  ),
  'existing customer order items still flow through transactional inventory deduction'
);

select is(
  (select count(*) from public.inventory_item_adjustments),
  (select count(*) from public.inventory_adjustments),
  'legacy stock adjustment history is preserved'
);

select * from finish();
rollback;
