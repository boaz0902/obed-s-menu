alter table public.products
  add column if not exists stock_quantity integer not null default 0
    check (stock_quantity >= 0),
  add column if not exists inventory_tracked boolean not null default false;

revoke insert, update on public.products from authenticated;
revoke select on public.products from anon, authenticated;
grant select (
  id, category_id, slug, name, description, price, image_url, badge,
  sort_order, is_active, is_available, stock_quantity, inventory_tracked,
  created_at, updated_at
) on public.products to anon;
grant select (
  id, category_id, slug, name, description, price, image_url, badge,
  sort_order, is_active, is_available, stock_quantity, inventory_tracked,
  created_at, updated_at
) on public.products to authenticated;
grant insert (
  category_id, slug, name, description, price, image_url, badge,
  sort_order, is_active, is_available
) on public.products to authenticated;
grant update (
  category_id, slug, name, description, price, image_url, badge,
  sort_order, is_active, is_available
) on public.products to authenticated;

create table public.inventory_product_costs (
  product_id uuid primary key references public.products (id) on delete cascade,
  average_unit_cost numeric(10, 2) not null default 0 check (average_unit_cost >= 0),
  updated_at timestamptz not null default now()
);

create table public.inventory_purchases (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete restrict,
  quantity integer not null check (quantity between 1 and 100000),
  unit_cost numeric(10, 2) not null check (unit_cost >= 0),
  supplier text not null default '' check (length(supplier) <= 120),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index inventory_purchases_created_idx
  on public.inventory_purchases (created_at desc);

create table public.inventory_sales (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('online', 'in_person')),
  order_id uuid unique references public.orders (id) on delete restrict,
  customer_name text not null default '' check (length(customer_name) <= 120),
  status text not null check (status in ('pending', 'completed', 'cancelled')),
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  constraint inventory_sales_source_order_check check (
    (source = 'online' and order_id is not null)
    or (source = 'in_person' and order_id is null)
  )
);

create index inventory_sales_created_idx
  on public.inventory_sales (created_at desc);

create table public.inventory_sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.inventory_sales (id) on delete cascade,
  order_item_id uuid unique references public.order_items (id) on delete restrict,
  product_id uuid references public.products (id) on delete set null,
  product_name text not null,
  quantity integer not null check (quantity between 1 and 99),
  unit_price numeric(10, 2) not null check (unit_price >= 0),
  unit_cost numeric(10, 2) check (unit_cost is null or unit_cost >= 0),
  line_total numeric(12, 2) not null check (line_total = unit_price * quantity),
  stock_decremented boolean not null default false,
  created_at timestamptz not null default now()
);

create index inventory_sale_items_sale_idx
  on public.inventory_sale_items (sale_id);

alter table public.inventory_purchases enable row level security;
alter table public.inventory_sales enable row level security;
alter table public.inventory_sale_items enable row level security;
alter table public.inventory_product_costs enable row level security;

create policy "Admins can read product inventory costs"
  on public.inventory_product_costs for select to authenticated
  using ((select public.is_admin()));
create policy "Admins can read inventory purchases"
  on public.inventory_purchases for select to authenticated
  using ((select public.is_admin()));
create policy "Admins can read inventory sales"
  on public.inventory_sales for select to authenticated
  using ((select public.is_admin()));
create policy "Admins can read inventory sale items"
  on public.inventory_sale_items for select to authenticated
  using ((select public.is_admin()));

revoke all on public.inventory_product_costs, public.inventory_purchases, public.inventory_sales, public.inventory_sale_items
  from public, anon, authenticated;
grant select on public.inventory_product_costs, public.inventory_purchases, public.inventory_sales, public.inventory_sale_items
  to authenticated;

insert into public.inventory_sales (source, order_id, customer_name, status, created_at)
select
  'online',
  o.id,
  o.customer_name,
  case
    when o.status = 'completed' then 'completed'
    when o.status in ('cancelled', 'rejected') then 'cancelled'
    else 'pending'
  end,
  o.created_at
