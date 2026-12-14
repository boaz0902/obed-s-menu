alter table public.products
  add column if not exists stock_quantity integer not null default 0
    check (stock_quantity >= 0),
  add column if not exists inventory_tracked boolean not null default false,
  add column if not exists inventory_unit text not null default 'piece'
    check (length(trim(inventory_unit)) between 1 and 24),
  add column if not exists purchase_unit text not null default 'pack'
    check (length(trim(purchase_unit)) between 1 and 24),
  add column if not exists low_stock_threshold integer not null default 0
    check (low_stock_threshold >= 0);

revoke insert, update on public.products from authenticated;
revoke select on public.products from anon, authenticated;
grant select (
  id, category_id, slug, name, description, price, image_url, badge,
  sort_order, is_active, is_available, stock_quantity, inventory_tracked,
  inventory_unit, created_at, updated_at
) on public.products to anon;
grant select (
  id, category_id, slug, name, description, price, image_url, badge,
  sort_order, is_active, is_available, stock_quantity, inventory_tracked,
  inventory_unit, purchase_unit, low_stock_threshold, created_at, updated_at
) on public.products to authenticated;
grant insert (
  category_id, slug, name, description, price, image_url, badge,
  sort_order, is_active, is_available, inventory_unit, purchase_unit,
  low_stock_threshold
) on public.products to authenticated;
grant update (
  category_id, slug, name, description, price, image_url, badge,
  sort_order, is_active, is_available, inventory_unit, purchase_unit,
  low_stock_threshold
) on public.products to authenticated;

