create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  full_name text,
  phone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.admin_users (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'partner')),
  created_at timestamptz not null default now(),
  constraint admin_users_one_account_per_role unique (role)
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  note text not null default '',
  image_url text not null,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.categories (id) on delete restrict,
  slug text not null unique,
  name text not null,
  description text not null default '',
  price numeric(10, 2) not null check (price >= 0 and price = trunc(price)),
  image_url text not null,
  badge text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index products_category_active_order_idx
  on public.products (category_id, is_active, sort_order);

create table public.business_settings (
  id boolean primary key default true check (id),
  business_name text not null check (length(trim(business_name)) between 1 and 120),
  contact_number text check (contact_number is null or length(contact_number) <= 32),
  location text not null check (length(trim(location)) between 1 and 300),
  opening_time time not null,
  closing_time time not null,
  timezone text not null default 'Asia/Manila' check (timezone = 'Asia/Manila'),
  delivery_fee numeric(10, 2) not null
    check (delivery_fee >= 0 and delivery_fee = trunc(delivery_fee)),
  free_delivery_threshold numeric(10, 2)
    check (free_delivery_threshold is null or (free_delivery_threshold >= 0 and free_delivery_threshold = trunc(free_delivery_threshold))),
  is_available boolean not null default true,
  operating_days smallint[] not null default array[0, 1, 2, 3, 4, 5, 6]::smallint[],
  slot_interval_minutes smallint not null default 30
    check (slot_interval_minutes between 1 and 240),
  updated_at timestamptz not null default now(),
  constraint business_settings_hours_check check (opening_time < closing_time),
  constraint business_settings_slot_fits_check check (
    closing_time - opening_time >= make_interval(mins => slot_interval_minutes)
  ),
  constraint business_settings_operating_days_check check (
    cardinality(operating_days) between 1 and 7
    and operating_days <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[]
  )
);

insert into public.business_settings (
  id, business_name, location, opening_time, closing_time, timezone, delivery_fee
)
values (
  true,
  'Obed''s Menu',
  'Purok 1, Salvacion, Panabo City, Philippines',
  time '15:00',
  time '19:00',
  'Asia/Manila',
  15
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  order_reference text not null unique,
  customer_id uuid references auth.users (id) on delete set null,
  customer_name text not null,
  customer_mobile text not null,
  delivery_address text not null,
  purok_landmark text not null,
  order_notes text not null default '',
  delivery_date date not null,
  delivery_time time not null,
  slot_interval_minutes smallint not null check (slot_interval_minutes between 1 and 240),
  timezone text not null,
  scheduled_at timestamptz not null,
  status text not null default 'pending'
    check (status in ('pending', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'cancelled')),
  subtotal numeric(12, 2) not null check (subtotal >= 0),
  delivery_fee numeric(10, 2) not null check (delivery_fee >= 0),
  discount numeric(10, 2) not null default 0 check (discount >= 0),
  total numeric(12, 2) not null check (total >= 0),
  payment_method text not null default 'Cash on Delivery'
    check (payment_method = 'Cash on Delivery'),
  tracking_token_hash text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint orders_total_matches_components_check check (total = subtotal - discount + delivery_fee)
);

create index orders_customer_created_idx
  on public.orders (customer_id, created_at desc);
create index orders_status_scheduled_idx
  on public.orders (status, scheduled_at);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  product_id uuid references public.products (id) on delete set null,
  product_name text not null,
  product_image_url text not null,
  unit_price numeric(10, 2) not null check (unit_price >= 0),
  quantity integer not null check (quantity between 1 and 99),
  line_total numeric(12, 2) not null check (line_total = unit_price * quantity),
  created_at timestamptz not null default now()
);

create index order_items_order_idx on public.order_items (order_id);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.orders (id) on delete cascade,
  admin_user_id uuid references public.admin_users (user_id) on delete set null,
  event_type text not null check (event_type in ('incoming_order', 'order_status_changed')),
  message text not null,
  payload jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index notifications_admin_created_idx
  on public.notifications (admin_user_id, created_at desc);

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();
create trigger categories_set_updated_at
  before update on public.categories
  for each row execute function public.set_updated_at();
create trigger products_set_updated_at
  before update on public.products
  for each row execute function public.set_updated_at();
create trigger business_settings_set_updated_at
  before update on public.business_settings
  for each row execute function public.set_updated_at();
create trigger orders_set_updated_at
  before update on public.orders
  for each row execute function public.set_updated_at();

create function public.notify_order_status_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notifications (order_id, event_type, message, payload)
  values (
    new.id,
    'order_status_changed',
    'Order ' || new.order_reference || ' is now ' || replace(new.status, '_', ' '),
    jsonb_build_object(
      'order_reference', new.order_reference,
      'old_status', old.status,
      'new_status', new.status
    )
  );
  return new;
