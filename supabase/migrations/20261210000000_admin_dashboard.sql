alter table public.business_settings
  add column if not exists advance_ordering_enabled boolean not null default true;

create or replace function public.restrict_free_delivery_threshold_to_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.free_delivery_threshold is distinct from old.free_delivery_threshold
     and not (select public.is_owner()) then
    raise exception using errcode = '42501', message = 'Only the Owner can change the free-delivery threshold.';
  end if;
  return new;
end;
$$;

drop trigger if exists business_settings_owner_threshold on public.business_settings;
create trigger business_settings_owner_threshold
  before update of free_delivery_threshold on public.business_settings
  for each row execute function public.restrict_free_delivery_threshold_to_owner();

alter table public.products
  add column if not exists is_available boolean not null default true;

alter table public.orders
  add column if not exists accepted_at timestamptz,
  add column if not exists rejected_at timestamptz,
  add column if not exists preparing_at timestamptz,
  add column if not exists ready_for_delivery_at timestamptz,
  add column if not exists out_for_delivery_at timestamptz,
  add column if not exists completed_at timestamptz,
  add column if not exists cancelled_at timestamptz,
  add column if not exists status_updated_at timestamptz not null default now();

alter table public.orders drop constraint if exists orders_status_check;

update public.orders
set status = case status
  when 'confirmed' then 'accepted'
  when 'ready' then 'ready_for_delivery'
  when 'delivered' then 'completed'
  else status
end,
    status_updated_at = updated_at,
    accepted_at = case when status = 'confirmed' then coalesce(accepted_at, updated_at) else accepted_at end,
    ready_for_delivery_at = case when status = 'ready' then coalesce(ready_for_delivery_at, updated_at) else ready_for_delivery_at end,
    completed_at = case when status = 'delivered' then coalesce(completed_at, updated_at) else completed_at end
where status in ('confirmed', 'ready', 'delivered');

alter table public.orders
  add constraint orders_status_check
  check (status in (
    'pending',
    'accepted',
    'preparing',
    'ready_for_delivery',
    'out_for_delivery',
    'completed',
    'rejected',
    'cancelled'
  ));

update public.orders
set status_updated_at = updated_at,
    accepted_at = case when status = 'accepted' then coalesce(accepted_at, updated_at) else accepted_at end,
    preparing_at = case when status = 'preparing' then coalesce(preparing_at, updated_at) else preparing_at end,
    ready_for_delivery_at = case when status = 'ready_for_delivery' then coalesce(ready_for_delivery_at, updated_at) else ready_for_delivery_at end,
    out_for_delivery_at = case when status = 'out_for_delivery' then coalesce(out_for_delivery_at, updated_at) else out_for_delivery_at end,
    completed_at = case when status = 'completed' then coalesce(completed_at, updated_at) else completed_at end,
    rejected_at = case when status = 'rejected' then coalesce(rejected_at, updated_at) else rejected_at end,
    cancelled_at = case when status = 'cancelled' then coalesce(cancelled_at, updated_at) else cancelled_at end
where status_updated_at > updated_at
   or (status = 'accepted' and accepted_at is null)
   or (status = 'preparing' and preparing_at is null)
   or (status = 'ready_for_delivery' and ready_for_delivery_at is null)
   or (status = 'out_for_delivery' and out_for_delivery_at is null)
   or (status = 'completed' and completed_at is null)
   or (status = 'rejected' and rejected_at is null)
   or (status = 'cancelled' and cancelled_at is null);

create or replace function public.set_order_status_timestamps()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status is distinct from new.status then
    new.status_updated_at := now();
    case new.status
      when 'accepted' then new.accepted_at := coalesce(new.accepted_at, now());
      when 'rejected' then new.rejected_at := coalesce(new.rejected_at, now());
      when 'preparing' then new.preparing_at := coalesce(new.preparing_at, now());
      when 'ready_for_delivery' then new.ready_for_delivery_at := coalesce(new.ready_for_delivery_at, now());
      when 'out_for_delivery' then new.out_for_delivery_at := coalesce(new.out_for_delivery_at, now());
      when 'completed' then new.completed_at := coalesce(new.completed_at, now());
      when 'cancelled' then new.cancelled_at := coalesce(new.cancelled_at, now());
      else null;
    end case;
  end if;
  return new;
end;
$$;

drop trigger if exists orders_set_status_timestamps on public.orders;
create trigger orders_set_status_timestamps
  before update of status on public.orders
  for each row execute function public.set_order_status_timestamps();

create or replace function public.enforce_advance_ordering_setting()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_advance_ordering_enabled boolean;
begin
  select advance_ordering_enabled
  into v_advance_ordering_enabled
  from public.business_settings
  where id = true;

  if v_advance_ordering_enabled is false
     and new.delivery_date > (now() at time zone 'Asia/Manila')::date then
    raise exception using errcode = '22023', message = 'Advance ordering is currently unavailable.';
  end if;
  return new;
end;
$$;

drop trigger if exists orders_enforce_advance_ordering on public.orders;
create trigger orders_enforce_advance_ordering
  before insert on public.orders
  for each row execute function public.enforce_advance_ordering_setting();

create or replace function public.enforce_product_availability()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_active boolean;
  v_is_available boolean;
