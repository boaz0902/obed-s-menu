create table public.addon_options (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  price numeric(10, 2) not null check (price >= 0 and price = trunc(price)),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.product_addons (
  product_id uuid not null references public.products (id) on delete cascade,
  addon_id uuid not null references public.addon_options (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (product_id, addon_id)
);

create index product_addons_addon_idx on public.product_addons (addon_id);

alter table public.addon_options enable row level security;
alter table public.product_addons enable row level security;

create policy "Active add-ons are public"
  on public.addon_options for select to anon, authenticated
  using (is_active);
create policy "Admins can manage add-ons"
  on public.addon_options for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "Assigned active add-ons are public"
  on public.product_addons for select to anon, authenticated
  using (
    exists (
      select 1
      from public.products p
      join public.categories c on c.id = p.category_id and c.is_active
      join public.addon_options a on a.id = product_addons.addon_id and a.is_active
      where p.id = product_addons.product_id and p.is_active
    )
  );
create policy "Admins can manage product add-ons"
  on public.product_addons for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

revoke all on public.addon_options, public.product_addons from anon, authenticated;
grant select on public.addon_options, public.product_addons to anon, authenticated;
grant insert, update, delete on public.addon_options, public.product_addons to authenticated;

create trigger addon_options_set_updated_at
  before update on public.addon_options
  for each row execute function public.set_updated_at();

create function public.set_product_addons(p_product_id uuid, p_addon_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.is_admin()) then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;
  if p_product_id is null or not exists (
    select 1 from public.products where id = p_product_id
  ) then
    raise exception using errcode = '22023', message = 'Choose a valid product.';
  end if;
  if exists (
    select 1
    from unnest(coalesce(p_addon_ids, array[]::uuid[])) as selected(addon_id)
    left join public.addon_options a on a.id = selected.addon_id
    where a.id is null
  ) then
    raise exception using errcode = '22023', message = 'Choose valid add-on options.';
  end if;

  delete from public.product_addons where product_id = p_product_id;
  insert into public.product_addons (product_id, addon_id)
  select p_product_id, selected.addon_id
  from (
    select distinct addon_id
    from unnest(coalesce(p_addon_ids, array[]::uuid[])) as input(addon_id)
  ) as selected;
end;
$$;

revoke all on function public.set_product_addons(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.set_product_addons(uuid, uuid[]) to authenticated;

alter table public.order_items
  add column addons jsonb not null default '[]'::jsonb
    check (jsonb_typeof(addons) = 'array');

alter function public.create_order(jsonb, jsonb, date, time, text)
  rename to create_order_base;
revoke all on function public.create_order_base(jsonb, jsonb, date, time, text)
  from public, anon, authenticated;

create function public.create_order(
  p_customer jsonb,
  p_items jsonb,
  p_delivery_date date,
  p_delivery_time time,
  p_order_notes text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_base_items jsonb;
  v_order_id uuid;
  v_order_reference text;
  v_item jsonb;
  v_product_name text;
  v_product_image_url text;
  v_unit_price numeric(10, 2);
  v_addons jsonb;
  v_addon_count integer;
  v_quantity integer;
  v_subtotal numeric(12, 2) := 0;
  v_delivery_fee numeric(10, 2);
  v_delivery_fee_setting numeric(10, 2);
  v_free_delivery_threshold numeric(10, 2);
  v_order_items jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Order items must be provided as a list.';
  end if;
  if jsonb_array_length(p_items) not between 1 and 50 then
    raise exception using errcode = '22023', message = 'Add between 1 and 50 menu items.';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_items) as item(value)
    where jsonb_typeof(item.value) <> 'object'
       or jsonb_typeof(item.value -> 'product_id') <> 'string'
       or coalesce(item.value ->> 'product_id', '')
          !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or (item.value ? 'addon_ids'
           and jsonb_typeof(item.value -> 'addon_ids') is distinct from 'array')
  ) then
    raise exception using errcode = '22023', message = 'One or more menu item details are invalid.';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_items) as item(value)
    where jsonb_typeof(item.value -> 'quantity') is distinct from 'number'
  ) then
    raise exception using errcode = '22023', message = 'Menu item quantities must be whole numbers from 1 to 99.';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_items) as item(value)
    where (item.value ->> 'quantity')::numeric not between 1 and 99
       or (item.value ->> 'quantity')::numeric <> trunc((item.value ->> 'quantity')::numeric)
  ) then
    raise exception using errcode = '22023', message = 'Menu item quantities must be whole numbers from 1 to 99.';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_items) as item(value)
    cross join lateral jsonb_array_elements(coalesce(item.value -> 'addon_ids', '[]'::jsonb)) as selected(value)
    where jsonb_typeof(selected.value) <> 'string'
       or coalesce(selected.value #>> '{}', '')
          !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) then
    raise exception using errcode = '22023', message = 'One or more selected add-ons are invalid.';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_items) as item(value)
    cross join lateral jsonb_array_elements(coalesce(item.value -> 'addon_ids', '[]'::jsonb)) as selected(value)
    group by item.value, selected.value
    having count(*) > 1
  ) then
    raise exception using errcode = '22023', message = 'Remove duplicate add-ons from a menu item.';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_items) as item(value)
    group by item.value ->> 'product_id'
    having sum((item.value ->> 'quantity')::integer) > 99
  ) then
    raise exception using errcode = '22023', message = 'The quantity for each menu item cannot exceed 99.';
  end if;

  select jsonb_agg(
    jsonb_build_object('product_id', product_id, 'quantity', quantity)
    order by product_id
  )
  into v_base_items
  from (
    select
      item.value ->> 'product_id' as product_id,
      sum((item.value ->> 'quantity')::integer)::integer as quantity
    from jsonb_array_elements(p_items) as item(value)
    group by item.value ->> 'product_id'
  ) as grouped_items;

  v_result := public.create_order_base(
    p_customer,
    v_base_items,
    p_delivery_date,
    p_delivery_time,
    p_order_notes
  );
  v_order_reference := v_result ->> 'order_reference';
  select id into v_order_id
  from public.orders
  where order_reference = v_order_reference;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_quantity := (v_item ->> 'quantity')::integer;
    select
      p.name,
      p.image_url,
      p.price + selected.addon_total,
      selected.addons,
      selected.addon_count
    into
      v_product_name,
      v_product_image_url,
      v_unit_price,
      v_addons,
      v_addon_count
    from public.products p
    cross join lateral (
      select
        coalesce(sum(a.price), 0)::numeric(10, 2) as addon_total,
        coalesce(
          jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'price', a.price) order by a.name),
          '[]'::jsonb
        ) as addons,
        count(*)::integer as addon_count
      from jsonb_array_elements(coalesce(v_item -> 'addon_ids', '[]'::jsonb)) as selected(value)
      join public.product_addons pa
        on pa.product_id = p.id and pa.addon_id = (selected.value #>> '{}')::uuid
      join public.addon_options a on a.id = pa.addon_id and a.is_active
    ) as selected
    where p.id = (v_item ->> 'product_id')::uuid;

    if not found or v_addon_count <> jsonb_array_length(coalesce(v_item -> 'addon_ids', '[]'::jsonb)) then
      raise exception using errcode = '22023', message = 'An add-on is no longer available for a selected menu item.';
    end if;

    v_subtotal := v_subtotal + v_unit_price * v_quantity;
    v_order_items := v_order_items || jsonb_build_array(jsonb_build_object(
      'product_id', v_item ->> 'product_id',
      'product_name', v_product_name,
      'product_image_url', v_product_image_url,
      'unit_price', v_unit_price,
      'quantity', v_quantity,
      'line_total', v_unit_price * v_quantity,
      'addons', v_addons
    ));
  end loop;

  delete from public.order_items where order_id = v_order_id;
  insert into public.order_items (
    order_id,
    product_id,
    product_name,
    product_image_url,
    unit_price,
    quantity,
    line_total,
    addons
  )
  select
    v_order_id,
    (item.value ->> 'product_id')::uuid,
    item.value ->> 'product_name',
    item.value ->> 'product_image_url',
    (item.value ->> 'unit_price')::numeric,
    (item.value ->> 'quantity')::integer,
    (item.value ->> 'line_total')::numeric,
    item.value -> 'addons'
  from jsonb_array_elements(v_order_items) as item(value);

  select delivery_fee, free_delivery_threshold
  into v_delivery_fee_setting, v_free_delivery_threshold
  from public.business_settings
  where id = true;
  v_delivery_fee := case
    when v_free_delivery_threshold is not null
      and v_subtotal >= v_free_delivery_threshold then 0
    else v_delivery_fee_setting
  end;
  update public.orders
  set subtotal = v_subtotal,
      delivery_fee = v_delivery_fee,
      total = v_subtotal + v_delivery_fee
  where id = v_order_id;

  return v_result || jsonb_build_object(
    'subtotal', v_subtotal,
    'delivery_fee', v_delivery_fee,
    'total', v_subtotal + v_delivery_fee,
    'items', v_order_items
  );
