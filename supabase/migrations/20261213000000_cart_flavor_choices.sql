alter function public.create_order(jsonb, jsonb, date, time, text)
  rename to create_order_addon_legacy;
revoke all on function public.create_order_addon_legacy(jsonb, jsonb, date, time, text)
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
  v_item record;
  v_product_id uuid;
  v_included_addon_id uuid;
  v_available_count integer;
  v_extra_count integer;
  v_base_items jsonb;
  v_result jsonb;
  v_result_item jsonb;
  v_included_snapshot jsonb;
  v_extra_snapshots jsonb;
  v_final_items jsonb := '[]'::jsonb;
  v_order_id uuid;
  v_order_reference text;
begin
  if jsonb_typeof(p_items) is distinct from 'array'
     or jsonb_array_length(p_items) not between 1 and 50 then
    raise exception using errcode = '22023', message = 'Add between 1 and 50 menu items.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) as item(value)
    where jsonb_typeof(item.value) <> 'object'
       or jsonb_typeof(item.value -> 'product_id') is distinct from 'string'
       or coalesce(item.value ->> 'product_id', '')
          !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or jsonb_typeof(item.value -> 'quantity') is distinct from 'number'
       or (item.value ->> 'quantity')::numeric not between 1 and 99
       or (item.value ->> 'quantity')::numeric <> trunc((item.value ->> 'quantity')::numeric)
       or (
         item.value ? 'included_addon_id'
         and jsonb_typeof(item.value -> 'included_addon_id') not in ('string', 'null')
       )
       or (
         jsonb_typeof(item.value -> 'included_addon_id') = 'string'
         and coalesce(item.value ->> 'included_addon_id', '')
             !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       )
       or (
         item.value ? 'extra_addon_ids'
         and jsonb_typeof(item.value -> 'extra_addon_ids') is distinct from 'array'
       )
  ) then
    raise exception using errcode = '22023', message = 'One or more menu item choices are invalid.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) as item(value)
    cross join lateral jsonb_array_elements(coalesce(item.value -> 'extra_addon_ids', '[]'::jsonb)) as extra(value)
    where jsonb_typeof(extra.value) is distinct from 'string'
       or coalesce(extra.value #>> '{}', '')
          !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) then
    raise exception using errcode = '22023', message = 'One or more extra flavors are invalid.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) as item(value)
    cross join lateral jsonb_array_elements(coalesce(item.value -> 'extra_addon_ids', '[]'::jsonb)) as extra(value)
    group by item.value, extra.value
    having count(*) > 1
  ) then
    raise exception using errcode = '22023', message = 'A flavor cannot be added twice to the same item.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) as item(value)
    group by item.value ->> 'product_id'
    having sum((item.value ->> 'quantity')::integer) > 99
  ) then
    raise exception using errcode = '22023', message = 'The quantity for each menu item cannot exceed 99.';
  end if;

  for v_item in
    select value, ordinality
    from jsonb_array_elements(p_items) with ordinality as supplied(value, ordinality)
  loop
    v_product_id := (v_item.value ->> 'product_id')::uuid;
    v_included_addon_id := null;
    if jsonb_typeof(v_item.value -> 'included_addon_id') = 'string' then
      v_included_addon_id := (v_item.value ->> 'included_addon_id')::uuid;
    end if;

    select count(*)::integer
    into v_available_count
    from public.product_addons pa
    join public.addon_options a on a.id = pa.addon_id and a.is_active
    where pa.product_id = v_product_id;

    if v_available_count > 0 and v_included_addon_id is null then
      raise exception using errcode = '22023', message = 'Choose one included flavor for each menu item.';
    end if;

    if v_included_addon_id is not null and not exists (
      select 1
      from public.product_addons pa
      join public.addon_options a on a.id = pa.addon_id and a.is_active
      where pa.product_id = v_product_id
        and pa.addon_id = v_included_addon_id
    ) then
      raise exception using errcode = '22023', message = 'The included flavor is not available for this menu item.';
    end if;

    select count(*)::integer
    into v_extra_count
    from jsonb_array_elements(coalesce(v_item.value -> 'extra_addon_ids', '[]'::jsonb)) as extra(value)
    join public.product_addons pa
      on pa.product_id = v_product_id
     and pa.addon_id = (extra.value #>> '{}')::uuid
    join public.addon_options a on a.id = pa.addon_id and a.is_active
    where v_included_addon_id is null or pa.addon_id <> v_included_addon_id;

    if v_extra_count <> jsonb_array_length(coalesce(v_item.value -> 'extra_addon_ids', '[]'::jsonb)) then
      raise exception using errcode = '22023', message = 'An extra flavor is unavailable or already selected as the included flavor.';
    end if;
  end loop;

  select jsonb_agg(
    jsonb_build_object(
      'product_id', item.value ->> 'product_id',
      'quantity', (item.value ->> 'quantity')::integer,
      'addon_ids', coalesce(item.value -> 'extra_addon_ids', '[]'::jsonb)
    )
    order by item.ordinality
  )
  into v_base_items
  from jsonb_array_elements(p_items) with ordinality as item(value, ordinality);

  v_result := public.create_order_addon_legacy(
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

  for v_item in
    select value, ordinality
    from jsonb_array_elements(p_items) with ordinality as supplied(value, ordinality)
  loop
    v_product_id := (v_item.value ->> 'product_id')::uuid;
    v_included_addon_id := null;
    if jsonb_typeof(v_item.value -> 'included_addon_id') = 'string' then
      v_included_addon_id := (v_item.value ->> 'included_addon_id')::uuid;
    end if;

    v_result_item := v_result -> 'items' -> (v_item.ordinality - 1);
    select coalesce(
      jsonb_agg(
        extra.value || jsonb_build_object(
          'included', false,
          'extra_price', (extra.value ->> 'price')::numeric
        )
        order by extra.ordinality
      ),
      '[]'::jsonb
    )
    into v_extra_snapshots
    from jsonb_array_elements(coalesce(v_result_item -> 'addons', '[]'::jsonb))
      with ordinality as extra(value, ordinality);

    v_included_snapshot := null;
    if v_included_addon_id is not null then
      select jsonb_build_object(
        'id', a.id,
        'name', a.name,
        'price', 0,
        'extra_price', a.price,
        'included', true
      )
      into v_included_snapshot
      from public.addon_options a
      where a.id = v_included_addon_id;
    end if;

    v_result_item := v_result_item || jsonb_build_object(
      'addons',
      case
        when v_included_snapshot is null then v_extra_snapshots
        else jsonb_build_array(v_included_snapshot) || v_extra_snapshots
      end
    );
    v_final_items := v_final_items || jsonb_build_array(v_result_item);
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
  from jsonb_array_elements(v_final_items) as item(value);

  return v_result || jsonb_build_object('items', v_final_items);
end;
$$;

revoke all on function public.create_order(jsonb, jsonb, date, time, text)
  from public, anon, authenticated;
grant execute on function public.create_order(jsonb, jsonb, date, time, text)
  to anon, authenticated;
