begin;
set local search_path = public, extensions;
select plan(14);

select ok(
  (select relrowsecurity from pg_class where oid = 'public.promotions'::regclass),
  'promotions have RLS enabled'
);
select ok(
  not has_table_privilege('anon', 'public.promotions', 'insert'),
  'anonymous users cannot create promotions'
);
select ok(
  not has_function_privilege('anon', 'public.admin_dashboard_summary()', 'execute'),
  'anonymous users cannot access admin sales reports'
);
select ok(
  has_function_privilege('authenticated', 'public.admin_dashboard_summary()', 'execute'),
  'authenticated admins can request the protected report function'
);
select ok(
  has_column('public', 'products', 'is_available'),
  'products distinguish sold-out from archived items'
);
select ok(
  has_column('public', 'business_settings', 'advance_ordering_enabled'),
  'business settings store advance-ordering availability'
);
select ok(
  has_column('public', 'orders', 'accepted_at')
    and has_column('public', 'orders', 'rejected_at')
    and has_column('public', 'orders', 'completed_at')
    and has_column('public', 'orders', 'status_updated_at'),
  'important order status timestamps are stored'
);
select ok(
  (select count(*) = 1 from storage.buckets where id = 'product-images' and public),
  'product and promotion image bucket is public-read'
);
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname = 'Admins can upload product images'
  ),
  'only admins may upload product and promotion images'
);
select ok(
  (select free_delivery_threshold is null from public.business_settings where id = true),
  'free delivery threshold remains unset until configured'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.addon_options'::regclass)
    and (select relrowsecurity from pg_class where oid = 'public.product_addons'::regclass),
  'add-on catalog and product assignments have RLS enabled'
);
select ok(
  not has_table_privilege('anon', 'public.addon_options', 'insert'),
  'anonymous customers cannot create add-on options'
);
select ok(
  has_table_privilege('authenticated', 'public.addon_options', 'insert')
    and has_function_privilege('authenticated', 'public.set_product_addons(uuid,uuid[])', 'execute'),
  'admins can manage add-on options and product assignments'
);
select ok(
  not has_function_privilege('anon', 'public.set_product_addons(uuid,uuid[])', 'execute'),
  'anonymous customers cannot change product add-on assignments'
);

select * from finish();
rollback;
