begin;
set local search_path = public, extensions;
select plan(18);

create temporary table created_order_test (scenario text, result jsonb);

insert into created_order_test (scenario, result)
select test_case.scenario, public.create_order(
  '{"full_name":"Test Customer","mobile":"09171234567","address":"12 Main Street","purok_landmark":"Purok 1","delivery_location":{"latitude":7.316744899887704,"longitude":125.6889968161894}}'::jsonb,
  (
    select jsonb_build_array(jsonb_build_object('product_id', p.id, 'quantity', 2, 'price', 0))
    from public.products p
    where p.slug = 'golden-fries' and p.is_active
  ),
  (now() at time zone 'Asia/Manila')::date + 1,
  (select opening_time from public.business_settings where id = true),
  'pgTAP order test'
)
from (select 'baseline'::text as scenario) test_case;

select is(
  (select (result ->> 'subtotal')::numeric from created_order_test where scenario = 'baseline'),
  178::numeric,
  'server calculates the subtotal from current product prices'
);
select is(
  (select (result ->> 'delivery_fee')::numeric from created_order_test where scenario = 'baseline'),
  15::numeric,
  'server applies the configured delivery fee'
);
select is(
  (select (result ->> 'total')::numeric from created_order_test where scenario = 'baseline'),
  193::numeric,
  'server calculates the final total'
);
select ok(
  not ((select result from created_order_test where scenario = 'baseline') ? 'customer_name')
    and not ((select result from created_order_test where scenario = 'baseline') ? 'customer_mobile'),
  'order creation does not return private customer details'
);
select is(
  (
    select (public.track_order(
      result ->> 'order_reference',
      result ->> 'tracking_token'
    ) ->> 'total')::numeric
    from created_order_test where scenario = 'baseline'
  ),
  193::numeric,
  'private tracking token returns the stored order summary'
);
select ok(
  (
    select abs(delivery_latitude - 7.316744899887704) < 0.000001
    from public.orders
    where order_reference = (select result ->> 'order_reference' from created_order_test where scenario = 'baseline')
  ),
  'order stores the customer latitude selected on the map'
);
select ok(
  (
    select abs(delivery_longitude - 125.6889968161894) < 0.000001
    from public.orders
    where order_reference = (select result ->> 'order_reference' from created_order_test where scenario = 'baseline')
  ),
  'order stores the customer longitude selected on the map'
);

update public.business_settings
set free_delivery_threshold = 178
where id = true;

insert into created_order_test (scenario, result)
select 'free_delivery', public.create_order(
  '{"full_name":"Test Customer","mobile":"09171234567","address":"12 Main Street","purok_landmark":"Purok 1","delivery_location":{"latitude":7.316744899887704,"longitude":125.6889968161894}}'::jsonb,
  (
    select jsonb_build_array(jsonb_build_object('product_id', p.id, 'quantity', 2))
    from public.products p
    where p.slug = 'golden-fries' and p.is_active
  ),
  (now() at time zone 'Asia/Manila')::date + 1,
  (select opening_time from public.business_settings where id = true),
  ''
);
select is(
  (select (result ->> 'delivery_fee')::numeric from created_order_test where scenario = 'free_delivery'),
  0::numeric,
  'server waives delivery at the configured free-delivery threshold'
);
select is(
  (select (result ->> 'total')::numeric from created_order_test where scenario = 'free_delivery'),
  178::numeric,
  'server total reflects free-delivery eligibility'
);

insert into public.addon_options (name, price)
values ('Included test cheese', 20), ('Extra test BBQ', 10);
insert into public.product_addons (product_id, addon_id)
select p.id, a.id
from public.products p
cross join public.addon_options a
where p.slug = 'golden-fries' and a.name in ('Included test cheese', 'Extra test BBQ');

insert into created_order_test (scenario, result)
select 'with_flavors', public.create_order(
  '{"full_name":"Test Customer","mobile":"09171234567","address":"12 Main Street","purok_landmark":"Purok 1","delivery_location":{"latitude":7.316744899887704,"longitude":125.6889968161894}}'::jsonb,
  (
    select jsonb_build_array(jsonb_build_object(
      'product_id', p.id,
      'quantity', 2,
      'included_addon_id', included.id,
      'extra_addon_ids', jsonb_build_array(extra.id)
    ))
    from public.products p
    cross join public.addon_options included
    cross join public.addon_options extra
    where p.slug = 'golden-fries'
      and included.name = 'Included test cheese'
      and extra.name = 'Extra test BBQ'
  ),
  (now() at time zone 'Asia/Manila')::date + 1,
  (select opening_time from public.business_settings where id = true),
  ''
);
select is(
  (select (result ->> 'subtotal')::numeric from created_order_test where scenario = 'with_flavors'),
  198::numeric,
  'server charges only extra flavors for each product unit'
);
select is(
  (select (result -> 'items' -> 0 ->> 'unit_price')::numeric from created_order_test where scenario = 'with_flavors'),
  99::numeric,
  'order item stores its base price plus paid extra flavors'
);
select is(
  (select result -> 'items' -> 0 -> 'addons' -> 0 ->> 'name' from created_order_test where scenario = 'with_flavors'),
  'Included test cheese',
  'order summary preserves the included flavor snapshot'
);
select is(
  (select result -> 'items' -> 0 -> 'addons' -> 0 ->> 'price' from created_order_test where scenario = 'with_flavors'),
  '0',
  'included flavor has no additional charge'
);
select is(
  (select result -> 'items' -> 0 -> 'addons' -> 0 ->> 'included' from created_order_test where scenario = 'with_flavors'),
  'true',
  'order summary marks the included flavor'
);
select is(
  (select result -> 'items' -> 0 -> 'addons' -> 1 ->> 'name' from created_order_test where scenario = 'with_flavors'),
  'Extra test BBQ',
  'order summary preserves the paid extra flavor snapshot'
);
select is(
  (select result -> 'items' -> 0 -> 'addons' -> 1 ->> 'included' from created_order_test where scenario = 'with_flavors'),
  'false',
  'order summary marks the paid extra flavor'
);
select throws_ok(
  $$select public.create_order(
    '{}'::jsonb,
    '[]'::jsonb,
    current_date,
    time '15:00',
    ''
  )$$,
  '22023',
  'Choose a delivery location on the map.',
  'server requires map coordinates for each new order'
);
select throws_ok(
  $$select public.create_order(
    '{"delivery_location":{"latitude":91,"longitude":125}}'::jsonb,
    '[]'::jsonb,
    current_date,
    time '15:00',
    ''
  )$$,
  '22023',
  'The selected map location is invalid.',
  'server rejects coordinates outside the valid geographic ranges'
);

select * from finish();
rollback;