begin
  if new.product_id is null then
    return new;
  end if;

  select is_active, is_available
  into v_is_active, v_is_available
  from public.products
  where id = new.product_id;

  if not found or not v_is_active or not v_is_available then
    raise exception using errcode = '22023', message = 'One or more selected menu items are no longer available.';
  end if;
  return new;
end;
$$;

drop trigger if exists order_items_enforce_product_availability on public.order_items;
create trigger order_items_enforce_product_availability
  before insert on public.order_items
  for each row execute function public.enforce_product_availability();

create table if not exists public.promotions (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 120),
  description text not null default '' check (length(description) <= 500),
  offer_label text,
  image_url text,
  call_to_action text not null default 'Find your favorites',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.promotions enable row level security;
revoke all on public.promotions from anon, authenticated;
grant select on public.promotions to anon, authenticated;
grant insert, update, delete on public.promotions to authenticated;

drop policy if exists "Active promotions are public" on public.promotions;
create policy "Active promotions are public"
  on public.promotions for select to anon, authenticated
  using (is_active);
drop policy if exists "Admins can manage promotions" on public.promotions;
create policy "Admins can manage promotions"
  on public.promotions for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop trigger if exists promotions_set_updated_at on public.promotions;
create trigger promotions_set_updated_at
  before update on public.promotions
  for each row execute function public.set_updated_at();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'product-images',
  'product-images',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public can read product images" on storage.objects;
create policy "Public can read product images"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'product-images');

drop policy if exists "Admins can upload product images" on storage.objects;
create policy "Admins can upload product images"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'product-images' and (select public.is_admin()));

drop policy if exists "Admins can update product images" on storage.objects;
create policy "Admins can update product images"
  on storage.objects for update to authenticated
  using (bucket_id = 'product-images' and (select public.is_admin()))
  with check (bucket_id = 'product-images' and (select public.is_admin()));

drop policy if exists "Admins can delete product images" on storage.objects;
create policy "Admins can delete product images"
  on storage.objects for delete to authenticated
  using (bucket_id = 'product-images' and (select public.is_admin()));

create or replace function public.admin_dashboard_summary()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_month_start date;
  v_daily_sales jsonb;
  v_monthly_sales jsonb;
begin
  if not (select public.is_admin()) then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;

  v_month_start := date_trunc('month', v_today::timestamp)::date;

  select coalesce(
    jsonb_agg(jsonb_build_object('date', day, 'sales', sales) order by day),
    '[]'::jsonb
  )
  into v_daily_sales
  from (
    select series.day::date as day, coalesce(sum(o.total), 0)::numeric as sales
    from generate_series((v_today - 6)::timestamp, v_today::timestamp, interval '1 day') as series(day)
    left join public.orders o
      on o.status = 'completed'
      and (o.completed_at at time zone 'Asia/Manila')::date = series.day::date
    group by series.day
  ) as daily;

  select coalesce(
    jsonb_agg(jsonb_build_object('month', month_start, 'sales', sales) order by month_start),
    '[]'::jsonb
  )
  into v_monthly_sales
  from (
    select series.month_start::date as month_start, coalesce(sum(o.total), 0)::numeric as sales
    from generate_series(
      (v_month_start - interval '5 months')::timestamp,
      v_month_start::timestamp,
      interval '1 month'
    ) as series(month_start)
    left join public.orders o
      on o.status = 'completed'
      and date_trunc('month', o.completed_at at time zone 'Asia/Manila') = series.month_start
    group by series.month_start
  ) as monthly;

  return jsonb_build_object(
    'today_total_orders', (
      select count(*) from public.orders
      where (created_at at time zone 'Asia/Manila')::date = v_today
    ),
    'today_sales', (
      select coalesce(sum(total), 0) from public.orders
      where status = 'completed'
        and (completed_at at time zone 'Asia/Manila')::date = v_today
    ),
    'pending_orders', (
      select count(*) from public.orders where status = 'pending'
    ),
    'preparing_orders', (
      select count(*) from public.orders where status = 'preparing'
    ),
    'completed_orders', (
      select count(*) from public.orders
      where status = 'completed'
        and (completed_at at time zone 'Asia/Manila')::date = v_today
    ),
    'scheduled_advance_orders', (
      select count(*) from public.orders
      where delivery_date > v_today
        and status not in ('completed', 'rejected', 'cancelled')
    ),
    'daily_sales', v_daily_sales,
    'monthly_sales', v_monthly_sales,
    'current_month_sales', (
      select coalesce(sum(total), 0) from public.orders
      where status = 'completed'
        and date_trunc('month', completed_at at time zone 'Asia/Manila') = v_month_start
    )
  );
end;
$$;

revoke all on function public.set_order_status_timestamps() from public, anon, authenticated;
revoke all on function public.enforce_advance_ordering_setting() from public, anon, authenticated;
revoke all on function public.enforce_product_availability() from public, anon, authenticated;
revoke all on function public.restrict_free_delivery_threshold_to_owner() from public, anon, authenticated;
revoke all on function public.admin_dashboard_summary() from public, anon, authenticated;
grant execute on function public.admin_dashboard_summary() to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'products'
    ) then
      alter publication supabase_realtime add table public.products;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'promotions'
    ) then
      alter publication supabase_realtime add table public.promotions;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'business_settings'
    ) then
      alter publication supabase_realtime add table public.business_settings;
    end if;
  end if;
end;
$$;
