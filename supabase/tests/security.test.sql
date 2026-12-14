begin;
set local search_path = public, extensions;
select plan(16);

select ok((select relrowsecurity from pg_class where oid = 'public.profiles'::regclass), 'profiles have RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.admin_users'::regclass), 'admin users have RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.categories'::regclass), 'categories have RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.products'::regclass), 'products have RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.business_settings'::regclass), 'business settings have RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.orders'::regclass), 'orders have RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.order_items'::regclass), 'order items have RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.notifications'::regclass), 'notifications have RLS enabled');
select ok(not has_table_privilege('anon', 'public.admin_users', 'select'), 'anonymous users cannot read admin records');
select ok(not has_table_privilege('authenticated', 'public.admin_users', 'insert'), 'authenticated users cannot assign admin roles');
select ok(not has_table_privilege('authenticated', 'public.admin_users', 'update'), 'authenticated users cannot change admin roles');
select ok(not has_table_privilege('anon', 'public.orders', 'select'), 'anonymous users cannot read orders');
select ok(not has_table_privilege('anon', 'public.order_items', 'select'), 'anonymous users cannot read order items');
select ok(
  has_column_privilege('anon', 'public.products', 'name', 'select')
    and has_column_privilege('anon', 'public.products', 'stock_quantity', 'select'),
  'anonymous users can read menu products and their sellable stock'
);
select ok(has_function_privilege('anon', 'public.create_order(jsonb,jsonb,date,time,text)', 'execute'), 'anonymous customers can submit orders through the RPC');
select ok(has_function_privilege('anon', 'public.track_order(text,text)', 'execute'), 'tracking RPC is callable without exposing order tables');

select * from finish();
rollback;