from public.orders o
on conflict (order_id) do nothing;

insert into public.inventory_sale_items (
  sale_id, order_item_id, product_id, product_name, quantity, unit_price, unit_cost, line_total
)
select
  s.id,
  oi.id,
  oi.product_id,
  oi.product_name,
  oi.quantity,
  oi.unit_price,
  null,
  oi.line_total
from public.order_items oi
join public.inventory_sales s on s.order_id = oi.order_id
on conflict (order_item_id) do nothing;

create function public.record_inventory_purchase(
  p_product_id uuid,
  p_quantity integer,
  p_unit_cost numeric,
  p_supplier text default ''
)
returns public.inventory_purchases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_cost public.inventory_product_costs%rowtype;
  v_purchase public.inventory_purchases%rowtype;
  v_new_quantity integer;
  v_total_quantity integer;
  v_new_average numeric(10, 2);
  v_pending_quantity bigint;
  v_has_cost boolean;
begin
  if not (select public.is_admin()) then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;
  if p_product_id is null
     or p_quantity is null
     or p_quantity not between 1 and 100000
     or p_unit_cost is null
     or p_unit_cost < 0
     or p_unit_cost > 99999999.99
     or p_unit_cost <> round(p_unit_cost, 2)
     or length(coalesce(p_supplier, '')) > 120 then
    raise exception using errcode = '22023', message = 'Enter a valid product, quantity, unit cost, and supplier.';
  end if;

  select * into v_product
  from public.products
  where id = p_product_id
  for update;
  if not found then
    raise exception using errcode = '22023', message = 'The selected product does not exist.';
  end if;

  select * into v_cost
  from public.inventory_product_costs
  where product_id = p_product_id
  for update;
  v_has_cost := found;

  select coalesce(sum(i.quantity), 0)
  into v_pending_quantity
  from public.inventory_sale_items i
  join public.inventory_sales s on s.id = i.sale_id
  where i.product_id = p_product_id
    and not i.stock_decremented
    and s.source = 'online'
    and s.status = 'pending';

  if v_product.stock_quantity::bigint + p_quantity > 2147483647 then
    raise exception using errcode = '22023', message = 'The resulting stock quantity is too large.';
  end if;
  v_total_quantity := v_product.stock_quantity + p_quantity;
  if v_pending_quantity > v_total_quantity then
    raise exception using errcode = '22023', message = 'This purchase is not enough to cover pending online orders for this product.';
  end if;
  v_new_quantity := v_total_quantity - v_pending_quantity;
  v_new_average := case
    when not v_product.inventory_tracked or v_product.stock_quantity = 0 or not v_has_cost then p_unit_cost
    else round(
      (v_product.stock_quantity * v_cost.average_unit_cost + p_quantity * p_unit_cost)
      / v_total_quantity,
      2
    )
  end;

  update public.products
  set inventory_tracked = true,
      stock_quantity = v_new_quantity
  where id = p_product_id;
  insert into public.inventory_product_costs (product_id, average_unit_cost)
  values (p_product_id, v_new_average)
  on conflict (product_id) do update
  set average_unit_cost = excluded.average_unit_cost,
      updated_at = now();

  update public.inventory_sale_items i
  set unit_cost = v_new_average,
      stock_decremented = true
  from public.inventory_sales s
  where i.sale_id = s.id
    and i.product_id = p_product_id
    and not i.stock_decremented
    and s.source = 'online'
    and s.status = 'pending';

  insert into public.inventory_purchases (product_id, quantity, unit_cost, supplier, created_by)
  values (p_product_id, p_quantity, p_unit_cost, coalesce(p_supplier, ''), (select auth.uid()))
  returning * into v_purchase;
  return v_purchase;
end;
$$;

