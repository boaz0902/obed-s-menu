begin;
set local search_path = public, extensions;
select plan(7);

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

select * from finish();
rollback;
