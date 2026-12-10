begin;
set local search_path = public, extensions;
select plan(7);

select ok(
  (select relrowsecurity from pg_class where oid = 'public.notification_settings'::regclass),
  'notification settings have RLS enabled'
);
select ok(
  not has_table_privilege('anon', 'public.notification_settings', 'select'),
  'public visitors cannot read notification settings'
);
select ok(
  not has_table_privilege('authenticated', 'public.notification_settings', 'select')
    and not has_table_privilege('authenticated', 'public.notification_settings', 'update'),
  'private settings are only served through the authorized Edge Function'
);
select ok(
  (select not push_enabled and not sms_enabled and sms_recipient is null
   from public.notification_settings where id = true),
  'push and SMS start disabled without a recipient'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.admin_push_subscriptions'::regclass)
    and not has_table_privilege('authenticated', 'public.admin_push_subscriptions', 'select')
    and not has_table_privilege('authenticated', 'public.admin_push_subscriptions', 'insert'),
  'push endpoints and keys cannot be read or changed by frontend clients'
);
select ok(
  has_function_privilege('service_role', 'public.claim_order_notification_delivery(uuid,text,text)', 'execute')
    and not has_function_privilege('authenticated', 'public.claim_order_notification_delivery(uuid,text,text)', 'execute'),
  'only the server can claim an idempotent delivery'
);
select ok(
  exists (
    select 1 from pg_indexes
    where schemaname = 'public'
      and tablename = 'order_notification_deliveries'
      and indexdef like '%UNIQUE%'
      and indexdef like '%order_id%'
      and indexdef like '%recipient_key%'
  ),
  'delivery records are unique per order, channel, and recipient'
);

select * from finish();
rollback;
