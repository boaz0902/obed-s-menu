create table if not exists public.notification_settings (
  id boolean primary key default true check (id),
  push_enabled boolean not null default false,
  sms_enabled boolean not null default false,
  sms_recipient text,
  updated_at timestamptz not null default now(),
  constraint notification_settings_sms_recipient_check check (
    sms_recipient is null
    or sms_recipient ~ '^(\+639[0-9]{9}|09[0-9]{9})$'
  )
);

insert into public.notification_settings (id)
values (true)
on conflict (id) do nothing;

drop trigger if exists notification_settings_set_updated_at on public.notification_settings;
create trigger notification_settings_set_updated_at
  before update on public.notification_settings
  for each row execute function public.set_updated_at();

alter table public.notification_settings enable row level security;
revoke all on public.notification_settings from anon, authenticated;

create table if not exists public.admin_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.admin_users (user_id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists admin_push_subscriptions_user_idx
  on public.admin_push_subscriptions (user_id);

drop trigger if exists admin_push_subscriptions_set_updated_at on public.admin_push_subscriptions;
create trigger admin_push_subscriptions_set_updated_at
  before update on public.admin_push_subscriptions
  for each row execute function public.set_updated_at();

alter table public.admin_push_subscriptions enable row level security;
revoke all on public.admin_push_subscriptions from anon, authenticated;

create table if not exists public.order_notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  channel text not null check (channel in ('push', 'sms')),
  recipient_key text not null,
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  attempt_count integer not null default 1 check (attempt_count > 0),
  error_message text,
  sent_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (order_id, channel, recipient_key)
);

alter table public.order_notification_deliveries enable row level security;
revoke all on public.order_notification_deliveries from anon, authenticated;

grant select, insert, update, delete on public.notification_settings to service_role;
grant select, insert, update, delete on public.admin_push_subscriptions to service_role;
grant select, insert, update, delete on public.order_notification_deliveries to service_role;

create or replace function public.claim_order_notification_delivery(
  p_order_id uuid,
  p_channel text,
  p_recipient_key text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claimed uuid;
begin
  if p_channel not in ('push', 'sms') then
    raise exception using errcode = '22023', message = 'Invalid notification channel.';
  end if;

  insert into public.order_notification_deliveries (
    order_id, channel, recipient_key, status
  )
  values (p_order_id, p_channel, p_recipient_key, 'sending')
  on conflict (order_id, channel, recipient_key) do update
  set status = 'sending',
      attempt_count = public.order_notification_deliveries.attempt_count + 1,
      error_message = null,
      updated_at = now()
  where public.order_notification_deliveries.status = 'failed'
  returning id into v_claimed;

  return v_claimed is not null;
end;
$$;

create or replace function public.finish_order_notification_delivery(
  p_order_id uuid,
  p_channel text,
  p_recipient_key text,
  p_success boolean,
  p_error_message text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.order_notification_deliveries
  set status = case when p_success then 'sent' else 'failed' end,
      sent_at = case when p_success then now() else null end,
      error_message = case when p_success then null else left(coalesce(p_error_message, 'Delivery failed.'), 500) end,
      updated_at = now()
  where order_id = p_order_id
    and channel = p_channel
    and recipient_key = p_recipient_key
    and status = 'sending';
end;
$$;

revoke all on function public.claim_order_notification_delivery(uuid, text, text) from public, anon, authenticated;
revoke all on function public.finish_order_notification_delivery(uuid, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.claim_order_notification_delivery(uuid, text, text) to service_role;
grant execute on function public.finish_order_notification_delivery(uuid, text, text, boolean, text) to service_role;

create or replace function public.enrich_incoming_order_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
begin
  if new.event_type = 'incoming_order' and new.order_id is not null then
    select * into v_order from public.orders where id = new.order_id;
    if found then
      new.payload := coalesce(new.payload, '{}'::jsonb) || jsonb_build_object(
        'order_reference', v_order.order_reference,
        'customer_name', v_order.customer_name,
        'total', v_order.total,
        'status', v_order.status
      );
      new.message := 'New order ' || v_order.order_reference;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists notifications_enrich_incoming_order on public.notifications;
create trigger notifications_enrich_incoming_order
  before insert on public.notifications
  for each row execute function public.enrich_incoming_order_notification();

revoke all on function public.enrich_incoming_order_notification() from public, anon, authenticated;
