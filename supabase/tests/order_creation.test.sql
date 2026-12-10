begin;
set local search_path = public, extensions;
select plan(10);

create temporary table created_order_test (scenario text, result jsonb);

insert into created_order_test (scenario, result)
select test_case.scenario, public.create_order(
  '{"full_name":"Test Customer","mobile":"09171234567","address":"12 Main Street","purok_landmark":"Purok 1"}'::jsonb,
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

update public.business_settings
set free_delivery_threshold = 178
where id = true;

insert into created_order_test (scenario, result)
select 'free_delivery', public.create_order(
  '{"full_name":"Test Customer","mobile":"09171234567","address":"12 Main Street","purok_landmark":"Purok 1"}'::jsonb,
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
values ('Extra test cheese', 20);
insert into public.product_addons (product_id, addon_id)
select p.id, a.id
from public.products p
cross join public.addon_options a
where p.slug = 'golden-fries' and a.name = 'Extra test cheese';

insert into created_order_test (scenario, result)
select 'with_addon', public.create_order(
  '{"full_name":"Test Customer","mobile":"09171234567","address":"12 Main Street","purok_landmark":"Purok 1"}'::jsonb,
  (
    select jsonb_build_array(jsonb_build_object(
      'product_id', p.id,
      'quantity', 2,
      'addon_ids', jsonb_build_array(a.id)
    ))
    from public.products p
    cross join public.addon_options a
    where p.slug = 'golden-fries' and a.name = 'Extra test cheese'
  ),
  (now() at time zone 'Asia/Manila')::date + 1,
  (select opening_time from public.business_settings where id = true),
  ''
);
select is(
  (select (result ->> 'subtotal')::numeric from created_order_test where scenario = 'with_addon'),
  218::numeric,
  'server adds selected add-on prices to each product unit'
);
select is(
  (select (result -> 'items' -> 0 ->> 'unit_price')::numeric from created_order_test where scenario = 'with_addon'),
  109::numeric,
  'order item stores its base price plus selected add-ons'
);
select is(
  (select result -> 'items' -> 0 -> 'addons' -> 0 ->> 'name' from created_order_test where scenario = 'with_addon'),
  'Extra test cheese',
  'order summary preserves the selected add-on snapshot'
);

select * from finish();
rollback;