end;
$$;

create trigger orders_notify_status_change
  after update of status on public.orders
  for each row
  when (old.status is distinct from new.status)
  execute function public.notify_order_status_change();

create function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id, full_name)
  values (new.id, nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''))
  on conflict (user_id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.admin_users
    where user_id = (select auth.uid())
  );
$$;

create function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.admin_users
    where user_id = (select auth.uid())
      and role = 'owner'
  );
$$;

create function public.set_partner_admin(p_user_id uuid, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_owner() then
    raise exception using errcode = '42501', message = 'Only the owner can manage partner access.';
  end if;
  if p_user_id is null or p_user_id = (select auth.uid()) then
    raise exception using errcode = '22023', message = 'Choose a different account for partner access.';
  end if;
  if not exists (select 1 from auth.users where id = p_user_id) then
    raise exception using errcode = '22023', message = 'The selected account does not exist.';
  end if;

  if p_enabled then
    if exists (
      select 1 from public.admin_users
      where user_id = p_user_id and role = 'owner'
    ) then
      raise exception using errcode = '22023', message = 'The owner account cannot be changed to a partner.';
    end if;
    insert into public.admin_users (user_id, role)
    values (p_user_id, 'partner')
    on conflict (user_id) do update set role = excluded.role;
  else
    delete from public.admin_users
    where user_id = p_user_id and role = 'partner';
  end if;
end;
$$;

alter table public.profiles enable row level security;
alter table public.admin_users enable row level security;
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.business_settings enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.notifications enable row level security;

create policy "Profiles readable by account or admin"
  on public.profiles for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));
create policy "Profiles updateable by account"
  on public.profiles for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "Admins can read own admin record"
  on public.admin_users for select to authenticated
  using (user_id = (select auth.uid()));

create policy "Active categories are public"
  on public.categories for select to anon, authenticated
  using (is_active);
create policy "Admins can manage categories"
  on public.categories for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "Active products in active categories are public"
  on public.products for select to anon, authenticated
  using (
    is_active and exists (
      select 1 from public.categories c
      where c.id = category_id and c.is_active
    )
  );
create policy "Admins can manage products"
  on public.products for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "Business settings are public"
  on public.business_settings for select to anon, authenticated
  using (true);
create policy "Admins can update business settings"
  on public.business_settings for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "Customers and admins can read permitted orders"
  on public.orders for select to authenticated
  using (
    (select public.is_admin())
    or (customer_id is not null and customer_id = (select auth.uid()))
  );
create policy "Admins can update order status"
  on public.orders for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "Customers and admins can read permitted order items"
  on public.order_items for select to authenticated
  using (
    exists (
      select 1 from public.orders o
      where o.id = order_id
        and (
          (select public.is_admin())
          or (o.customer_id is not null and o.customer_id = (select auth.uid()))
        )
    )
  );

create policy "Admins can read notifications"
  on public.notifications for select to authenticated
  using (
    (select public.is_admin())
    and (admin_user_id is null or admin_user_id = (select auth.uid()))
  );
create policy "Admins can mark notifications read"
  on public.notifications for update to authenticated
  using (
    (select public.is_admin())
    and (admin_user_id is null or admin_user_id = (select auth.uid()))
  )
  with check (
    (select public.is_admin())
    and (admin_user_id is null or admin_user_id = (select auth.uid()))
  );

revoke all on public.profiles from anon, authenticated;
revoke all on public.admin_users from anon, authenticated;
revoke all on public.categories from anon, authenticated;
revoke all on public.products from anon, authenticated;
revoke all on public.business_settings from anon, authenticated;
revoke all on public.orders from anon, authenticated;
revoke all on public.order_items from anon, authenticated;
revoke all on public.notifications from anon, authenticated;

grant select on public.profiles to authenticated;
grant update (full_name, phone) on public.profiles to authenticated;
grant select on public.admin_users to authenticated;
grant select on public.categories, public.products, public.business_settings to anon, authenticated;
grant insert, update, delete on public.categories, public.products to authenticated;
grant update on public.business_settings to authenticated;
grant select on public.orders, public.order_items, public.notifications to authenticated;
grant update (status) on public.orders to authenticated;
grant update (read_at) on public.notifications to authenticated;

revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.handle_new_auth_user() from public, anon, authenticated;
revoke all on function public.notify_order_status_change() from public, anon, authenticated;
revoke all on function public.is_admin() from public;
revoke all on function public.is_owner() from public;
revoke all on function public.set_partner_admin(uuid, boolean) from public, anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.is_owner() to authenticated;
grant execute on function public.set_partner_admin(uuid, boolean) to authenticated;

alter table public.orders replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'orders'
     ) then
    alter publication supabase_realtime add table public.orders;
  end if;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'notifications'
     ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
end;
$$;
