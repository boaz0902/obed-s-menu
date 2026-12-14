begin;
set local search_path = public, extensions;
select plan(15);

select ok(
  has_column('public', 'products', 'stock_quantity')
    and has_column('public', 'products', 'inventory_tracked')
    and has_column('public', 'products', 'inventory_unit')
    and has_column('public', 'products', 'purchase_unit')
    and has_column('public', 'products', 'low_stock_threshold')
    and has_column('public', 'inventory_product_costs', 'average_unit_cost')
    and has_column('public', 'inventory_purchases', 'pack_count')
    and has_column('public', 'inventory_purchases', 'remaining_cost')
    and has_column('public', 'inventory_purchases', 'counted_at')
    and has_column_privilege('anon', 'public.products', 'stock_quantity', 'select')
    and not has_column_privilege('anon', 'public.inventory_product_costs', 'average_unit_cost', 'select'),
  'flexible inventory fields exist and customers cannot see purchase costs'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.inventory_purchases'::regclass)
    and (select relrowsecurity from pg_class where oid = 'public.inventory_sales'::regclass)
    and (select relrowsecurity from pg_class where oid = 'public.inventory_sale_items'::regclass)
    and (select relrowsecurity from pg_class where oid = 'public.inventory_product_costs'::regclass)
    and (select relrowsecurity from pg_class where oid = 'public.inventory_adjustments'::regclass)
    and (select relrowsecurity from pg_class where oid = 'public.inventory_movements'::regclass),
  'inventory history tables have RLS enabled'
);
select ok(
  not has_table_privilege('anon', 'public.inventory_purchases', 'select')
    and not has_table_privilege('anon', 'public.inventory_sales', 'select')
    and not has_table_privilege('anon', 'public.inventory_sale_items', 'select')
    and not has_table_privilege('anon', 'public.inventory_product_costs', 'select')
    and not has_table_privilege('anon', 'public.inventory_adjustments', 'select')
    and not has_table_privilege('anon', 'public.inventory_movements', 'select'),
  'anonymous customers cannot read inventory or sales history'
);
select ok(
  not has_table_privilege('authenticated', 'public.inventory_purchases', 'insert'),
  'clients must record purchases through the protected RPC'
);
select ok(
  not has_column_privilege('authenticated', 'public.products', 'stock_quantity', 'update')
    and not has_column_privilege('authenticated', 'public.products', 'inventory_tracked', 'update')
    and not has_table_privilege('authenticated', 'public.inventory_product_costs', 'update'),
  'product stock and cost can only be changed through inventory functions'
);
select ok(
  not has_function_privilege('anon', 'public.record_inventory_purchase(uuid,numeric,integer,integer,date,text,text,text)', 'execute')
    and has_function_privilege('authenticated', 'public.record_inventory_purchase(uuid,numeric,integer,integer,date,text,text,text)', 'execute')
    and has_function_privilege('authenticated', 'public.count_inventory_purchase(uuid,integer)', 'execute')
    and has_function_privilege('authenticated', 'public.record_inventory_adjustment(uuid,integer,text,text)', 'execute'),
  'only authenticated callers can invoke purchase, count, and adjustment RPCs'
);
select ok(
  not has_function_privilege('anon', 'public.record_in_person_sale(jsonb,text)', 'execute')
    and has_function_privilege('authenticated', 'public.record_in_person_sale(jsonb,text)', 'execute')
    and has_function_privilege('authenticated', 'public.cancel_in_person_sale(uuid)', 'execute')
    and has_function_privilege('authenticated', 'public.admin_inventory_summary(date,date)', 'execute'),
  'only authenticated callers can record quick sales and read inventory summaries'
);

update public.products
set inventory_tracked = true,
    stock_quantity = 5,
    inventory_unit = 'serving',
    purchase_unit = 'bag'
where slug = 'golden-fries';
insert into public.inventory_purchases (
  product_id, pack_count, purchase_unit, quantity, unit_cost, total_cost,
  remaining_quantity, remaining_cost, counted_at
)
select id, 1, 'bag', 5, 40, 200, 5, 200, now()
from public.products
where slug = 'golden-fries';

create temporary table inventory_order_test (result jsonb);
insert into inventory_order_test (result)
select public.create_order(
  '{"full_name":"Inventory Test","mobile":"09171234567","address":"12 Main Street","purok_landmark":"Purok 1","delivery_location":{"latitude":7.316744899887704,"longitude":125.6889968161894}}'::jsonb,
  (
    select jsonb_build_array(jsonb_build_object('product_id', p.id, 'quantity', 2))
    from public.products p
    where p.slug = 'golden-fries'
  ),
  (now() at time zone 'Asia/Manila')::date + 1,
  (select opening_time from public.business_settings where id = true),
  'Inventory reservation test'
);

select is(
  (select stock_quantity from public.products where slug = 'golden-fries'),
  3,
  'online orders reserve tracked stock'
);
select is(
  (
    select s.status
    from public.inventory_sales s
    where s.order_id = (
      select o.id from public.orders o
      where o.order_reference = (select result ->> 'order_reference' from inventory_order_test)
    )
  ),
  'pending',
  'online orders are recorded as pending inventory sales'
);
select is(
  (
    select i.unit_cost
    from public.inventory_sale_items i
    join public.inventory_sales s on s.id = i.sale_id
    where s.order_id = (
      select o.id from public.orders o
      where o.order_reference = (select result ->> 'order_reference' from inventory_order_test)
    )
  ),
  40::numeric,
  'online sales snapshot the actual FIFO purchase-lot unit cost'
);
select is(
  (
    select i.cost_total
    from public.inventory_sale_items i
    join public.inventory_sales s on s.id = i.sale_id
    where s.order_id = (
      select o.id from public.orders o
      where o.order_reference = (select result ->> 'order_reference' from inventory_order_test)
    )
  ),
  80::numeric,
  'online sales record cost of goods sold for the exact quantity'
);

update public.orders
set status = 'cancelled'
where order_reference = (select result ->> 'order_reference' from inventory_order_test);

select is(
  (select stock_quantity from public.products where slug = 'golden-fries'),
  5,
  'cancelling an online order restores reserved stock'
);
select is(
  (
    select s.status
    from public.inventory_sales s
    where s.order_id = (
      select o.id from public.orders o
      where o.order_reference = (select result ->> 'order_reference' from inventory_order_test)
    )
  ),
  'cancelled',
  'cancelled orders are excluded from completed sales'
);
select ok(
  (
    select not i.stock_decremented
    from public.inventory_sale_items i
    join public.inventory_sales s on s.id = i.sale_id
    where s.order_id = (
      select o.id from public.orders o
      where o.order_reference = (select result ->> 'order_reference' from inventory_order_test)
    )
  ),
  'cancelled order items no longer reserve stock'
);

select throws_ok(
  $$select public.create_order(
    '{"full_name":"Inventory Test","mobile":"09171234567","address":"12 Main Street","purok_landmark":"Purok 1","delivery_location":{"latitude":7.316744899887704,"longitude":125.6889968161894}}'::jsonb,
    (
      select jsonb_build_array(jsonb_build_object('product_id', p.id, 'quantity', 6))
      from public.products p
      where p.slug = 'golden-fries'
    ),
    (now() at time zone 'Asia/Manila')::date + 1,
    (select opening_time from public.business_settings where id = true),
    ''
  )$$,
  '22023',
  'There is not enough stock to complete this order.',
  'online orders cannot oversell tracked stock'
);

select * from finish();
rollback;