create function public.record_in_person_sale(
  p_product_id uuid,
  p_quantity integer,
  p_customer_name text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_sale_id uuid;
  v_average_unit_cost numeric(10, 2);
begin
  if not (select public.is_admin()) then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;
  if p_product_id is null
     or p_quantity is null
     or p_quantity not between 1 and 99
     or length(coalesce(p_customer_name, '')) > 120 then
    raise exception using errcode = '22023', message = 'Enter a valid product, quantity, and customer name.';
  end if;

  select * into v_product
  from public.products
  where id = p_product_id
  for update;
  if not found or not v_product.inventory_tracked then
    raise exception using errcode = '22023', message = 'Record a stock purchase for this product before selling it.';
  end if;
  if v_product.stock_quantity < p_quantity then
    raise exception using errcode = '22023', message = 'There is not enough stock to record this sale.';
  end if;

  select average_unit_cost into v_average_unit_cost
  from public.inventory_product_costs
  where product_id = p_product_id;
  if not found then
    raise exception using errcode = '55000', message = 'The product purchase cost is missing.';
  end if;

  update public.products
  set stock_quantity = stock_quantity - p_quantity
  where id = p_product_id;

  insert into public.inventory_sales (source, customer_name, status)
  values ('in_person', coalesce(trim(p_customer_name), ''), 'completed')
  returning id into v_sale_id;
  insert into public.inventory_sale_items (
    sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total, stock_decremented
  )
  values (
    v_sale_id,
    v_product.id,
    v_product.name,
    p_quantity,
    v_product.price,
    v_average_unit_cost,
    v_product.price * p_quantity,
    true
  );
  return v_sale_id;
end;
$$;

create function public.cancel_in_person_sale(p_sale_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.inventory_sales%rowtype;
  v_item record;
  v_product public.products%rowtype;
  v_cost public.inventory_product_costs%rowtype;
  v_new_average numeric(10, 2);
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
    select product_id, quantity, unit_cost
    from public.inventory_sale_items
    where sale_id = p_sale_id and stock_decremented and product_id is not null
    order by product_id
  loop
    select * into v_product
    from public.products
    where id = v_item.product_id
    for update;
    select * into v_cost
    from public.inventory_product_costs
    where product_id = v_item.product_id
    for update;
    if not found then
      raise exception using errcode = '55000', message = 'The product purchase cost is missing.';
    end if;
    v_new_average := round(
      (v_product.stock_quantity * v_cost.average_unit_cost
        + v_item.quantity * coalesce(v_item.unit_cost, 0))
      / (v_product.stock_quantity + v_item.quantity),
      2
    );
    update public.products
    set stock_quantity = stock_quantity + v_item.quantity
    where id = v_item.product_id;
    update public.inventory_product_costs
    set average_unit_cost = v_new_average,
        updated_at = now()
    where inventory_product_costs.product_id = v_item.product_id;
  end loop;

  update public.inventory_sales
  set status = 'cancelled',
      cancelled_at = now()
  where id = p_sale_id;
  update public.inventory_sale_items
  set stock_decremented = false
  where sale_id = p_sale_id;
end;
$$;

create function public.create_inventory_sale_for_order()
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
    raise exception 'Could not update the product row lock in create_order_base.';
  end if;
  execute v_fixed_definition;
end;
$$;

create function public.record_inventory_order_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_sale_id uuid;
  v_average_unit_cost numeric(10, 2);
begin
  if new.product_id is null then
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
    select average_unit_cost into v_average_unit_cost
    from public.inventory_product_costs
    where product_id = new.product_id;
    if not found then
      raise exception using errcode = '55000', message = 'The product purchase cost is missing.';
    end if;
  end if;

  insert into public.inventory_sale_items (
    sale_id, order_item_id, product_id, product_name, quantity, unit_price, unit_cost, line_total, stock_decremented
  )
  values (
    v_sale_id,
    new.id,
    new.product_id,
    new.product_name,
    new.quantity,
    new.unit_price,
    v_average_unit_cost,
    new.line_total,
    v_product.inventory_tracked
  );
  return new;
end;
$$;

create trigger order_items_record_inventory
  after insert on public.order_items
  for each row execute function public.record_inventory_order_item();

create function public.sync_inventory_order_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.inventory_sales%rowtype;
  v_item record;
  v_product public.products%rowtype;
  v_cost public.inventory_product_costs%rowtype;
  v_new_average numeric(10, 2);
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
    set status = 'completed'
    where id = v_sale.id;
  elsif new.status in ('cancelled', 'rejected') then
    for v_item in
      select product_id, quantity, unit_cost
      from public.inventory_sale_items
      where sale_id = v_sale.id and stock_decremented and product_id is not null
      order by product_id
    loop
      select * into v_product
      from public.products
      where id = v_item.product_id
      for update;
      select * into v_cost
      from public.inventory_product_costs
      where product_id = v_item.product_id
      for update;
      if not found then
        raise exception using errcode = '55000', message = 'The product purchase cost is missing.';
      end if;
      v_new_average := round(
        (v_product.stock_quantity * v_cost.average_unit_cost
          + v_item.quantity * coalesce(v_item.unit_cost, 0))
        / (v_product.stock_quantity + v_item.quantity),
        2
      );
      update public.products
      set stock_quantity = stock_quantity + v_item.quantity
      where id = v_item.product_id;
      update public.inventory_product_costs
      set average_unit_cost = v_new_average,
          updated_at = now()
      where inventory_product_costs.product_id = v_item.product_id;
    end loop;
    update public.inventory_sale_items
    set stock_decremented = false
    where sale_id = v_sale.id;
    update public.inventory_sales
    set status = 'cancelled',
        cancelled_at = now()
    where id = v_sale.id;
  end if;

  return new;
end;
$$;

create trigger orders_sync_inventory_status
  before update of status on public.orders
  for each row execute function public.sync_inventory_order_status();

create function public.admin_inventory_summary()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.is_admin()) then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;

  return jsonb_build_object(
    'tracked_products', (
      select count(*) from public.products where inventory_tracked
    ),
    'units_in_stock', (
      select coalesce(sum(stock_quantity), 0) from public.products where inventory_tracked
    ),
    'completed_sales', (
      select coalesce(sum(i.line_total), 0)
      from public.inventory_sales s
      join public.inventory_sale_items i on i.sale_id = s.id
      where s.status = 'completed'
    ),
    'tracked_cost_of_goods', (
      select coalesce(sum(i.quantity * i.unit_cost), 0)
      from public.inventory_sales s
      join public.inventory_sale_items i on i.sale_id = s.id
      where s.status = 'completed' and i.unit_cost is not null
    ),
    'gross_profit', (
      select coalesce(sum(i.line_total - i.quantity * i.unit_cost), 0)
      from public.inventory_sales s
      join public.inventory_sale_items i on i.sale_id = s.id
      where s.status = 'completed' and i.unit_cost is not null
    ),
    'purchase_spend', (
      select coalesce(sum(quantity * unit_cost), 0) from public.inventory_purchases
    ),
    'pending_online_orders', (
      select count(*) from public.inventory_sales
      where source = 'online' and status = 'pending'
    )
  );
end;
$$;

revoke all on function public.record_inventory_purchase(uuid, integer, numeric, text) from public, anon, authenticated;
revoke all on function public.record_in_person_sale(uuid, integer, text) from public, anon, authenticated;
revoke all on function public.cancel_in_person_sale(uuid) from public, anon, authenticated;
revoke all on function public.create_inventory_sale_for_order() from public, anon, authenticated;
revoke all on function public.record_inventory_order_item() from public, anon, authenticated;
revoke all on function public.sync_inventory_order_status() from public, anon, authenticated;
revoke all on function public.admin_inventory_summary() from public, anon, authenticated;
grant execute on function public.record_inventory_purchase(uuid, integer, numeric, text) to authenticated;
grant execute on function public.record_in_person_sale(uuid, integer, text) to authenticated;
grant execute on function public.cancel_in_person_sale(uuid) to authenticated;
grant execute on function public.admin_inventory_summary() to authenticated;

do $$
declare
  v_table text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array array[
      'inventory_purchases',
      'inventory_sales',
      'inventory_sale_items'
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
