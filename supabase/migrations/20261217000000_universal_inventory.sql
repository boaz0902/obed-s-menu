create table if not exists public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  product_id uuid unique references public.products (id) on delete restrict,
  name text not null check (length(trim(name)) between 1 and 120),
  tracking_type text not null check (tracking_type in ('piece', 'weight', 'volume', 'serving')),
  base_unit text not null check (base_unit in ('piece', 'g', 'ml', 'serving')),
  quantity_on_hand numeric(18, 6) not null default 0 check (quantity_on_hand >= 0),
  low_stock_threshold numeric(18, 6) not null default 0 check (low_stock_threshold >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint inventory_items_type_unit_check check (
    (tracking_type = 'piece' and base_unit = 'piece')
    or (tracking_type = 'weight' and base_unit = 'g')
    or (tracking_type = 'volume' and base_unit = 'ml')
    or (tracking_type = 'serving' and base_unit = 'serving')
  )
);

create table if not exists public.product_inventory_config (
  product_id uuid primary key references public.products (id) on delete restrict,
  inventory_mode text not null default 'none' check (inventory_mode in ('none', 'direct', 'recipe')),
  inventory_item_id uuid references public.inventory_items (id) on delete restrict,
  sale_mode text not null default 'standard' check (sale_mode in ('standard', 'measured')),
  standard_quantity numeric(18, 6) not null default 1 check (standard_quantity > 0),
  price_per_base_unit numeric(12, 4) check (price_per_base_unit is null or price_per_base_unit >= 0),
  updated_at timestamptz not null default now(),
  constraint product_inventory_config_item_check check (
    (inventory_mode = 'direct' and inventory_item_id is not null)
    or (inventory_mode in ('none', 'recipe') and inventory_item_id is null)
  )
);

create table if not exists public.product_recipe_lines (
  product_id uuid not null references public.products (id) on delete restrict,
  inventory_item_id uuid not null references public.inventory_items (id) on delete restrict,
  quantity_per_sale numeric(18, 6) not null check (quantity_per_sale > 0),
  created_at timestamptz not null default now(),
  primary key (product_id, inventory_item_id)
);

create table if not exists public.inventory_item_purchases (
  id uuid primary key default gen_random_uuid(),
  inventory_item_id uuid not null references public.inventory_items (id) on delete restrict,
  legacy_purchase_id uuid unique,
  base_unit text not null check (base_unit in ('piece', 'g', 'ml', 'serving')),
  pack_count integer check (pack_count is null or pack_count between 1 and 100000),
  purchase_unit text not null default 'pack' check (length(trim(purchase_unit)) between 1 and 24),
  quantity numeric(18, 6),
  unit_cost numeric(14, 6),
  total_cost numeric(14, 2) not null check (total_cost >= 0),
  remaining_quantity numeric(18, 6) not null default 0 check (remaining_quantity >= 0),
  remaining_cost numeric(14, 2) not null default 0 check (remaining_cost >= 0),
  purchase_date date not null default current_date,
  supplier text not null default '' check (length(supplier) <= 120),
  notes text not null default '' check (length(notes) <= 500),
  counted_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint inventory_item_purchase_count_check check (
    (quantity is null and unit_cost is null and remaining_quantity = 0 and remaining_cost = 0)
    or (quantity > 0 and unit_cost >= 0 and remaining_quantity <= quantity and remaining_cost <= total_cost)
  )
);