create table if not exists public.inventory_product_costs (
  product_id uuid primary key references public.products (id) on delete cascade,
  average_unit_cost numeric(14, 6) not null check (average_unit_cost >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.inventory_purchases (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete restrict,
  pack_count integer check (pack_count is null or pack_count between 1 and 100000),
  purchase_unit text not null default 'pack'
    check (length(trim(purchase_unit)) between 1 and 24),
  quantity integer check (quantity is null or quantity between 1 and 1000000),
  unit_cost numeric(14, 6) check (unit_cost is null or unit_cost >= 0),
  total_cost numeric(14, 2) not null check (total_cost >= 0),
  remaining_quantity integer not null default 0 check (remaining_quantity >= 0),
  remaining_cost numeric(14, 2) not null default 0 check (remaining_cost >= 0),
  purchase_date date not null default current_date,
  supplier text not null default '' check (length(supplier) <= 120),
  notes text not null default '' check (length(notes) <= 500),
  counted_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint inventory_purchase_count_state_check check (
    (quantity is null and unit_cost is null and remaining_quantity = 0 and remaining_cost = 0)
    or (
      quantity is not null
      and unit_cost is not null
      and remaining_quantity <= quantity
      and remaining_cost <= total_cost
    )
  )
);

create table if not exists public.inventory_sales (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('online', 'in_person')),
  order_id uuid unique references public.orders (id) on delete restrict,
  customer_name text not null default '' check (length(customer_name) <= 120),
  status text not null check (status in ('pending', 'completed', 'cancelled')),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  cancelled_at timestamptz,
  constraint inventory_sales_source_order_check check (
    (source = 'online' and order_id is not null)
    or (source = 'in_person' and order_id is null)
  )
);

create index if not exists inventory_sales_created_idx
  on public.inventory_sales (created_at desc);

create table if not exists public.inventory_sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.inventory_sales (id) on delete cascade,
  order_item_id uuid unique references public.order_items (id) on delete restrict,
  product_id uuid references public.products (id) on delete set null,
  product_name text not null,
  inventory_unit text not null default 'piece',
  quantity integer not null check (quantity between 1 and 1000000),
  unit_price numeric(10, 2) not null check (unit_price >= 0),
  unit_cost numeric(14, 6) check (unit_cost is null or unit_cost >= 0),
  cost_total numeric(14, 2) check (cost_total is null or cost_total >= 0),
  line_total numeric(12, 2) not null check (line_total = unit_price * quantity),
  stock_decremented boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists inventory_sale_items_sale_idx
  on public.inventory_sale_items (sale_id);

create table if not exists public.inventory_sale_cost_allocations (
  sale_item_id uuid not null references public.inventory_sale_items (id) on delete restrict,
  purchase_id uuid not null references public.inventory_purchases (id) on delete restrict,
  quantity integer not null check (quantity > 0),
  cost_amount numeric(14, 2) not null check (cost_amount >= 0),
  created_at timestamptz not null default now(),
  primary key (sale_item_id, purchase_id)
);

create table if not exists public.inventory_adjustments (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete restrict,
  quantity integer not null check (quantity between 1 and 1000000),
  reason text not null check (reason in ('damaged', 'spoiled', 'missing', 'other')),
  notes text not null default '' check (length(notes) <= 500),
  cost_total numeric(14, 2) not null default 0 check (cost_total >= 0),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.inventory_adjustment_cost_allocations (
  adjustment_id uuid not null references public.inventory_adjustments (id) on delete restrict,
  purchase_id uuid not null references public.inventory_purchases (id) on delete restrict,
  quantity integer not null check (quantity > 0),
  cost_amount numeric(14, 2) not null check (cost_amount >= 0),
  created_at timestamptz not null default now(),
  primary key (adjustment_id, purchase_id)
);

create table if not exists public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete restrict,
  movement_type text not null
    check (movement_type in ('purchase', 'sale', 'sale_cancelled', 'adjustment')),
  quantity_delta integer not null check (quantity_delta <> 0),
  purchase_id uuid references public.inventory_purchases (id) on delete restrict,
  sale_item_id uuid references public.inventory_sale_items (id) on delete restrict,
  adjustment_id uuid references public.inventory_adjustments (id) on delete restrict,
  inventory_unit text not null,
  note text not null default '',
  cost_amount numeric(14, 2) not null default 0 check (cost_amount >= 0),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint inventory_movement_reference_check check (
    num_nonnulls(purchase_id, sale_item_id, adjustment_id) = 1
  )
);

create index if not exists inventory_adjustments_created_idx
  on public.inventory_adjustments (created_at desc);
create index if not exists inventory_movements_product_created_idx
  on public.inventory_movements (product_id, created_at desc);

create table if not exists public.inventory_migration_state (
  migration_key text primary key,
  completed_at timestamptz not null default now()
);

alter table public.inventory_product_costs
  alter column average_unit_cost type numeric(14, 6)
  using average_unit_cost::numeric(14, 6);

alter table public.inventory_purchases
  add column if not exists pack_count integer,
  add column if not exists purchase_unit text not null default 'pack',
  add column if not exists total_cost numeric(14, 2),
  add column if not exists remaining_quantity integer not null default 0,
  add column if not exists remaining_cost numeric(14, 2) not null default 0,
  add column if not exists purchase_date date not null default current_date,
  add column if not exists notes text not null default '',
  add column if not exists counted_at timestamptz;

alter table public.inventory_purchases
  alter column quantity drop not null,
  alter column quantity type integer using quantity::integer,
  alter column unit_cost drop not null,
  alter column unit_cost type numeric(14, 6) using unit_cost::numeric(14, 6);

update public.inventory_purchases
set total_cost = round(quantity * unit_cost, 2)
where total_cost is null
  and quantity is not null
  and unit_cost is not null;

update public.inventory_purchases ip
set purchase_date = (ip.created_at at time zone 'Asia/Manila')::date,
    purchase_unit = p.purchase_unit
from public.products p
where p.id = ip.product_id
  and ip.counted_at is null
  and ip.quantity is not null;

alter table public.inventory_purchases
  alter column total_cost set not null,
  drop constraint if exists inventory_purchases_pack_count_check,
  add constraint inventory_purchases_pack_count_check
    check (pack_count is null or pack_count between 1 and 100000),
  drop constraint if exists inventory_purchases_purchase_unit_check,
  add constraint inventory_purchases_purchase_unit_check
    check (length(trim(purchase_unit)) between 1 and 24),
  drop constraint if exists inventory_purchases_quantity_check,
  add constraint inventory_purchases_quantity_check
    check (quantity is null or quantity between 1 and 1000000),
  drop constraint if exists inventory_purchases_unit_cost_check,
  add constraint inventory_purchases_unit_cost_check
    check (unit_cost is null or unit_cost >= 0),
  drop constraint if exists inventory_purchases_total_cost_check,
  add constraint inventory_purchases_total_cost_check
    check (total_cost >= 0),
  drop constraint if exists inventory_purchases_remaining_quantity_check,
  add constraint inventory_purchases_remaining_quantity_check
    check (remaining_quantity >= 0),
  drop constraint if exists inventory_purchases_remaining_cost_check,
  add constraint inventory_purchases_remaining_cost_check
    check (remaining_cost >= 0),
  drop constraint if exists inventory_purchases_notes_check,
  add constraint inventory_purchases_notes_check
    check (length(notes) <= 500),
  drop constraint if exists inventory_purchase_count_state_check,
  add constraint inventory_purchase_count_state_check check (
    (quantity is null and unit_cost is null and remaining_quantity = 0 and remaining_cost = 0)
    or (
      quantity is not null
      and unit_cost is not null
      and remaining_quantity <= quantity
      and remaining_cost <= total_cost
    )
  );

alter table public.inventory_sales
  add column if not exists completed_at timestamptz;

update public.inventory_sales s
set completed_at = coalesce(o.completed_at, s.created_at)
from public.orders o
where o.id = s.order_id
  and s.status = 'completed'
  and s.completed_at is null;

update public.inventory_sales
set completed_at = created_at
where source = 'in_person'
  and status = 'completed'
  and completed_at is null;

alter table public.inventory_sale_items
  add column if not exists inventory_unit text not null default 'piece',
  add column if not exists cost_total numeric(14, 2);

alter table public.inventory_sale_items
  alter column unit_cost type numeric(14, 6) using unit_cost::numeric(14, 6),
  drop constraint if exists inventory_sale_items_quantity_check,
  add constraint inventory_sale_items_quantity_check
    check (quantity between 1 and 1000000),
  drop constraint if exists inventory_sale_items_cost_total_check,
  add constraint inventory_sale_items_cost_total_check
    check (cost_total is null or cost_total >= 0);

update public.inventory_sale_items
set cost_total = round(unit_cost * quantity, 2)
where cost_total is null
  and unit_cost is not null;

create index if not exists inventory_purchases_product_fifo_idx
  on public.inventory_purchases (product_id, purchase_date, created_at, id)
  where remaining_quantity > 0;
create index if not exists inventory_purchases_date_idx
  on public.inventory_purchases (purchase_date desc, created_at desc);

alter table public.inventory_migration_state enable row level security;
revoke all on public.inventory_migration_state from public, anon, authenticated;

do $$
declare
  v_item record;
  v_lot record;
  v_remaining integer;
  v_take integer;
  v_cost numeric(14, 2);
begin
  if exists (
    select 1
    from public.inventory_migration_state
    where migration_key = 'flexible_inventory_v1'
  ) then
    return;
  end if;

  update public.inventory_sale_items i
  set inventory_unit = p.inventory_unit
  from public.products p
  where p.id = i.product_id;

  if exists (
    with purchased as (
      select product_id, coalesce(sum(quantity), 0)::bigint as quantity
      from public.inventory_purchases
      group by product_id
    ),
    deducted as (
      select product_id, coalesce(sum(quantity), 0)::bigint as quantity
      from public.inventory_sale_items
      where stock_decremented and product_id is not null
      group by product_id
    )
    select 1
    from public.products p
    left join purchased pu on pu.product_id = p.id
    left join deducted d on d.product_id = p.id
    where p.inventory_tracked
      and p.stock_quantity::bigint <>
        coalesce(pu.quantity, 0) - coalesce(d.quantity, 0)
  ) then
    raise exception using
      errcode = '22023',
      message = 'Legacy stock does not reconcile with recorded purchases and sales. Reconcile those quantities before upgrading inventory.';
  end if;

  create temporary table inventory_upgrade_lots (
    id uuid primary key,
    product_id uuid not null,
    purchase_date date not null,
    created_at timestamptz not null,
    remaining_quantity integer not null,
    remaining_cost numeric(14, 2) not null
  ) on commit drop;

  insert into inventory_upgrade_lots (
    id, product_id, purchase_date, created_at,
    remaining_quantity, remaining_cost
  )
  select
    id, product_id, purchase_date, created_at,
    quantity, total_cost
  from public.inventory_purchases
  where quantity is not null
    and counted_at is null;

  for v_item in
    select i.id, i.product_id, i.quantity
    from public.inventory_sale_items i
    join public.inventory_sales s on s.id = i.sale_id
    where i.stock_decremented
      and i.product_id is not null
      and not exists (
        select 1
        from public.inventory_sale_cost_allocations a
        where a.sale_item_id = i.id
      )
    order by i.product_id, s.created_at, i.created_at, i.id
  loop
    v_remaining := v_item.quantity;

    for v_lot in
      select id, remaining_quantity, remaining_cost
      from inventory_upgrade_lots
      where product_id = v_item.product_id
        and remaining_quantity > 0
      order by purchase_date, created_at, id
      for update
    loop
      exit when v_remaining = 0;
      v_take := least(v_remaining, v_lot.remaining_quantity);
      v_cost := case
        when v_take = v_lot.remaining_quantity then v_lot.remaining_cost
        else round(v_lot.remaining_cost * v_take / v_lot.remaining_quantity, 2)
      end;

      update inventory_upgrade_lots
      set remaining_quantity = remaining_quantity - v_take,
          remaining_cost = remaining_cost - v_cost
      where id = v_lot.id;

      insert into public.inventory_sale_cost_allocations (
        sale_item_id, purchase_id, quantity, cost_amount
      ) values (
        v_item.id, v_lot.id, v_take, v_cost
      )
      on conflict (sale_item_id, purchase_id) do nothing;

      v_remaining := v_remaining - v_take;
    end loop;

    if v_remaining > 0 then
      raise exception using
        errcode = '22023',
        message = 'A recorded sale cannot be matched to the legacy purchase lots. Reconcile the affected product before upgrading inventory.';
    end if;
  end loop;

  insert into public.inventory_movements (
    product_id, movement_type, quantity_delta, purchase_id,
    inventory_unit, note, cost_amount, created_by, created_at
  )
  select
    ip.product_id, 'purchase', ip.quantity, ip.id,
    p.inventory_unit, 'Imported legacy stock purchase',
    ip.total_cost, ip.created_by, ip.created_at
  from public.inventory_purchases ip
  join public.products p on p.id = ip.product_id
  where ip.quantity is not null
    and ip.counted_at is null;

  insert into public.inventory_movements (
    product_id, movement_type, quantity_delta, sale_item_id,
    inventory_unit, note, cost_amount, created_at
  )
  select
    i.product_id, 'sale', -i.quantity, i.id,
    i.inventory_unit, 'Imported legacy stock sale',
    coalesce(i.cost_total, 0), i.created_at
  from public.inventory_sale_items i
  where i.stock_decremented
    and i.product_id is not null;

  update public.inventory_purchases p
  set remaining_quantity = l.remaining_quantity,
      remaining_cost = l.remaining_cost,
      counted_at = p.created_at
  from inventory_upgrade_lots l
  where l.id = p.id;

  delete from public.inventory_product_costs c
  where not exists (
    select 1
    from public.inventory_purchases p
    where p.product_id = c.product_id
      and p.remaining_quantity > 0
  );

  insert into public.inventory_product_costs (
    product_id, average_unit_cost, updated_at
  )
  select
    product_id,
    round(sum(remaining_cost) / nullif(sum(remaining_quantity), 0), 6),
    now()
  from public.inventory_purchases
  where remaining_quantity > 0
  group by product_id
  on conflict (product_id) do update
  set average_unit_cost = excluded.average_unit_cost,
      updated_at = excluded.updated_at;

  insert into public.inventory_migration_state (migration_key)
  values ('flexible_inventory_v1')
  on conflict (migration_key) do nothing;
end;
$$;

alter table public.inventory_purchases enable row level security;
alter table public.inventory_sales enable row level security;
alter table public.inventory_sale_items enable row level security;
alter table public.inventory_product_costs enable row level security;
alter table public.inventory_sale_cost_allocations enable row level security;
alter table public.inventory_adjustments enable row level security;
alter table public.inventory_adjustment_cost_allocations enable row level security;
alter table public.inventory_movements enable row level security;

drop policy if exists "Admins can read product inventory costs" on public.inventory_product_costs;
create policy "Admins can read product inventory costs"
  on public.inventory_product_costs for select to authenticated
  using ((select public.is_admin()));
drop policy if exists "Admins can read inventory purchases" on public.inventory_purchases;
create policy "Admins can read inventory purchases"
  on public.inventory_purchases for select to authenticated
  using ((select public.is_admin()));
drop policy if exists "Admins can read inventory sales" on public.inventory_sales;
create policy "Admins can read inventory sales"
  on public.inventory_sales for select to authenticated
  using ((select public.is_admin()));
drop policy if exists "Admins can read inventory sale items" on public.inventory_sale_items;
create policy "Admins can read inventory sale items"
  on public.inventory_sale_items for select to authenticated
  using ((select public.is_admin()));
drop policy if exists "Admins can read inventory sale cost allocations" on public.inventory_sale_cost_allocations;
create policy "Admins can read inventory sale cost allocations"
  on public.inventory_sale_cost_allocations for select to authenticated
  using ((select public.is_admin()));
drop policy if exists "Admins can read inventory adjustments" on public.inventory_adjustments;
create policy "Admins can read inventory adjustments"
  on public.inventory_adjustments for select to authenticated
  using ((select public.is_admin()));
drop policy if exists "Admins can read inventory adjustment allocations" on public.inventory_adjustment_cost_allocations;
create policy "Admins can read inventory adjustment allocations"
  on public.inventory_adjustment_cost_allocations for select to authenticated
  using ((select public.is_admin()));
drop policy if exists "Admins can read inventory movements" on public.inventory_movements;
create policy "Admins can read inventory movements"
  on public.inventory_movements for select to authenticated
  using ((select public.is_admin()));

revoke all on public.inventory_product_costs, public.inventory_purchases, public.inventory_sales, public.inventory_sale_items
  from public, anon, authenticated;
revoke all on public.inventory_sale_cost_allocations, public.inventory_adjustments,
  public.inventory_adjustment_cost_allocations, public.inventory_movements
  from public, anon, authenticated;
grant select on public.inventory_product_costs, public.inventory_purchases, public.inventory_sales, public.inventory_sale_items
  to authenticated;
grant select on public.inventory_sale_cost_allocations, public.inventory_adjustments,
  public.inventory_adjustment_cost_allocations, public.inventory_movements
  to authenticated;

insert into public.inventory_sales (
  source, order_id, customer_name, status, completed_at, created_at
)
select
  'online',
  o.id,
  o.customer_name,
  case
    when o.status = 'completed' then 'completed'
    when o.status in ('cancelled', 'rejected') then 'cancelled'
    else 'pending'
  end,
  case when o.status = 'completed' then coalesce(o.completed_at, o.created_at) end,
  o.created_at
from public.orders o
on conflict (order_id) do nothing;

insert into public.inventory_sale_items (
  sale_id, order_item_id, product_id, product_name, quantity, unit_price, unit_cost, cost_total, line_total
)
select
  s.id,
  oi.id,
  oi.product_id,
  oi.product_name,
  oi.quantity,
  oi.unit_price,
  null,
  null,
  oi.line_total
from public.order_items oi
join public.inventory_sales s on s.order_id = oi.order_id
on conflict (order_item_id) do nothing;

create or replace function public.refresh_inventory_average_cost(p_product_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_quantity bigint;
  v_value numeric(14, 2);
begin
  select coalesce(sum(remaining_quantity), 0), coalesce(sum(remaining_cost), 0)
  into v_quantity, v_value
  from public.inventory_purchases
  where product_id = p_product_id;

  if v_quantity = 0 then
    delete from public.inventory_product_costs where product_id = p_product_id;
  else
    insert into public.inventory_product_costs (product_id, average_unit_cost, updated_at)
    values (p_product_id, round(v_value / v_quantity, 6), now())
    on conflict (product_id) do update
    set average_unit_cost = excluded.average_unit_cost,
        updated_at = excluded.updated_at;
  end if;
end;
$$;

create or replace function public.consume_inventory_lots(
  p_product_id uuid,
  p_quantity integer,
  p_sale_item_id uuid default null,
  p_adjustment_id uuid default null
)
returns numeric(14, 2)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lot record;
  v_remaining integer := p_quantity;
  v_take integer;
  v_cost numeric(14, 2);
  v_total numeric(14, 2) := 0;
begin
  if p_quantity is null
     or p_quantity < 1
     or num_nonnulls(p_sale_item_id, p_adjustment_id) <> 1 then
    raise exception using errcode = '22023', message = 'Invalid inventory lot allocation.';
  end if;

  for v_lot in
    select id, remaining_quantity, remaining_cost
    from public.inventory_purchases
    where product_id = p_product_id
      and remaining_quantity > 0
    order by purchase_date, created_at, id
    for update
  loop
    exit when v_remaining = 0;
    v_take := least(v_remaining, v_lot.remaining_quantity);
    v_cost := case
      when v_take = v_lot.remaining_quantity then v_lot.remaining_cost
      else round(v_lot.remaining_cost * v_take / v_lot.remaining_quantity, 2)
    end;

    update public.inventory_purchases
    set remaining_quantity = remaining_quantity - v_take,
        remaining_cost = remaining_cost - v_cost
    where id = v_lot.id;

    if p_sale_item_id is not null then
      insert into public.inventory_sale_cost_allocations (
        sale_item_id, purchase_id, quantity, cost_amount
      ) values (p_sale_item_id, v_lot.id, v_take, v_cost);
    else
      insert into public.inventory_adjustment_cost_allocations (
        adjustment_id, purchase_id, quantity, cost_amount
      ) values (p_adjustment_id, v_lot.id, v_take, v_cost);
    end if;

    v_remaining := v_remaining - v_take;
    v_total := v_total + v_cost;
  end loop;

  if v_remaining > 0 then
    raise exception using errcode = '22023', message = 'There is not enough counted stock to complete this transaction.';
  end if;
  return v_total;
end;
$$;

create or replace function public.reserve_pending_inventory_orders(p_product_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item record;
  v_product public.products%rowtype;
  v_cost_total numeric(14, 2);
begin
  select * into v_product
  from public.products
  where id = p_product_id
  for update;
  if not found then
    raise exception using errcode = '55000', message = 'The inventory product no longer exists.';
  end if;

  for v_item in
    select i.id, i.quantity
    from public.inventory_sale_items i
    join public.inventory_sales s on s.id = i.sale_id
    where i.product_id = p_product_id
      and not i.stock_decremented
      and s.source = 'online'
      and s.status = 'pending'
    order by s.created_at, i.created_at, i.id
    for update of i
  loop
    if v_product.stock_quantity < v_item.quantity then
      raise exception using errcode = '22023', message = 'Counted stock is not enough to reserve pending online orders.';
    end if;

    update public.products
    set stock_quantity = stock_quantity - v_item.quantity
    where id = p_product_id
    returning * into v_product;
    update public.inventory_sale_items
    set stock_decremented = true
    where id = v_item.id;
    v_cost_total := public.consume_inventory_lots(
      p_product_id,
      v_item.quantity,
      v_item.id,
      null
    );
    update public.inventory_sale_items
    set cost_total = v_cost_total,
        unit_cost = round(v_cost_total / v_item.quantity, 6)
    where id = v_item.id;
    insert into public.inventory_movements (
      product_id, movement_type, quantity_delta, sale_item_id,
      inventory_unit, note, cost_amount
    ) values (
      p_product_id, 'sale', -v_item.quantity, v_item.id,
      v_product.inventory_unit, 'Reserved for pending online order', v_cost_total
    );
  end loop;

  perform public.refresh_inventory_average_cost(p_product_id);
end;
$$;

create or replace function public.record_inventory_purchase(
  p_product_id uuid,
  p_total_cost numeric,
  p_actual_quantity integer default null,
  p_pack_count integer default null,
  p_purchase_date date default current_date,
  p_purchase_unit text default null,
  p_supplier text default '',
  p_notes text default ''
)
returns public.inventory_purchases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_purchase public.inventory_purchases%rowtype;
  v_total_quantity bigint;
  v_pending_quantity bigint;
  v_unit_cost numeric(14, 6);
  v_purchase_unit text;
begin
  if not (select public.is_admin()) then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;
  if p_product_id is null
     or p_total_cost is null
     or p_total_cost < 0
     or p_total_cost > 999999999999.99
     or p_total_cost <> round(p_total_cost, 2)
     or (p_actual_quantity is not null and p_actual_quantity not between 1 and 1000000)
     or (p_pack_count is not null and p_pack_count not between 1 and 100000)
     or p_purchase_date is null
     or length(coalesce(p_supplier, '')) > 120
     or length(coalesce(p_notes, '')) > 500
     or length(coalesce(p_purchase_unit, '')) > 24 then
    raise exception using errcode = '22023', message = 'Enter valid purchase details and a counted quantity, if known.';
  end if;

  select * into v_product
  from public.products
  where id = p_product_id
  for update;
  if not found then
    raise exception using errcode = '22023', message = 'The selected product does not exist.';
  end if;

  v_total_quantity := v_product.stock_quantity + coalesce(p_actual_quantity, 0)::bigint;
  if v_total_quantity > 2147483647 then
    raise exception using errcode = '22023', message = 'The resulting stock quantity is too large.';
  end if;

  select coalesce(sum(i.quantity), 0)
  into v_pending_quantity
  from public.inventory_sale_items i
  join public.inventory_sales s on s.id = i.sale_id
  where i.product_id = p_product_id
    and not i.stock_decremented
    and s.source = 'online'
    and s.status = 'pending';
  if p_actual_quantity is not null and v_pending_quantity > v_total_quantity then
    raise exception using errcode = '22023', message = 'Counted stock is not enough to reserve pending online orders.';
  end if;

  v_purchase_unit := coalesce(nullif(trim(p_purchase_unit), ''), v_product.purchase_unit);
  v_unit_cost := case
    when p_actual_quantity is null then null
    else round(p_total_cost / p_actual_quantity, 6)
  end;
  insert into public.inventory_purchases (
    product_id, pack_count, purchase_unit, quantity, unit_cost, total_cost,
    remaining_quantity, remaining_cost, purchase_date, supplier, notes,
    counted_at, created_by
  ) values (
    p_product_id,
    p_pack_count,
    v_purchase_unit,
    p_actual_quantity,
    v_unit_cost,
    p_total_cost,
    coalesce(p_actual_quantity, 0),
    case when p_actual_quantity is null then 0 else p_total_cost end,
    p_purchase_date,
    coalesce(p_supplier, ''),
    coalesce(p_notes, ''),
    case when p_actual_quantity is null then null else now() end,
    (select auth.uid())
  )
  returning * into v_purchase;

  update public.products
  set inventory_tracked = true,
      stock_quantity = v_total_quantity::integer
  where id = p_product_id;
  if p_actual_quantity is not null then
    insert into public.inventory_movements (
      product_id, movement_type, quantity_delta, purchase_id,
      inventory_unit, note, cost_amount, created_by
    ) values (
      p_product_id, 'purchase', p_actual_quantity, v_purchase.id,
      v_product.inventory_unit, 'Counted stock from purchase', p_total_cost, (select auth.uid())
    );
  end if;
  if v_pending_quantity <= v_total_quantity then
    perform public.reserve_pending_inventory_orders(p_product_id);
  end if;
  select * into v_purchase
  from public.inventory_purchases
  where id = v_purchase.id;
  return v_purchase;
end;
$$;

create or replace function public.count_inventory_purchase(
  p_purchase_id uuid,
  p_actual_quantity integer
)
returns public.inventory_purchases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product_id uuid;
  v_product public.products%rowtype;
  v_purchase public.inventory_purchases%rowtype;
  v_total_quantity bigint;
  v_pending_quantity bigint;
begin
  if not (select public.is_admin()) then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;
  if p_purchase_id is null
     or p_actual_quantity is null
     or p_actual_quantity not between 1 and 1000000 then
    raise exception using errcode = '22023', message = 'Enter the actual counted quantity.';
  end if;

  select product_id into v_product_id
  from public.inventory_purchases
  where id = p_purchase_id;
  if not found then
    raise exception using errcode = '22023', message = 'The selected purchase does not exist.';
  end if;
  select * into v_product
  from public.products
  where id = v_product_id
  for update;
  select * into v_purchase
  from public.inventory_purchases
  where id = p_purchase_id
  for update;
  if not found then
    raise exception using errcode = '55000', message = 'The selected purchase no longer exists.';
  end if;
  if v_purchase.quantity is not null then
    raise exception using errcode = '22023', message = 'This purchase has already been counted; use a stock adjustment to correct it.';
  end if;

  v_total_quantity := v_product.stock_quantity::bigint + p_actual_quantity;
  if v_total_quantity > 2147483647 then
    raise exception using errcode = '22023', message = 'The resulting stock quantity is too large.';
  end if;
  select coalesce(sum(i.quantity), 0)
  into v_pending_quantity
  from public.inventory_sale_items i
  join public.inventory_sales s on s.id = i.sale_id
  where i.product_id = v_product_id
    and not i.stock_decremented
    and s.source = 'online'
    and s.status = 'pending';
  if v_pending_quantity > v_total_quantity then
    raise exception using errcode = '22023', message = 'Counted stock is not enough to reserve pending online orders.';
  end if;

  update public.inventory_purchases
  set quantity = p_actual_quantity,
      unit_cost = round(total_cost / p_actual_quantity, 6),
      remaining_quantity = p_actual_quantity,
      remaining_cost = total_cost,
      counted_at = now()
  where id = p_purchase_id
  returning * into v_purchase;
  update public.products
  set inventory_tracked = true,
      stock_quantity = v_total_quantity::integer
  where id = v_product_id;
  insert into public.inventory_movements (
    product_id, movement_type, quantity_delta, purchase_id,
    inventory_unit, note, cost_amount, created_by
  ) values (
    v_product_id, 'purchase', p_actual_quantity, p_purchase_id,
    v_product.inventory_unit, 'Counted stock from purchase', v_purchase.total_cost, (select auth.uid())
  );
  perform public.reserve_pending_inventory_orders(v_product_id);
  select * into v_purchase
  from public.inventory_purchases
  where id = p_purchase_id;
  return v_purchase;
end;
$$;

create or replace function public.restore_inventory_sale_item(p_sale_item_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item public.inventory_sale_items%rowtype;
  v_product public.products%rowtype;
  v_allocation record;
  v_restored_cost numeric(14, 2) := 0;
begin
  select * into v_item
  from public.inventory_sale_items
  where id = p_sale_item_id
  for update;
  if not found then
    raise exception using errcode = '55000', message = 'The inventory sale item no longer exists.';
  end if;
  if not v_item.stock_decremented or v_item.product_id is null then
    return;
  end if;

  select * into v_product
  from public.products
  where id = v_item.product_id
  for update;
  if not found then
    raise exception using errcode = '55000', message = 'The sale product no longer exists.';
  end if;
  if v_product.stock_quantity::bigint + v_item.quantity > 2147483647 then
    raise exception using errcode = '22023', message = 'Restoring this sale would exceed the stock limit.';
  end if;

  for v_allocation in
    select purchase_id, quantity, cost_amount
    from public.inventory_sale_cost_allocations
    where sale_item_id = p_sale_item_id
    order by purchase_id
    for update
  loop
    update public.inventory_purchases
    set remaining_quantity = remaining_quantity + v_allocation.quantity,
        remaining_cost = remaining_cost + v_allocation.cost_amount
    where id = v_allocation.purchase_id;
    if not found then
      raise exception using errcode = '55000', message = 'The sale cost lot no longer exists.';
    end if;
    v_restored_cost := v_restored_cost + v_allocation.cost_amount;
  end loop;

  update public.products
  set stock_quantity = stock_quantity + v_item.quantity
  where id = v_item.product_id;
  update public.inventory_sale_items
  set stock_decremented = false
  where id = p_sale_item_id;
  insert into public.inventory_movements (
    product_id, movement_type, quantity_delta, sale_item_id,
    inventory_unit, note, cost_amount
  ) values (
    v_item.product_id, 'sale_cancelled', v_item.quantity, p_sale_item_id,
    v_item.inventory_unit, 'Stock restored from cancelled sale', v_restored_cost
  );
  perform public.refresh_inventory_average_cost(v_item.product_id);
end;
$$;

create or replace function public.record_inventory_adjustment(
  p_product_id uuid,
  p_quantity integer,
  p_reason text,
  p_notes text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_adjustment_id uuid;
  v_cost_total numeric(14, 2);
begin
  if not (select public.is_admin()) then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;
  if p_product_id is null
     or p_quantity is null
     or p_quantity not between 1 and 1000000
     or p_reason is null
     or p_reason not in ('damaged', 'spoiled', 'missing', 'other')
     or length(coalesce(p_notes, '')) > 500 then
    raise exception using errcode = '22023', message = 'Enter a valid stock adjustment and reason.';
  end if;

  select * into v_product
  from public.products
  where id = p_product_id
  for update;
  if not found or not v_product.inventory_tracked then
    raise exception using errcode = '22023', message = 'This product has no counted inventory to adjust.';
  end if;
  if v_product.stock_quantity < p_quantity then
    raise exception using errcode = '22023', message = 'The adjustment is larger than the available stock.';
  end if;

  insert into public.inventory_adjustments (
    product_id, quantity, reason, notes, created_by
  ) values (
    p_product_id, p_quantity, p_reason, coalesce(p_notes, ''), (select auth.uid())
  )
  returning id into v_adjustment_id;
  v_cost_total := public.consume_inventory_lots(
    p_product_id, p_quantity, null, v_adjustment_id
  );
  update public.products
  set stock_quantity = stock_quantity - p_quantity
  where id = p_product_id;
  update public.inventory_adjustments
  set cost_total = v_cost_total
  where id = v_adjustment_id;
  insert into public.inventory_movements (
    product_id, movement_type, quantity_delta, adjustment_id,
    inventory_unit, note, cost_amount, created_by
  ) values (
    p_product_id, 'adjustment', -p_quantity, v_adjustment_id,
    v_product.inventory_unit, p_reason || case when coalesce(p_notes, '') = '' then '' else ': ' || trim(p_notes) end,
    v_cost_total, (select auth.uid())
  );
  perform public.refresh_inventory_average_cost(p_product_id);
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
  v_sale_id uuid;
  v_sale_item_id uuid;
  v_cost_total numeric(14, 2);
begin
  if not (select public.is_admin()) then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Add at least one product to the sale.';
  end if;
  if jsonb_array_length(p_items) not between 1 and 50 then
    raise exception using errcode = '22023', message = 'A quick sale must contain between 1 and 50 products.';
  end if;
  if length(coalesce(p_customer_name, '')) > 120 then
    raise exception using errcode = '22023', message = 'The customer name is too long.';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_items) as item(value)
    where jsonb_typeof(item.value) is distinct from 'object'
       or jsonb_typeof(item.value -> 'product_id') is distinct from 'string'
       or coalesce(item.value ->> 'product_id', '')
          !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or jsonb_typeof(item.value -> 'quantity') is distinct from 'number'
  ) then
    raise exception using errcode = '22023', message = 'A product or quantity in the sale is invalid.';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_items) as item(value)
    where (item.value ->> 'quantity')::numeric not between 1 and 1000000
       or (item.value ->> 'quantity')::numeric <> trunc((item.value ->> 'quantity')::numeric)
  ) then
    raise exception using errcode = '22023', message = 'Sale quantities must be whole numbers from 1 to 1,000,000.';
  end if;
  if exists (
    select item.value ->> 'product_id'
    from jsonb_array_elements(p_items) as item(value)
    group by item.value ->> 'product_id'
    having count(*) > 1
  ) then
    raise exception using errcode = '22023', message = 'Combine duplicate products into one sale line.';
  end if;

  for v_requested in
    select
      (item.value ->> 'product_id')::uuid as product_id,
      (item.value ->> 'quantity')::integer as quantity
    from jsonb_array_elements(p_items) as item(value)
    order by (item.value ->> 'product_id')::uuid
  loop
    select * into v_product
    from public.products
    where id = v_requested.product_id
    for update;
    if not found or not v_product.inventory_tracked then
      raise exception using errcode = '22023', message = 'Record a counted stock purchase before selling this product.';
    end if;
    if v_product.stock_quantity < v_requested.quantity then
      raise exception using errcode = '22023', message = 'There is not enough stock for one or more products.';
    end if;
  end loop;

  insert into public.inventory_sales (
    source, customer_name, status, created_at, completed_at
  ) values (
    'in_person', coalesce(trim(p_customer_name), ''), 'completed', now(), now()
  )
  returning id into v_sale_id;

  for v_requested in
    select
      (item.value ->> 'product_id')::uuid as product_id,
      (item.value ->> 'quantity')::integer as quantity
    from jsonb_array_elements(p_items) with ordinality as item(value, ordinality)
    order by item.ordinality
  loop
    select * into v_product
    from public.products
    where id = v_requested.product_id;
    update public.products
    set stock_quantity = stock_quantity - v_requested.quantity
    where id = v_requested.product_id;
    insert into public.inventory_sale_items (
      sale_id, product_id, product_name, inventory_unit, quantity,
      unit_price, line_total, stock_decremented
    ) values (
      v_sale_id,
      v_product.id,
      v_product.name,
      v_product.inventory_unit,
      v_requested.quantity,
      v_product.price,
      v_product.price * v_requested.quantity,
      true
    )
    returning id into v_sale_item_id;
    v_cost_total := public.consume_inventory_lots(
      v_product.id, v_requested.quantity, v_sale_item_id, null
    );
    update public.inventory_sale_items
    set cost_total = v_cost_total,
        unit_cost = round(v_cost_total / v_requested.quantity, 6)
    where id = v_sale_item_id;
    insert into public.inventory_movements (
      product_id, movement_type, quantity_delta, sale_item_id,
      inventory_unit, note, cost_amount, created_by
    ) values (
      v_product.id, 'sale', -v_requested.quantity, v_sale_item_id,
      v_product.inventory_unit, 'Walk-in sale', v_cost_total, (select auth.uid())
    );
    perform public.refresh_inventory_average_cost(v_product.id);
  end loop;

  return v_sale_id;
end;
$$;

create or replace function public.cancel_in_person_sale(p_sale_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.inventory_sales%rowtype;
  v_item record;
begin
  if not (select public.is_admin()) then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;
  select * into v_sale
  from public.inventory_sales
  where id = p_sale_id
  for update;
  if not found or v_sale.source <> 'in_person' or v_sale.status <> 'completed' then
    raise exception using errcode = '22023', message = 'This in-person sale cannot be cancelled.';
  end if;
  for v_item in
    select id
    from public.inventory_sale_items
    where sale_id = p_sale_id and stock_decremented
    order by product_id, id
  loop
    perform public.restore_inventory_sale_item(v_item.id);
  end loop;
  update public.inventory_sales
  set status = 'cancelled',
      cancelled_at = now()
  where id = p_sale_id;
end;
$$;

create or replace function public.create_inventory_sale_for_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.inventory_sales (source, order_id, customer_name, status, created_at)
  values ('online', new.id, new.customer_name, 'pending', new.created_at);
  return new;
end;
$$;

drop trigger if exists orders_create_inventory_sale on public.orders;
create trigger orders_create_inventory_sale
  after insert on public.orders
  for each row execute function public.create_inventory_sale_for_order();

do $$
declare
  v_function_definition text;
  v_fixed_definition text;
begin
  v_function_definition := pg_get_functiondef(
    'public.create_order_base(jsonb,jsonb,date,time,text)'::regprocedure
  );
  v_fixed_definition := regexp_replace(
    v_function_definition,
    '(perform p\.id[[:space:]]+from public\.products p[[:space:]]+where p\.id in[[:space:]]*\(.*?\))[[:space:]]+for share;',
    E'\\1 order by p.id for update;',
    'is'
  );
  if v_fixed_definition = v_function_definition then
    if v_function_definition ~*
      '(perform p\.id[[:space:]]+from public\.products p[[:space:]]+where p\.id in[[:space:]]*\(.*?\))[[:space:]]+for share;' then
      raise exception 'Could not update the product row lock in create_order_base.';
    end if;
  else
    execute v_fixed_definition;
  end if;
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
  v_sale_id uuid;
  v_sale_item_id uuid;
  v_cost_total numeric(14, 2);
begin
  if pg_catalog.current_setting('app.inventory_order_items_deferred', true) = 'on' then
    return new;
  end if;
  if new.product_id is null then
    return new;
  end if;
  if exists (
    select 1
    from public.inventory_sale_items
    where order_item_id = new.id
  ) then
    return new;
  end if;

  select * into v_product
  from public.products
  where id = new.product_id
  for update;
  if not found then
    return new;
  end if;
  select id into v_sale_id
  from public.inventory_sales
  where order_id = new.order_id;
  if v_sale_id is null then
    raise exception using errcode = '55000', message = 'Inventory order record is missing.';
  end if;

  if v_product.inventory_tracked then
    update public.products
    set stock_quantity = stock_quantity - new.quantity
    where id = new.product_id
      and inventory_tracked
      and stock_quantity >= new.quantity;
    if not found then
      raise exception using errcode = '22023', message = 'There is not enough stock to complete this order.';
    end if;
  end if;

  insert into public.inventory_sale_items (
    sale_id, order_item_id, product_id, product_name, inventory_unit,
    quantity, unit_price, line_total, stock_decremented
  )
  values (
    v_sale_id,
    new.id,
    new.product_id,
    new.product_name,
    v_product.inventory_unit,
    new.quantity,
    new.unit_price,
    new.line_total,
    v_product.inventory_tracked
  )
  returning id into v_sale_item_id;
  if v_product.inventory_tracked then
    v_cost_total := public.consume_inventory_lots(
      new.product_id, new.quantity, v_sale_item_id, null
    );
    update public.inventory_sale_items
    set cost_total = v_cost_total,
        unit_cost = round(v_cost_total / new.quantity, 6)
    where id = v_sale_item_id;
    insert into public.inventory_movements (
      product_id, movement_type, quantity_delta, sale_item_id,
      inventory_unit, note, cost_amount
    ) values (
      new.product_id, 'sale', -new.quantity, v_sale_item_id,
      v_product.inventory_unit, 'Online order stock reservation', v_cost_total
    );
    perform public.refresh_inventory_average_cost(new.product_id);
  end if;
  return new;
end;
$$;

drop trigger if exists order_items_record_inventory on public.order_items;
create trigger order_items_record_inventory
  after insert or update of product_id, quantity, unit_price, line_total on public.order_items
  for each row execute function public.record_inventory_order_item();

create or replace function public.create_order(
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
  v_order_id uuid;
begin
  perform pg_catalog.set_config('app.inventory_order_items_deferred', 'on', true);
  v_result := public.create_order_with_location_legacy(
    p_customer,
    p_items,
    p_delivery_date,
    p_delivery_time,
    p_order_notes
  );
  perform pg_catalog.set_config('app.inventory_order_items_deferred', 'off', true);

  select id into v_order_id
  from public.orders
  where order_reference = v_result ->> 'order_reference';
  if not found then
    raise exception using errcode = '55000', message = 'The order was not found after creation.';
  end if;

  update public.order_items
  set line_total = line_total
  where order_id = v_order_id;

  return v_result;
end;
$$;

revoke all on function public.create_order(jsonb, jsonb, date, time, text)
  from public, anon, authenticated;
grant execute on function public.create_order(jsonb, jsonb, date, time, text)
  to anon, authenticated;

create or replace function public.sync_inventory_order_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.inventory_sales%rowtype;
  v_item record;
begin
  if old.status is not distinct from new.status then
    return new;
  end if;
  if old.status in ('completed', 'rejected', 'cancelled') then
    raise exception using errcode = '22023', message = 'A completed or cancelled order cannot be changed.';
  end if;

  select * into v_sale
  from public.inventory_sales
  where order_id = new.id
  for update;
  if not found then
    raise exception using errcode = '55000', message = 'Inventory order record is missing.';
  end if;

  if new.status = 'completed' then
    update public.inventory_sales
    set status = 'completed',
        completed_at = now()
    where id = v_sale.id;
  elsif new.status in ('cancelled', 'rejected') then
    for v_item in
      select id
      from public.inventory_sale_items
      where sale_id = v_sale.id and stock_decremented
      order by product_id, id
    loop
      perform public.restore_inventory_sale_item(v_item.id);
    end loop;
    update public.inventory_sales
    set status = 'cancelled',
        cancelled_at = now()
    where id = v_sale.id;
  end if;

  return new;
end;
$$;

drop trigger if exists orders_sync_inventory_status on public.orders;
create trigger orders_sync_inventory_status
  before update of status on public.orders
  for each row execute function public.sync_inventory_order_status();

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
    'tracked_products', (
      select count(*) from public.products where inventory_tracked
    ),
    'units_in_stock', (
      select coalesce(sum(stock_quantity), 0) from public.products where inventory_tracked
    ),
    'inventory_value', (
      select coalesce(sum(remaining_cost), 0) from public.inventory_purchases
    ),
    'completed_sales', (
      select coalesce(sum(i.line_total), 0)
      from public.inventory_sales s
      join public.inventory_sale_items i on i.sale_id = s.id
      where s.status = 'completed'
        and coalesce(s.completed_at, s.created_at) >= v_start_at
        and coalesce(s.completed_at, s.created_at) < v_end_at
    ),
    'tracked_cost_of_goods', (
      select coalesce(sum(i.cost_total), 0)
      from public.inventory_sales s
      join public.inventory_sale_items i on i.sale_id = s.id
      where s.status = 'completed'
        and i.cost_total is not null
        and coalesce(s.completed_at, s.created_at) >= v_start_at
        and coalesce(s.completed_at, s.created_at) < v_end_at
    ),
    'gross_profit', (
      select coalesce(sum(i.line_total - i.cost_total), 0)
      from public.inventory_sales s
      join public.inventory_sale_items i on i.sale_id = s.id
      where s.status = 'completed'
        and i.cost_total is not null
        and coalesce(s.completed_at, s.created_at) >= v_start_at
        and coalesce(s.completed_at, s.created_at) < v_end_at
    ),
    'purchase_spend', (
      select coalesce(sum(total_cost), 0)
      from public.inventory_purchases
      where purchase_date between p_start_date and p_end_date
    ),
    'products_sold', (
      select coalesce(sum(i.quantity), 0)
      from public.inventory_sales s
      join public.inventory_sale_items i on i.sale_id = s.id
      where s.status = 'completed'
        and coalesce(s.completed_at, s.created_at) >= v_start_at
        and coalesce(s.completed_at, s.created_at) < v_end_at
    ),
    'uncounted_purchases', (
      select count(*) from public.inventory_purchases where quantity is null
    ),
    'low_stock_products', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', p.id,
            'name', p.name,
            'stock_quantity', p.stock_quantity,
            'inventory_unit', p.inventory_unit,
            'low_stock_threshold', p.low_stock_threshold
          )
          order by p.stock_quantity, p.name
        ),
        '[]'::jsonb
      )
      from public.products p
      where p.inventory_tracked
        and p.stock_quantity <= p.low_stock_threshold
    ),
    'pending_online_orders', (
      select count(*) from public.inventory_sales
      where source = 'online' and status = 'pending'
    )
  );