end;
$$;

revoke all on function public.create_order(jsonb, jsonb, date, time, text)
  from public, anon, authenticated;
grant execute on function public.create_order(jsonb, jsonb, date, time, text)
  to anon, authenticated;

create or replace function public.track_order(p_order_reference text, p_tracking_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_items jsonb;
begin
  if coalesce(p_order_reference, '') = ''
     or coalesce(p_tracking_token, '') !~* '^[0-9a-f]{64}$' then
    raise exception using errcode = '42501', message = 'Order reference or tracking link is invalid.';
  end if;

  select * into v_order
  from public.orders
  where order_reference = upper(trim(p_order_reference))
    and tracking_token_hash = encode(extensions.digest(p_tracking_token, 'sha256'), 'hex');
  if not found then
    raise exception using errcode = '42501', message = 'Order reference or tracking link is invalid.';
  end if;

  select jsonb_agg(
    jsonb_build_object(
      'product_id', product_id,
      'product_name', product_name,
      'product_image_url', product_image_url,
      'unit_price', unit_price,
      'quantity', quantity,
      'line_total', line_total,
      'addons', addons
    )
    order by created_at, id
  )
  into v_items
  from public.order_items
  where order_id = v_order.id;

  return jsonb_build_object(
    'order_reference', v_order.order_reference,
    'status', v_order.status,
    'delivery_date', v_order.delivery_date,
    'delivery_time', v_order.delivery_time,
    'slot_interval_minutes', v_order.slot_interval_minutes,
    'timezone', v_order.timezone,
    'subtotal', v_order.subtotal,
    'delivery_fee', v_order.delivery_fee,
    'discount', v_order.discount,
    'total', v_order.total,
    'payment_method', v_order.payment_method,
    'items', coalesce(v_items, '[]'::jsonb)
  );
end;
$$;

revoke all on function public.track_order(text, text) from public, anon, authenticated;
grant execute on function public.track_order(text, text) to anon, authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'addon_options'
     ) then
    alter publication supabase_realtime add table public.addon_options;
  end if;
end;
$$;