create table if not exists public.inventory_item_adjustments (
  id uuid primary key default gen_random_uuid(),
  inventory_item_id uuid not null references public.inventory_items (id) on delete restrict,
  base_unit text not null check (base_unit in ('piece', 'g', 'ml', 'serving')),
  quantity numeric(18, 6) not null check (quantity > 0),
  reason text not null check (reason in ('damaged', 'spoiled', 'missing', 'other')),
  notes text not null default '' check (length(notes) <= 500),
  cost_total numeric(14, 2) not null default 0 check (cost_total >= 0),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.inventory_item_consumptions (
  sale_item_id uuid not null references public.inventory_sale_items (id) on delete restrict,
  inventory_item_id uuid not null references public.inventory_items (id) on delete restrict,
  base_unit text not null check (base_unit in ('piece', 'g', 'ml', 'serving')),
  quantity numeric(18, 6) not null check (quantity > 0),
  cost_total numeric(14, 2) not null default 0 check (cost_total >= 0),
  primary key (sale_item_id, inventory_item_id)
);

create table if not exists public.inventory_item_cost_allocations (
  id uuid primary key default gen_random_uuid(),
  inventory_item_id uuid not null references public.inventory_items (id) on delete restrict,
  base_unit text not null check (base_unit in ('piece', 'g', 'ml', 'serving')),
  purchase_id uuid not null references public.inventory_item_purchases (id) on delete restrict,
  sale_item_id uuid references public.inventory_sale_items (id) on delete restrict,
  adjustment_id uuid references public.inventory_item_adjustments (id) on delete restrict,
  quantity numeric(18, 6) not null check (quantity > 0),
  cost_amount numeric(14, 2) not null check (cost_amount >= 0),
  created_at timestamptz not null default now(),
  constraint inventory_item_cost_allocation_source_check check (
    num_nonnulls(sale_item_id, adjustment_id) = 1
  )
);

create table if not exists public.inventory_item_movements (
  id uuid primary key default gen_random_uuid(),
  legacy_movement_id uuid unique,
  inventory_item_id uuid not null references public.inventory_items (id) on delete restrict,
  base_unit text not null check (base_unit in ('piece', 'g', 'ml', 'serving')),
  movement_type text not null check (movement_type in ('purchase', 'sale', 'sale_cancelled', 'adjustment')),
  quantity_delta numeric(18, 6) not null check (quantity_delta <> 0),
  purchase_id uuid references public.inventory_item_purchases (id) on delete restrict,
  sale_item_id uuid references public.inventory_sale_items (id) on delete restrict,
  adjustment_id uuid references public.inventory_item_adjustments (id) on delete restrict,
  inventory_unit text not null,
  note text not null default '',
  cost_amount numeric(14, 2) not null default 0 check (cost_amount >= 0),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint inventory_item_movement_source_check check (
    (legacy_movement_id is null and num_nonnulls(purchase_id, sale_item_id, adjustment_id) = 1)
    or (legacy_movement_id is not null and num_nonnulls(purchase_id, sale_item_id, adjustment_id) <= 1)
  )
);

alter table public.inventory_sale_items
  alter column quantity type numeric(18, 6) using quantity::numeric(18, 6),
  alter column unit_price type numeric(12, 4) using unit_price::numeric(12, 4),
  drop constraint if exists inventory_sale_items_line_total_check,
  add constraint inventory_sale_items_line_total_check
    check (line_total = round(unit_price * quantity, 2));

create index if not exists inventory_item_purchases_fifo_idx
  on public.inventory_item_purchases (inventory_item_id, purchase_date, created_at, id)
  where remaining_quantity > 0;
create index if not exists inventory_item_purchases_date_idx
  on public.inventory_item_purchases (purchase_date desc, created_at desc);
create index if not exists inventory_item_movements_item_created_idx
  on public.inventory_item_movements (inventory_item_id, created_at desc);
create index if not exists inventory_item_cost_allocations_sale_idx
  on public.inventory_item_cost_allocations (sale_item_id)
  where sale_item_id is not null;
create unique index if not exists inventory_item_cost_allocations_sale_purchase_idx
  on public.inventory_item_cost_allocations (sale_item_id, purchase_id, inventory_item_id)
  where sale_item_id is not null;
create unique index if not exists inventory_item_cost_allocations_adjustment_purchase_idx
  on public.inventory_item_cost_allocations (adjustment_id, purchase_id, inventory_item_id)
  where adjustment_id is not null;
create index if not exists product_recipe_lines_item_idx
  on public.product_recipe_lines (inventory_item_id);

alter table public.inventory_items enable row level security;
alter table public.product_inventory_config enable row level security;
alter table public.product_recipe_lines enable row level security;
alter table public.inventory_item_purchases enable row level security;
alter table public.inventory_item_adjustments enable row level security;
alter table public.inventory_item_consumptions enable row level security;
alter table public.inventory_item_cost_allocations enable row level security;
alter table public.inventory_item_movements enable row level security;

revoke all on public.inventory_items, public.product_inventory_config,
  public.product_recipe_lines, public.inventory_item_purchases,
  public.inventory_item_adjustments, public.inventory_item_consumptions,
  public.inventory_item_cost_allocations, public.inventory_item_movements
  from public, anon, authenticated;
grant select on public.inventory_items, public.product_inventory_config,
  public.product_recipe_lines, public.inventory_item_purchases,
  public.inventory_item_adjustments, public.inventory_item_consumptions,
  public.inventory_item_cost_allocations, public.inventory_item_movements
  to authenticated;

drop policy if exists "Admins manage universal inventory" on public.inventory_items;
create policy "Admins manage universal inventory" on public.inventory_items
  for all to authenticated using ((select public.is_admin()))
  with check ((select public.is_admin()));
drop policy if exists "Admins manage product inventory config" on public.product_inventory_config;
create policy "Admins manage product inventory config" on public.product_inventory_config
  for all to authenticated using ((select public.is_admin()))
  with check ((select public.is_admin()));
drop policy if exists "Admins manage product recipes" on public.product_recipe_lines;
create policy "Admins manage product recipes" on public.product_recipe_lines
  for all to authenticated using ((select public.is_admin()))
  with check ((select public.is_admin()));

do $$
declare
  v_policy_table text;
begin
  foreach v_policy_table in array array[
    'inventory_item_purchases',
    'inventory_item_adjustments',
    'inventory_item_consumptions',
    'inventory_item_cost_allocations',
    'inventory_item_movements'
  ]
  loop
    execute format('drop policy if exists %I on public.%I', 'Admins read ' || v_policy_table, v_policy_table);
    execute format(
      'create policy %I on public.%I for select to authenticated using ((select public.is_admin()))',
      'Admins read ' || v_policy_table, v_policy_table
    );
  end loop;
end;
$$;

insert into public.inventory_items (
  product_id, name, tracking_type, base_unit, quantity_on_hand, low_stock_threshold
)
select
  p.id, p.name, 'piece', 'piece', p.stock_quantity, p.low_stock_threshold
from public.products p
where p.inventory_tracked
on conflict (product_id) do nothing;

insert into public.product_inventory_config (
  product_id, inventory_mode, inventory_item_id, sale_mode, standard_quantity
)
select p.id, 'direct', i.id, 'standard', 1
from public.products p
join public.inventory_items i on i.product_id = p.id
where p.inventory_tracked
on conflict (product_id) do nothing;

insert into public.product_inventory_config (product_id, inventory_mode)
select p.id, 'none'
from public.products p
where not p.inventory_tracked
on conflict (product_id) do nothing;

insert into public.inventory_item_purchases (
  id, inventory_item_id, legacy_purchase_id, base_unit, pack_count, purchase_unit, quantity,
  unit_cost, total_cost, remaining_quantity, remaining_cost, purchase_date,
  supplier, notes, counted_at, created_by, created_at
)
select
  p.id, i.id, p.id, i.base_unit, p.pack_count, p.purchase_unit, p.quantity,
  p.unit_cost, p.total_cost, p.remaining_quantity, p.remaining_cost,
  p.purchase_date, p.supplier, p.notes, p.counted_at, p.created_by, p.created_at
from public.inventory_purchases p
join public.inventory_items i on i.product_id = p.product_id
on conflict (id) do nothing;

insert into public.inventory_item_cost_allocations (
  inventory_item_id, base_unit, purchase_id, sale_item_id, quantity, cost_amount, created_at
)
select i.id, i.base_unit, a.purchase_id, a.sale_item_id, a.quantity, a.cost_amount, a.created_at
from public.inventory_sale_cost_allocations a
join public.inventory_sale_items si on si.id = a.sale_item_id
join public.inventory_items i on i.product_id = si.product_id
on conflict do nothing;

insert into public.inventory_item_adjustments (
  id, inventory_item_id, base_unit, quantity, reason, notes, cost_total, created_by, created_at
)
select
  a.id, i.id, i.base_unit, a.quantity, a.reason, a.notes, a.cost_total, a.created_by, a.created_at
from public.inventory_adjustments a
join public.inventory_items i on i.product_id = a.product_id
on conflict (id) do nothing;

insert into public.inventory_item_cost_allocations (
  inventory_item_id, base_unit, purchase_id, adjustment_id, quantity, cost_amount, created_at
)
select
  i.id, i.base_unit, p.id, a.id, ca.quantity, ca.cost_amount, ca.created_at
from public.inventory_adjustment_cost_allocations ca
join public.inventory_adjustments a on a.id = ca.adjustment_id
join public.inventory_items i on i.product_id = a.product_id
join public.inventory_item_purchases p on p.legacy_purchase_id = ca.purchase_id
on conflict do nothing;

insert into public.inventory_item_consumptions (
  sale_item_id, inventory_item_id, base_unit, quantity, cost_total
)
select
  si.id,
  c.inventory_item_id,
  i.base_unit,
  si.quantity * c.standard_quantity,
  coalesce(si.cost_total, 0)
from public.inventory_sale_items si
join public.product_inventory_config c
  on c.product_id = si.product_id and c.inventory_mode = 'direct'
join public.inventory_items i on i.id = c.inventory_item_id
where si.stock_decremented
on conflict (sale_item_id, inventory_item_id) do nothing;

insert into public.inventory_item_movements (
  legacy_movement_id, inventory_item_id, base_unit, movement_type, quantity_delta,
  purchase_id, sale_item_id, adjustment_id, inventory_unit, note, cost_amount, created_by, created_at
)
select
  m.id,
  i.id,
  i.base_unit,
  case m.movement_type when 'purchase' then 'purchase'
    when 'sale' then 'sale' when 'sale_cancelled' then 'sale_cancelled'
    else 'adjustment' end,
  m.quantity_delta, p.id, m.sale_item_id, a.id,
  i.base_unit, m.note,
  m.cost_amount, m.created_by, m.created_at
from public.inventory_movements m
join public.inventory_items i on i.product_id = m.product_id
left join public.inventory_item_purchases p on p.legacy_purchase_id = m.purchase_id
left join public.inventory_item_adjustments a on a.id = m.adjustment_id
where (m.purchase_id is null or p.id is not null)
on conflict do nothing;

create or replace function public.refresh_product_inventory_cache(p_product_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mode text;
  v_item_id uuid;
  v_quantity numeric(18, 6);
  v_available numeric(18, 6);
begin
  select c.inventory_mode, c.inventory_item_id
  into v_mode, v_item_id
  from public.product_inventory_config c
  where c.product_id = p_product_id;
  if not found then return; end if;

  if v_mode = 'direct' then
    select floor(i.quantity_on_hand / c.standard_quantity)
    into v_available
    from public.product_inventory_config c
    join public.inventory_items i on i.id = c.inventory_item_id
    where c.product_id = p_product_id;
  elsif v_mode = 'recipe' then
    select coalesce(min(floor(i.quantity_on_hand / r.quantity_per_sale)), 0)
    into v_available
    from public.product_recipe_lines r
    join public.inventory_items i on i.id = r.inventory_item_id
    where r.product_id = p_product_id;
    if not exists (select 1 from public.product_recipe_lines r where r.product_id = p_product_id) then
      v_available := 0;
    end if;
  else
    v_available := 0;
  end if;

  update public.products
  set inventory_tracked = v_mode <> 'none',
      stock_quantity = least(2147483647, greatest(0, coalesce(v_available, 0)))::integer
  where id = p_product_id;
end;
$$;

create or replace function public.refresh_products_using_inventory_item(p_item_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product_id uuid;
begin
  for v_product_id in
    select c.product_id from public.product_inventory_config c
    where c.inventory_item_id = p_item_id
    union
    select r.product_id from public.product_recipe_lines r
    where r.inventory_item_id = p_item_id
    order by 1
  loop
    perform public.refresh_product_inventory_cache(v_product_id);
  end loop;
end;
$$;

create or replace function public.sync_universal_inventory_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_at := now();
  if new.tracking_type is distinct from old.tracking_type
     or new.base_unit is distinct from old.base_unit then
    raise exception using errcode = '22023',
      message = 'Inventory item units are permanent to preserve purchase and sale history. Create a new item for another unit.';
  end if;
  return new;
end;
$$;

drop trigger if exists inventory_items_sync_cache on public.inventory_items;
create trigger inventory_items_sync_cache
  before update on public.inventory_items
  for each row execute function public.sync_universal_inventory_item();

create or replace function public.refresh_universal_item_product_cache()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.refresh_products_using_inventory_item(new.id);
  return new;
end;
$$;

drop trigger if exists inventory_items_refresh_product_cache on public.inventory_items;
create trigger inventory_items_refresh_product_cache
  after update on public.inventory_items
  for each row execute function public.refresh_universal_item_product_cache();

create or replace function public.sync_product_inventory_config()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists product_inventory_config_sync_cache on public.product_inventory_config;
create trigger product_inventory_config_sync_cache
  before insert or update on public.product_inventory_config
  for each row execute function public.sync_product_inventory_config();

create or replace function public.initialize_product_inventory_config()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.product_inventory_config (product_id, inventory_mode)
  values (new.id, 'none')
  on conflict (product_id) do nothing;
  return new;
end;
$$;

drop trigger if exists products_initialize_inventory_config on public.products;
create trigger products_initialize_inventory_config
  after insert on public.products
  for each row execute function public.initialize_product_inventory_config();

create or replace function public.sync_recipe_inventory_cache()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform public.refresh_product_inventory_cache(old.product_id);
    return old;
  end if;
  perform public.refresh_product_inventory_cache(new.product_id);
  return new;
end;
$$;

drop trigger if exists product_recipe_lines_sync_cache on public.product_recipe_lines;
create trigger product_recipe_lines_sync_cache
  after insert or update or delete on public.product_recipe_lines
  for each row execute function public.sync_recipe_inventory_cache();

create or replace function public.create_inventory_item(
  p_name text,
  p_tracking_type text,
  p_low_stock_threshold numeric default 0
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item_id uuid;
  v_base_unit text;
begin
  if not (select public.is_admin()) then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;
  if length(trim(coalesce(p_name, ''))) not between 1 and 120
     or p_tracking_type is null
     or p_tracking_type not in ('piece', 'weight', 'volume', 'serving')
     or p_low_stock_threshold is null or p_low_stock_threshold < 0 then
    raise exception using errcode = '22023', message = 'Enter a valid inventory item name, type, and threshold.';
  end if;
  v_base_unit := case p_tracking_type
    when 'piece' then 'piece' when 'weight' then 'g'
    when 'volume' then 'ml' else 'serving' end;
  insert into public.inventory_items (name, tracking_type, base_unit, low_stock_threshold)
  values (trim(p_name), p_tracking_type, v_base_unit, p_low_stock_threshold)
  returning id into v_item_id;
  return v_item_id;
end;
$$;

create or replace function public.update_inventory_item_details(
  p_inventory_item_id uuid,
  p_name text,
  p_low_stock_threshold numeric,
  p_is_active boolean default true
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.is_admin()) then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;
  if p_inventory_item_id is null or length(trim(coalesce(p_name, ''))) not between 1 and 120
     or p_low_stock_threshold is null or p_low_stock_threshold < 0 then
    raise exception using errcode = '22023', message = 'Enter a valid inventory item name and threshold.';
  end if;
  update public.inventory_items
  set name = trim(p_name), low_stock_threshold = p_low_stock_threshold, is_active = p_is_active
  where id = p_inventory_item_id;
  if not found then
    raise exception using errcode = '22023', message = 'The inventory item does not exist.';
  end if;
end;
$$;

create or replace function public.configure_product_inventory(
  p_product_id uuid,
  p_tracking_type text,
  p_base_unit text default null,
  p_sale_mode text default 'standard',
  p_standard_quantity numeric default 1,
  p_price_per_base_unit numeric default null,
  p_low_stock_threshold numeric default 0,
  p_recipe jsonb default '[]'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item_id uuid;
  v_old_type text;
  v_unit text;
  v_mode text;
  v_recipe record;
  v_stock numeric(18, 6);
begin
  if not (select public.is_admin()) then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;
  if not exists (select 1 from public.products where id = p_product_id) then
    raise exception using errcode = '22023', message = 'The selected product does not exist.';
  end if;
  if p_tracking_type is null
     or p_tracking_type not in ('none', 'piece', 'weight', 'volume', 'serving', 'recipe')
     or p_sale_mode is null
     or p_sale_mode not in ('standard', 'measured')
     or p_standard_quantity is null or p_standard_quantity <= 0
     or p_low_stock_threshold is null or p_low_stock_threshold < 0
     or (p_price_per_base_unit is not null and p_price_per_base_unit < 0)
     or jsonb_typeof(p_recipe) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'The product inventory configuration is invalid.';
  end if;

  if p_tracking_type in ('none', 'recipe') then
    select i.id, i.quantity_on_hand
    into v_item_id, v_stock
    from public.inventory_items i
    where i.product_id = p_product_id
    for update;
    if found then
      if v_stock > 0 then
        raise exception using errcode = '22023',
          message = 'Use or adjust the remaining direct stock to zero before switching to recipe tracking or disabling inventory.';
      end if;
      update public.inventory_items set product_id = null where id = v_item_id;
    end if;
  end if;

  if p_tracking_type = 'none' then
    insert into public.product_inventory_config (product_id, inventory_mode)
    values (p_product_id, 'none')
    on conflict (product_id) do update
      set inventory_mode = 'none', inventory_item_id = null, sale_mode = 'standard',
          standard_quantity = 1, price_per_base_unit = null;
    delete from public.product_recipe_lines where product_id = p_product_id;
    perform public.refresh_product_inventory_cache(p_product_id);
    return;
  end if;

  if p_tracking_type = 'recipe' then
    if jsonb_array_length(p_recipe) = 0 then
      raise exception using errcode = '22023', message = 'Add at least one ingredient to this recipe.';
    end if;
    insert into public.product_inventory_config (product_id, inventory_mode, inventory_item_id, sale_mode, standard_quantity)
    values (p_product_id, 'recipe', null, 'standard', 1)
    on conflict (product_id) do update
      set inventory_mode = 'recipe', inventory_item_id = null, sale_mode = 'standard',
          standard_quantity = 1, price_per_base_unit = null;
    delete from public.product_recipe_lines where product_id = p_product_id;
    for v_recipe in
      select (value ->> 'inventory_item_id')::uuid as item_id,
             (value ->> 'quantity_per_sale')::numeric as quantity
      from jsonb_array_elements(p_recipe)
    loop
      if v_recipe.quantity is null or v_recipe.quantity <= 0 or not exists (
        select 1 from public.inventory_items i
        where i.id = v_recipe.item_id and i.is_active
          and (i.tracking_type not in ('piece', 'serving') or v_recipe.quantity = trunc(v_recipe.quantity))
      ) then
        raise exception using errcode = '22023', message = 'A recipe ingredient or quantity is invalid.';
      end if;
      insert into public.product_recipe_lines (product_id, inventory_item_id, quantity_per_sale)
      values (p_product_id, v_recipe.item_id, v_recipe.quantity);
    end loop;
    perform public.refresh_product_inventory_cache(p_product_id);
    return;
  end if;

  v_unit := case p_tracking_type
    when 'piece' then 'piece'
    when 'weight' then 'g'
    when 'volume' then 'ml'
    else 'serving'
  end;
  if p_base_unit is not null and p_base_unit <> v_unit then
    raise exception using errcode = '22023', message = 'Use the canonical base unit for this inventory type.';
  end if;
  if p_sale_mode = 'measured' and p_tracking_type not in ('weight', 'volume') then
    raise exception using errcode = '22023', message = 'Measured sales are only available for weight and volume inventory.';
  end if;
  if p_tracking_type in ('weight', 'volume') and p_price_per_base_unit is null then
    raise exception using errcode = '22023', message = 'Set a price per gram or milliliter to enable measured sales.';
  end if;
  if p_tracking_type = 'piece' and p_standard_quantity <> trunc(p_standard_quantity) then
    raise exception using errcode = '22023', message = 'Piece stock consumption per sale must be a whole number.';
  end if;

  select i.id, i.tracking_type into v_item_id, v_old_type
  from public.inventory_items i where i.product_id = p_product_id for update;
  if v_item_id is not null and v_old_type is distinct from p_tracking_type then
    if exists (
      select 1 from public.inventory_items i
      where i.id = v_item_id and i.quantity_on_hand > 0
    ) then
      raise exception using errcode = '22023',
        message = 'Use or adjust the remaining stock to zero before changing this product inventory type.';
    end if;
    update public.inventory_items set product_id = null where id = v_item_id;
    v_item_id := null;
  end if;
  if v_item_id is null then
    insert into public.inventory_items (
      product_id, name, tracking_type, base_unit, quantity_on_hand, low_stock_threshold
    )
    select p.id, p.name, p_tracking_type, v_unit, 0, p_low_stock_threshold
    from public.products p where p.id = p_product_id
    returning id into v_item_id;
  else
    update public.inventory_items
    set name = (select name from public.products where id = p_product_id),
        tracking_type = p_tracking_type,
        base_unit = v_unit,
        low_stock_threshold = p_low_stock_threshold
    where id = v_item_id;
  end if;
  insert into public.product_inventory_config (
    product_id, inventory_mode, inventory_item_id, sale_mode, standard_quantity, price_per_base_unit
  )
  values (
    p_product_id, 'direct', v_item_id, p_sale_mode, p_standard_quantity, p_price_per_base_unit
  )
  on conflict (product_id) do update
    set inventory_mode = 'direct', inventory_item_id = excluded.inventory_item_id,
        sale_mode = excluded.sale_mode, standard_quantity = excluded.standard_quantity,
        price_per_base_unit = excluded.price_per_base_unit;
  delete from public.product_recipe_lines where product_id = p_product_id;
  perform public.refresh_product_inventory_cache(p_product_id);
end;
$$;

create or replace function public.consume_universal_inventory(
  p_inventory_item_id uuid,
  p_quantity numeric,
  p_sale_item_id uuid default null,
  p_adjustment_id uuid default null
)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lot record;
  v_base_unit text;
  v_remaining numeric(18, 6) := p_quantity;
  v_take numeric(18, 6);
  v_cost numeric(14, 2);
  v_total numeric(14, 2) := 0;
begin
  if p_quantity is null or p_quantity <= 0 or num_nonnulls(p_sale_item_id, p_adjustment_id) <> 1 then
    raise exception using errcode = '22023', message = 'A valid inventory consumption is required.';
  end if;
  select base_unit into v_base_unit
  from public.inventory_items where id = p_inventory_item_id;
  if not found then
    raise exception using errcode = '22023', message = 'The inventory item does not exist.';
  end if;
  for v_lot in
    select id, remaining_quantity, remaining_cost
    from public.inventory_item_purchases
    where inventory_item_id = p_inventory_item_id
      and remaining_quantity > 0
    order by purchase_date, created_at, id
    for update
  loop
    exit when v_remaining <= 0;
    v_take := least(v_remaining, v_lot.remaining_quantity);
    v_cost := case when v_take = v_lot.remaining_quantity
      then v_lot.remaining_cost
      else round(v_lot.remaining_cost * v_take / v_lot.remaining_quantity, 2)
    end;
    update public.inventory_item_purchases
    set remaining_quantity = remaining_quantity - v_take,
        remaining_cost = remaining_cost - v_cost
    where id = v_lot.id;
    insert into public.inventory_item_cost_allocations (
      inventory_item_id, base_unit, purchase_id, sale_item_id, adjustment_id, quantity, cost_amount
    ) values (
      p_inventory_item_id, v_base_unit, v_lot.id, p_sale_item_id, p_adjustment_id, v_take, v_cost
    );
    v_remaining := v_remaining - v_take;
    v_total := v_total + v_cost;
  end loop;
  if v_remaining > 0 then
    raise exception using errcode = '22023', message = 'There is not enough counted stock to complete this transaction.';
  end if;
  return v_total;
end;
$$;

create or replace function public.record_universal_inventory_purchase(
  p_inventory_item_id uuid,
  p_total_cost numeric,
  p_actual_quantity numeric default null,
  p_pack_count integer default null,
  p_purchase_date date default current_date,
  p_purchase_unit text default 'pack',
  p_supplier text default '',
  p_notes text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item public.inventory_items%rowtype;
  v_purchase_id uuid;
  v_unit_cost numeric(14, 6);
begin
  if not (select public.is_admin()) then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;
  if p_inventory_item_id is null or p_total_cost is null or p_total_cost < 0
     or p_total_cost > 999999999999.99
     or (p_actual_quantity is not null and (p_actual_quantity <= 0 or p_actual_quantity > 1000000000))
     or (p_pack_count is not null and p_pack_count not between 1 and 100000)
     or p_purchase_date is null or length(coalesce(p_purchase_unit, '')) not between 1 and 24
     or length(coalesce(p_supplier, '')) > 120 or length(coalesce(p_notes, '')) > 500 then
    raise exception using errcode = '22023', message = 'The inventory purchase details are invalid.';
  end if;
  select * into v_item from public.inventory_items where id = p_inventory_item_id and is_active for update;
  if not found then
    raise exception using errcode = '22023', message = 'Choose an active inventory item.';
  end if;
  if v_item.tracking_type in ('piece', 'serving')
     and p_actual_quantity is not null
     and p_actual_quantity <> trunc(p_actual_quantity) then
    raise exception using errcode = '22023', message = 'Piece and serving counts must be whole numbers.';
  end if;
  v_unit_cost := case when p_actual_quantity > 0 then round(p_total_cost / p_actual_quantity, 6) else null end;
  insert into public.inventory_item_purchases (
    inventory_item_id, base_unit, pack_count, purchase_unit, quantity, unit_cost, total_cost,
    remaining_quantity, remaining_cost, purchase_date, supplier, notes, counted_at, created_by
  ) values (
    p_inventory_item_id, v_item.base_unit, p_pack_count, trim(p_purchase_unit), p_actual_quantity, v_unit_cost,
    p_total_cost, coalesce(p_actual_quantity, 0), case when p_actual_quantity is null then 0 else p_total_cost end,
    p_purchase_date, trim(coalesce(p_supplier, '')), trim(coalesce(p_notes, '')),
    case when p_actual_quantity is null then null else now() end, (select auth.uid())
  ) returning id into v_purchase_id;
  if p_actual_quantity is not null then
    update public.inventory_items
    set quantity_on_hand = quantity_on_hand + p_actual_quantity
    where id = p_inventory_item_id;
    insert into public.inventory_item_movements (
      inventory_item_id, movement_type, quantity_delta, purchase_id, inventory_unit,
      note, cost_amount, created_by
    ) values (
      p_inventory_item_id, 'purchase', p_actual_quantity, v_purchase_id, v_item.base_unit,
      'Stock purchase', p_total_cost, (select auth.uid())
    );
  end if;
  return v_purchase_id;
end;
$$;

create or replace function public.count_universal_inventory_purchase(
  p_purchase_id uuid,
  p_actual_quantity numeric
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_purchase public.inventory_item_purchases%rowtype;
  v_item public.inventory_items%rowtype;
begin
  if not (select public.is_admin()) then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;
  if p_purchase_id is null or p_actual_quantity is null
     or p_actual_quantity <= 0 or p_actual_quantity > 1000000000 then
    raise exception using errcode = '22023', message = 'Enter a valid counted quantity.';
  end if;
  select * into v_purchase from public.inventory_item_purchases where id = p_purchase_id for update;
  if not found or v_purchase.quantity is not null then
    raise exception using errcode = '22023', message = 'This purchase is already counted or does not exist.';
  end if;
  select * into v_item from public.inventory_items where id = v_purchase.inventory_item_id for update;
  if v_item.tracking_type in ('piece', 'serving') and p_actual_quantity <> trunc(p_actual_quantity) then
    raise exception using errcode = '22023', message = 'Piece and serving counts must be whole numbers.';
  end if;
  update public.inventory_item_purchases
  set quantity = p_actual_quantity,
      unit_cost = round(total_cost / p_actual_quantity, 6),
      remaining_quantity = p_actual_quantity,
      remaining_cost = total_cost,
      counted_at = now()
  where id = p_purchase_id;
  update public.inventory_items
  set quantity_on_hand = quantity_on_hand + p_actual_quantity
  where id = v_item.id;
  insert into public.inventory_item_movements (
    inventory_item_id, movement_type, quantity_delta, purchase_id, inventory_unit,
    note, cost_amount, created_by
  ) values (
    v_item.id, 'purchase', p_actual_quantity, p_purchase_id, v_item.base_unit,
    'Counted uncounted purchase', v_purchase.total_cost, (select auth.uid())
  );
end;
$$;

create or replace function public.record_universal_inventory_adjustment(
  p_inventory_item_id uuid,
  p_quantity numeric,
  p_reason text,
  p_notes text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item public.inventory_items%rowtype;
  v_adjustment_id uuid;
  v_cost numeric(14, 2);
begin
  if not (select public.is_admin()) then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;
  if p_inventory_item_id is null or p_quantity is null or p_quantity <= 0
     or p_reason is null or p_reason not in ('damaged', 'spoiled', 'missing', 'other')
     or length(coalesce(p_notes, '')) > 500 then
    raise exception using errcode = '22023', message = 'The stock adjustment details are invalid.';
  end if;
  select * into v_item from public.inventory_items where id = p_inventory_item_id for update;
  if not found or v_item.quantity_on_hand < p_quantity then
    raise exception using errcode = '22023', message = 'The adjustment is larger than the available stock.';
  end if;
  if v_item.tracking_type in ('piece', 'serving') and p_quantity <> trunc(p_quantity) then
    raise exception using errcode = '22023', message = 'Piece and serving adjustments must be whole numbers.';
  end if;
  insert into public.inventory_item_adjustments (
    inventory_item_id, base_unit, quantity, reason, notes, created_by
  ) values (
    p_inventory_item_id, v_item.base_unit, p_quantity, p_reason, trim(coalesce(p_notes, '')), (select auth.uid())
  ) returning id into v_adjustment_id;
  v_cost := public.consume_universal_inventory(p_inventory_item_id, p_quantity, null, v_adjustment_id);
  update public.inventory_items set quantity_on_hand = quantity_on_hand - p_quantity
  where id = p_inventory_item_id;
  update public.inventory_item_adjustments set cost_total = v_cost where id = v_adjustment_id;
  insert into public.inventory_item_movements (
    inventory_item_id, movement_type, quantity_delta, adjustment_id,
    inventory_unit, note, cost_amount, created_by
  ) values (
    p_inventory_item_id, 'adjustment', -p_quantity, v_adjustment_id, v_item.base_unit,
    p_reason || case when trim(coalesce(p_notes, '')) = '' then '' else ': ' || trim(p_notes) end,
    v_cost, (select auth.uid())
  );
  return v_adjustment_id;
end;
$$;

create or replace function public.record_in_person_sale(
  p_items jsonb,
  p_customer_name text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_requested record;
  v_product public.products%rowtype;
  v_config public.product_inventory_config%rowtype;
  v_item public.inventory_items%rowtype;
  v_sale_id uuid;
  v_sale_item_id uuid;
  v_quantity numeric(18, 6);
  v_unit_price numeric(12, 4);
  v_line_total numeric(12, 2);
  v_sale_mode text;
  v_cost numeric(14, 2);
  v_item_cost numeric(14, 2);
  v_recipe record;
  v_item_id uuid;
  v_consumption numeric(18, 6);
  v_consumed boolean;
begin
  if not (select public.is_admin()) then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Add valid products to the sale.';
  end if;
  if jsonb_array_length(p_items) not between 1 and 50 or length(coalesce(p_customer_name, '')) > 120 then
    raise exception using errcode = '22023', message = 'Add valid products to the sale.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) as x(value)
    where jsonb_typeof(x.value) is distinct from 'object'
       or coalesce(x.value ->> 'product_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or jsonb_typeof(x.value -> 'quantity') is distinct from 'number'
       or (x.value ? 'unit_price' and jsonb_typeof(x.value -> 'unit_price') is distinct from 'number')
  ) then
    raise exception using errcode = '22023', message = 'A product or quantity in the sale is invalid.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) as x(value)
    where (x.value ->> 'quantity')::numeric <= 0
       or (x.value ->> 'quantity')::numeric > 1000000
  ) or exists (
    select x.value ->> 'product_id' from jsonb_array_elements(p_items) as x(value)
    group by x.value ->> 'product_id' having count(*) > 1
  ) then
    raise exception using errcode = '22023', message = 'Use positive quantities and combine duplicate products.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) as x(value)
    where x.value ? 'unit_price'
      and (x.value ->> 'unit_price')::numeric < 0
  ) then
    raise exception using errcode = '22023', message = 'Sale prices cannot be negative.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) as x(value)
    where x.value ? 'unit_price'
  ) and not (select public.is_owner()) then
    raise exception using errcode = '42501', message = 'Only the owner can override a sale price.';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_items) as x(value)
    join public.product_inventory_config c on c.product_id = (x.value ->> 'product_id')::uuid
    where coalesce(x.value ->> 'sale_mode', c.sale_mode) = 'standard'
      and (x.value ->> 'quantity')::numeric <> trunc((x.value ->> 'quantity')::numeric)
  ) then
    raise exception using errcode = '22023', message = 'Standard sale quantities must be whole numbers.';
  end if;

  for v_item_id in
    select distinct resource_id from (
      select c.inventory_item_id as resource_id
      from jsonb_array_elements(p_items) as x(value)
      join public.product_inventory_config c on c.product_id = (x.value ->> 'product_id')::uuid
      where c.inventory_mode = 'direct'
      union
      select r.inventory_item_id
      from jsonb_array_elements(p_items) as x(value)
      join public.product_recipe_lines r on r.product_id = (x.value ->> 'product_id')::uuid
    ) resources
    order by resource_id
  loop
    perform 1 from public.inventory_items where id = v_item_id for update;
  end loop;

  insert into public.inventory_sales (source, customer_name, status, created_at, completed_at)
  values ('in_person', trim(coalesce(p_customer_name, '')), 'completed', now(), now())
  returning id into v_sale_id;

  for v_requested in
    select x.value ->> 'product_id' as product_id,
           (x.value ->> 'quantity')::numeric as quantity,
           case when x.value ? 'unit_price' then (x.value ->> 'unit_price')::numeric else null end as unit_price,
           x.value ->> 'sale_mode' as sale_mode,
           x.ordinality
    from jsonb_array_elements(p_items) with ordinality as x(value, ordinality)
    order by x.ordinality
  loop
    select * into v_product from public.products
    where id = v_requested.product_id::uuid and is_active;
    if not found then
      raise exception using errcode = '22023', message = 'A product in this sale is unavailable.';
    end if;
    select * into v_config from public.product_inventory_config
    where product_id = v_product.id;
    if not found then
      raise exception using errcode = '22023', message = 'Configure inventory for this product before recording a sale.';
    end if;

    v_quantity := v_requested.quantity;
    v_sale_mode := coalesce(v_requested.sale_mode, v_config.sale_mode);
    if v_sale_mode not in ('standard', 'measured')
       or (v_sale_mode = 'measured' and (
         v_config.inventory_mode <> 'direct'
         or (select tracking_type from public.inventory_items where id = v_config.inventory_item_id) not in ('weight', 'volume')
       )) then
      raise exception using errcode = '22023', message = 'This product cannot be sold in the selected quantity mode.';
    end if;
    v_unit_price := coalesce(v_requested.unit_price, case
      when v_sale_mode = 'measured' then v_config.price_per_base_unit
      else v_product.price
    end);
    if v_unit_price is null then
      raise exception using errcode = '22023', message = 'Set a measured price for this product before selling it.';
    end if;
    v_line_total := round(v_unit_price * v_quantity, 2);
    insert into public.inventory_sale_items (
      sale_id, product_id, product_name, inventory_unit, quantity,
      unit_price, line_total, stock_decremented
    ) values (
      v_sale_id, v_product.id, v_product.name,
      case when v_sale_mode = 'measured' then
        (select base_unit from public.inventory_items where id = v_config.inventory_item_id)
      else v_product.inventory_unit end,
      v_quantity, v_unit_price, v_line_total, false
    ) returning id into v_sale_item_id;

    v_cost := 0;
    v_consumed := false;
    if v_config.inventory_mode = 'direct' then
      select * into v_item from public.inventory_items
      where id = v_config.inventory_item_id;
      v_consumption := case when v_sale_mode = 'measured'
        then v_quantity else v_quantity * v_config.standard_quantity end;
      if v_item.quantity_on_hand < v_consumption then
        raise exception using errcode = '22023', message = 'There is not enough stock for one or more products.';
      end if;
      v_item_cost := public.consume_universal_inventory(v_item.id, v_consumption, v_sale_item_id, null);
      update public.inventory_items set quantity_on_hand = quantity_on_hand - v_consumption
      where id = v_item.id;
      insert into public.inventory_item_consumptions (sale_item_id, inventory_item_id, base_unit, quantity, cost_total)
      values (v_sale_item_id, v_item.id, v_item.base_unit, v_consumption, v_item_cost);
      insert into public.inventory_item_movements (
        inventory_item_id, movement_type, quantity_delta, sale_item_id,
        inventory_unit, note, cost_amount, created_by
      ) values (
        v_item.id, 'sale', -v_consumption, v_sale_item_id, v_item.base_unit,
        'Walk-in sale', v_item_cost, (select auth.uid())
      );
      v_cost := v_item_cost;
      v_consumed := true;
    elsif v_config.inventory_mode = 'recipe' then
      for v_recipe in
        select r.inventory_item_id, r.quantity_per_sale, i.quantity_on_hand, i.base_unit
        from public.product_recipe_lines r
        join public.inventory_items i on i.id = r.inventory_item_id
        where r.product_id = v_product.id
        order by r.inventory_item_id
      loop
        v_consumption := v_quantity * v_recipe.quantity_per_sale;
        if v_recipe.quantity_on_hand < v_consumption then
          raise exception using errcode = '22023', message = 'There is not enough ingredient stock for this sale.';
        end if;
        v_item_cost := public.consume_universal_inventory(
          v_recipe.inventory_item_id, v_consumption, v_sale_item_id, null
        );
        update public.inventory_items set quantity_on_hand = quantity_on_hand - v_consumption
        where id = v_recipe.inventory_item_id;
        insert into public.inventory_item_consumptions (sale_item_id, inventory_item_id, base_unit, quantity, cost_total)
        values (v_sale_item_id, v_recipe.inventory_item_id, v_recipe.base_unit, v_consumption, v_item_cost);
        insert into public.inventory_item_movements (
          inventory_item_id, movement_type, quantity_delta, sale_item_id,
          inventory_unit, note, cost_amount, created_by
        ) values (
          v_recipe.inventory_item_id, 'sale', -v_consumption, v_sale_item_id,
          v_recipe.base_unit, 'Recipe used for walk-in sale', v_item_cost, (select auth.uid())
        );
        v_cost := v_cost + v_item_cost;
        v_consumed := true;
      end loop;
    end if;
    update public.inventory_sale_items
    set stock_decremented = v_consumed,
        cost_total = case when v_consumed then v_cost else null end,
        unit_cost = case when v_consumed then round(v_cost / v_quantity, 6) else null end
    where id = v_sale_item_id;
  end loop;
  return v_sale_id;
end;
$$;

create or replace function public.restore_inventory_sale_item(p_sale_item_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_consumption record;
  v_cost record;
  v_item public.inventory_items%rowtype;
begin
  if not exists (
    select 1 from public.inventory_sale_items
    where id = p_sale_item_id and stock_decremented
  ) then
    return;
  end if;
  for v_consumption in
    select * from public.inventory_item_consumptions
    where sale_item_id = p_sale_item_id order by inventory_item_id
  loop
    select * into v_item from public.inventory_items
    where id = v_consumption.inventory_item_id for update;
    update public.inventory_items
    set quantity_on_hand = quantity_on_hand + v_consumption.quantity
    where id = v_item.id;
    for v_cost in
      select purchase_id, sum(quantity) as quantity, sum(cost_amount) as cost_amount
      from public.inventory_item_cost_allocations
      where sale_item_id = p_sale_item_id
        and inventory_item_id = v_item.id
      group by purchase_id
    loop
      update public.inventory_item_purchases
      set remaining_quantity = remaining_quantity + v_cost.quantity,
          remaining_cost = remaining_cost + v_cost.cost_amount
      where id = v_cost.purchase_id;
    end loop;
    insert into public.inventory_item_movements (
      inventory_item_id, movement_type, quantity_delta, sale_item_id,
      inventory_unit, note, cost_amount
    ) values (
      v_item.id, 'sale_cancelled', v_consumption.quantity, p_sale_item_id,
      v_item.base_unit, 'Cancelled sale; stock restored', v_consumption.cost_total
    );
  end loop;
  update public.inventory_sale_items set stock_decremented = false
  where id = p_sale_item_id;
end;
$$;

create or replace function public.record_inventory_order_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_config public.product_inventory_config%rowtype;
  v_sale_id uuid;
  v_sale_item_id uuid;
  v_item record;
  v_consumption numeric(18, 6);
  v_item_cost numeric(14, 2);
  v_cost numeric(14, 2) := 0;
  v_consumed boolean := false;
begin
  if pg_catalog.current_setting('app.inventory_order_items_deferred', true) = 'on'
     or new.product_id is null
     or exists (select 1 from public.inventory_sale_items where order_item_id = new.id) then
    return new;
  end if;
  select * into v_product from public.products where id = new.product_id for update;
  if not found then return new; end if;
  select * into v_config from public.product_inventory_config where product_id = new.product_id;
  if not found then
    raise exception using errcode = '55000', message = 'Product inventory configuration is missing.';
  end if;
  select id into v_sale_id from public.inventory_sales where order_id = new.order_id;
  if v_sale_id is null then
    raise exception using errcode = '55000', message = 'Inventory order record is missing.';
  end if;
  insert into public.inventory_sale_items (
    sale_id, order_item_id, product_id, product_name, inventory_unit, quantity,
    unit_price, line_total, stock_decremented
  ) values (
    v_sale_id, new.id, new.product_id, new.product_name, v_product.inventory_unit,
    new.quantity, new.unit_price, new.line_total, false
  ) returning id into v_sale_item_id;

  if v_config.inventory_mode = 'direct' then
    select i.id, i.base_unit, i.quantity_on_hand
    into v_item
    from public.inventory_items i
    where i.id = v_config.inventory_item_id
    for update;
    v_consumption := new.quantity * v_config.standard_quantity;
    if v_item.quantity_on_hand < v_consumption then
      raise exception using errcode = '22023', message = 'There is not enough stock to complete this order.';
    end if;
    v_item_cost := public.consume_universal_inventory(v_item.id, v_consumption, v_sale_item_id, null);
    update public.inventory_items set quantity_on_hand = quantity_on_hand - v_consumption where id = v_item.id;
    insert into public.inventory_item_consumptions (sale_item_id, inventory_item_id, base_unit, quantity, cost_total)
    values (v_sale_item_id, v_item.id, v_item.base_unit, v_consumption, v_item_cost);
    insert into public.inventory_item_movements (
      inventory_item_id, movement_type, quantity_delta, sale_item_id,
      inventory_unit, note, cost_amount
    ) values (
      v_item.id, 'sale', -v_consumption, v_sale_item_id, v_item.base_unit,
      'Online order stock reservation', v_item_cost
    );
    v_cost := v_item_cost;
    v_consumed := true;
  elsif v_config.inventory_mode = 'recipe' then
    for v_item in
      select i.id, i.base_unit, i.quantity_on_hand,
             r.quantity_per_sale
      from public.product_recipe_lines r
      join public.inventory_items i on i.id = r.inventory_item_id
      where r.product_id = new.product_id
      order by i.id
      for update of i
    loop
      v_consumption := new.quantity * v_item.quantity_per_sale;
      if v_item.quantity_on_hand < v_consumption then
        raise exception using errcode = '22023', message = 'There is not enough ingredient stock to complete this order.';
      end if;
      v_item_cost := public.consume_universal_inventory(v_item.id, v_consumption, v_sale_item_id, null);
      update public.inventory_items set quantity_on_hand = quantity_on_hand - v_consumption where id = v_item.id;
      insert into public.inventory_item_consumptions (sale_item_id, inventory_item_id, base_unit, quantity, cost_total)
      values (v_sale_item_id, v_item.id, v_item.base_unit, v_consumption, v_item_cost);
      insert into public.inventory_item_movements (
        inventory_item_id, movement_type, quantity_delta, sale_item_id,
        inventory_unit, note, cost_amount
      ) values (
        v_item.id, 'sale', -v_consumption, v_sale_item_id, v_item.base_unit,
        'Recipe used for online order reservation', v_item_cost
      );
      v_cost := v_cost + v_item_cost;
      v_consumed := true;
    end loop;
  end if;
  update public.inventory_sale_items
  set stock_decremented = v_consumed,
      cost_total = case when v_consumed then v_cost else null end,
      unit_cost = case when v_consumed then round(v_cost / new.quantity, 6) else null end
  where id = v_sale_item_id;
  return new;
end;
$$;

create or replace function public.admin_inventory_summary(
  p_start_date date,
  p_end_date date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_start_at timestamptz;
  v_end_at timestamptz;
begin
  if not (select public.is_admin()) then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;
  if p_start_date is null or p_end_date is null or p_start_date > p_end_date then
    raise exception using errcode = '22023', message = 'Choose a valid inventory report date range.';
  end if;
  v_start_at := p_start_date::timestamp at time zone 'Asia/Manila';
  v_end_at := (p_end_date + 1)::timestamp at time zone 'Asia/Manila';
  return jsonb_build_object(
    'tracked_products', (select count(*) from public.product_inventory_config where inventory_mode <> 'none'),
    'inventory_items_count', (select count(*) from public.inventory_items where is_active),
    'inventory_value', (select coalesce(sum(remaining_cost), 0) from public.inventory_item_purchases),
    'completed_sales', (
      select coalesce(sum(i.line_total), 0) from public.inventory_sales s
      join public.inventory_sale_items i on i.sale_id = s.id
      where s.status = 'completed' and coalesce(s.completed_at, s.created_at) >= v_start_at
        and coalesce(s.completed_at, s.created_at) < v_end_at
    ),
    'tracked_cost_of_goods', (
      select coalesce(sum(i.cost_total), 0) from public.inventory_sales s
      join public.inventory_sale_items i on i.sale_id = s.id
      where s.status = 'completed' and i.cost_total is not null
        and coalesce(s.completed_at, s.created_at) >= v_start_at
        and coalesce(s.completed_at, s.created_at) < v_end_at
    ),
    'gross_profit', (
      select coalesce(sum(i.line_total - i.cost_total), 0) from public.inventory_sales s
      join public.inventory_sale_items i on i.sale_id = s.id
      where s.status = 'completed' and i.cost_total is not null
        and coalesce(s.completed_at, s.created_at) >= v_start_at
        and coalesce(s.completed_at, s.created_at) < v_end_at
    ),
    'purchase_spend', (
      select coalesce(sum(total_cost), 0) from public.inventory_item_purchases
      where purchase_date between p_start_date and p_end_date
    ),
    'products_sold', (
      select count(*) from public.inventory_sales s
      join public.inventory_sale_items i on i.sale_id = s.id
      where s.status = 'completed' and coalesce(s.completed_at, s.created_at) >= v_start_at
        and coalesce(s.completed_at, s.created_at) < v_end_at
    ),
    'uncounted_purchases', (select count(*) from public.inventory_item_purchases where quantity is null),
    'low_stock_products', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id, 'name', i.name, 'stock_quantity', i.quantity_on_hand,
        'inventory_unit', i.base_unit, 'low_stock_threshold', i.low_stock_threshold
      ) order by i.quantity_on_hand, i.name), '[]'::jsonb)
      from public.inventory_items i
      where i.is_active and i.quantity_on_hand <= i.low_stock_threshold
    ),
    'pending_online_orders', (
      select count(*) from public.inventory_sales where source = 'online' and status = 'pending'
    )
  );
end;
$$;

revoke all on function public.refresh_product_inventory_cache(uuid) from public, anon, authenticated;
revoke all on function public.refresh_products_using_inventory_item(uuid) from public, anon, authenticated;
revoke all on function public.sync_universal_inventory_item() from public, anon, authenticated;
revoke all on function public.refresh_universal_item_product_cache() from public, anon, authenticated;
revoke all on function public.sync_product_inventory_config() from public, anon, authenticated;
revoke all on function public.initialize_product_inventory_config() from public, anon, authenticated;
revoke all on function public.sync_recipe_inventory_cache() from public, anon, authenticated;
revoke all on function public.create_inventory_item(text, text, numeric) from public, anon, authenticated;
revoke all on function public.update_inventory_item_details(uuid, text, numeric, boolean) from public, anon, authenticated;
revoke all on function public.configure_product_inventory(uuid, text, text, text, numeric, numeric, numeric, jsonb) from public, anon, authenticated;
revoke all on function public.consume_universal_inventory(uuid, numeric, uuid, uuid) from public, anon, authenticated;
revoke all on function public.record_universal_inventory_purchase(uuid, numeric, numeric, integer, date, text, text, text) from public, anon, authenticated;
revoke all on function public.count_universal_inventory_purchase(uuid, numeric) from public, anon, authenticated;
revoke all on function public.record_universal_inventory_adjustment(uuid, numeric, text, text) from public, anon, authenticated;
revoke all on function public.record_in_person_sale(jsonb, text) from public, anon, authenticated;
revoke all on function public.restore_inventory_sale_item(uuid) from public, anon, authenticated;
revoke all on function public.record_inventory_order_item() from public, anon, authenticated;
revoke all on function public.admin_inventory_summary(date, date) from public, anon, authenticated;
grant execute on function public.configure_product_inventory(uuid, text, text, text, numeric, numeric, numeric, jsonb) to authenticated;
grant execute on function public.create_inventory_item(text, text, numeric) to authenticated;
grant execute on function public.update_inventory_item_details(uuid, text, numeric, boolean) to authenticated;
grant execute on function public.record_universal_inventory_purchase(uuid, numeric, numeric, integer, date, text, text, text) to authenticated;
grant execute on function public.count_universal_inventory_purchase(uuid, numeric) to authenticated;
grant execute on function public.record_universal_inventory_adjustment(uuid, numeric, text, text) to authenticated;
grant execute on function public.record_in_person_sale(jsonb, text) to authenticated;
grant execute on function public.admin_inventory_summary(date, date) to authenticated;

do $$
declare
  v_table text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array array[
      'inventory_items', 'inventory_item_purchases', 'inventory_item_adjustments',
      'inventory_item_consumptions', 'inventory_item_movements', 'product_inventory_config'
    ]
    loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end;
$$;