end;
$$;

drop function if exists public.record_inventory_purchase(uuid, integer, numeric, text);
drop function if exists public.record_in_person_sale(uuid, integer, text);
drop function if exists public.admin_inventory_summary();

revoke all on function public.refresh_inventory_average_cost(uuid) from public, anon, authenticated;
revoke all on function public.consume_inventory_lots(uuid, integer, uuid, uuid) from public, anon, authenticated;
revoke all on function public.reserve_pending_inventory_orders(uuid) from public, anon, authenticated;
revoke all on function public.restore_inventory_sale_item(uuid) from public, anon, authenticated;
revoke all on function public.record_inventory_purchase(uuid, numeric, integer, integer, date, text, text, text) from public, anon, authenticated;
revoke all on function public.count_inventory_purchase(uuid, integer) from public, anon, authenticated;
revoke all on function public.record_inventory_adjustment(uuid, integer, text, text) from public, anon, authenticated;
revoke all on function public.record_in_person_sale(jsonb, text) from public, anon, authenticated;
revoke all on function public.cancel_in_person_sale(uuid) from public, anon, authenticated;
revoke all on function public.create_inventory_sale_for_order() from public, anon, authenticated;
revoke all on function public.record_inventory_order_item() from public, anon, authenticated;
revoke all on function public.sync_inventory_order_status() from public, anon, authenticated;
revoke all on function public.admin_inventory_summary(date, date) from public, anon, authenticated;
grant execute on function public.record_inventory_purchase(uuid, numeric, integer, integer, date, text, text, text) to authenticated;
grant execute on function public.count_inventory_purchase(uuid, integer) to authenticated;
grant execute on function public.record_inventory_adjustment(uuid, integer, text, text) to authenticated;
grant execute on function public.record_in_person_sale(jsonb, text) to authenticated;
grant execute on function public.cancel_in_person_sale(uuid) to authenticated;
grant execute on function public.admin_inventory_summary(date, date) to authenticated;

do $$
declare
  v_table text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array array[
      'inventory_purchases',
      'inventory_sales',
      'inventory_sale_items',
      'inventory_adjustments',
      'inventory_movements'
    ] loop
      if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = v_table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end;
$$;
