insert into public.categories (name, slug, note, image_url, sort_order)
values
  ('French Fries', 'french-fries', 'Crispy little comforts', 'https://images.unsplash.com/photo-1573080496219-bb080dd4f877?auto=format&fit=crop&w=900&q=85', 0),
  ('Shomai', 'shomai', 'Steamed & satisfying', 'https://images.unsplash.com/photo-1563245372-f21724e3856d?auto=format&fit=crop&w=900&q=85', 1),
  ('Fish Flat', 'fish-flat', 'Golden by the bite', 'https://images.unsplash.com/photo-1580476262798-bddd9f4b7369?auto=format&fit=crop&w=900&q=85', 2),
  ('Kikiam', 'kikiam', 'A street-food classic', 'https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=900&q=85', 3)
on conflict (slug) do nothing;

insert into public.products (
  category_id, slug, name, description, price, image_url, badge, sort_order
)
select c.id, seed.slug, seed.name, seed.description, seed.price, seed.image_url, seed.badge, seed.sort_order
from (
  values
    ('french-fries', 'golden-fries', 'Golden Hour Fries', 'Crispy-cut potatoes, sea salt, house seasoning.', 89::numeric, 'https://images.unsplash.com/photo-1573080496219-bb080dd4f877?auto=format&fit=crop&w=900&q=85', 'Bestseller', 0),
    ('shomai', 'shomai-classic', 'Classic Shomai', 'Steamed to order, with our signature chili garlic.', 75::numeric, 'https://images.unsplash.com/photo-1563245372-f21724e3856d?auto=format&fit=crop&w=900&q=85', 'House favorite', 1),
    ('fish-flat', 'fish-flat', 'Crispy Fish Flat', 'Golden, flaky, and made for that first crunch.', 65::numeric, 'https://images.unsplash.com/photo-1580476262798-bddd9f4b7369?auto=format&fit=crop&w=900&q=85', null, 2),
    ('kikiam', 'kikiam-bites', 'Kikiam Bites', 'A familiar street-food favorite, freshly fried.', 55::numeric, 'https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=900&q=85', null, 3)
) as seed(category_slug, slug, name, description, price, image_url, badge, sort_order)
join public.categories c on c.slug = seed.category_slug
on conflict (slug) do nothing;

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
  v_settings public.business_settings%rowtype;
  v_order_id uuid;
  v_order_reference text;
  v_tracking_token text;
  v_scheduled_at timestamptz;
  v_subtotal numeric(12, 2);
  v_delivery_fee numeric(10, 2);
  v_total numeric(12, 2);
  v_item_count integer;
  v_matched_count integer;
  v_order_items jsonb;
begin
  if jsonb_typeof(p_customer) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'Customer details are required.';
  end if;
  if length(trim(coalesce(p_customer ->> 'full_name', ''))) not between 2 and 120 then
    raise exception using errcode = '22023', message = 'Enter a valid customer name.';
  end if;
  if length(trim(coalesce(p_customer ->> 'mobile', ''))) > 32
     or regexp_replace(coalesce(p_customer ->> 'mobile', ''), '[[:space:]()-]', '', 'g')
        !~ '^(09[0-9]{9}|\+639[0-9]{9})$' then
    raise exception using errcode = '22023', message = 'Enter a valid Philippine mobile number.';
  end if;
  if length(trim(coalesce(p_customer ->> 'address', ''))) not between 2 and 300 then
    raise exception using errcode = '22023', message = 'Enter a delivery address.';
  end if;
  if length(trim(coalesce(p_customer ->> 'purok_landmark', ''))) not between 2 and 200 then
    raise exception using errcode = '22023', message = 'Enter a purok or nearby landmark.';
  end if;
  if length(coalesce(p_order_notes, '')) > 500 then
    raise exception using errcode = '22023', message = 'Order notes must be 500 characters or fewer.';
  end if;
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
  ) then
    raise exception using errcode = '22023', message = 'One or more menu item identifiers are invalid.';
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
    select (item.value ->> 'product_id')::uuid
    from jsonb_array_elements(p_items) as item(value)
    group by (item.value ->> 'product_id')::uuid
    having count(*) > 1
  ) then
    raise exception using errcode = '22023', message = 'Remove duplicate menu lines and try again.';
  end if;
  if p_delivery_date is null or p_delivery_time is null then
    raise exception using errcode = '22023', message = 'Choose a delivery date and time.';
  end if;

  select * into v_settings
  from public.business_settings
  where id = true
  for share;
  if not found then
    raise exception using errcode = '55000', message = 'Business settings are not configured.';
  end if;
  if not v_settings.is_available then
    raise exception using errcode = '55000', message = 'Online ordering is temporarily unavailable.';
  end if;
  if not (extract(dow from p_delivery_date)::smallint = any(v_settings.operating_days)) then
    raise exception using errcode = '22023', message = 'The selected date is not an operating day.';
  end if;
  if p_delivery_time < v_settings.opening_time
     or p_delivery_time + make_interval(mins => v_settings.slot_interval_minutes) > v_settings.closing_time
     or mod(
       extract(epoch from (p_delivery_time - v_settings.opening_time))::integer,
       v_settings.slot_interval_minutes * 60
     ) <> 0 then
    raise exception using errcode = '22023', message = 'The selected delivery time is outside an available window.';
  end if;

  v_scheduled_at := (p_delivery_date + p_delivery_time) at time zone v_settings.timezone;
  if v_scheduled_at < date_trunc('minute', now()) then
    raise exception using errcode = '22023', message = 'The selected delivery time has already passed.';
  end if;

  perform p.id
  from public.products p
  where p.id in (
    select (item.value ->> 'product_id')::uuid
    from jsonb_array_elements(p_items) as item(value)
  )
  for share;

  select
    count(*)::integer,
    coalesce(sum(p.price * requested.quantity), 0)::numeric(12, 2),
    jsonb_agg(
      jsonb_build_object(
        'product_id', p.id,
        'product_name', p.name,
        'product_image_url', p.image_url,
        'unit_price', p.price,
        'quantity', requested.quantity,
        'line_total', p.price * requested.quantity
      )
      order by p.sort_order, p.name
    )
  into v_matched_count, v_subtotal, v_order_items
  from (
    select
      (item.value ->> 'product_id')::uuid as product_id,
      (item.value ->> 'quantity')::integer as quantity
    from jsonb_array_elements(p_items) as item(value)
  ) as requested
  join public.products p on p.id = requested.product_id and p.is_active
  join public.categories c on c.id = p.category_id and c.is_active;

  v_item_count := jsonb_array_length(p_items);
  if v_matched_count <> v_item_count then
    raise exception using errcode = '22023', message = 'One or more selected menu items are no longer available.';
  end if;

  v_delivery_fee := case
    when v_settings.free_delivery_threshold is not null
      and v_subtotal >= v_settings.free_delivery_threshold then 0
    else v_settings.delivery_fee
  end;
  v_total := v_subtotal + v_delivery_fee;
  v_tracking_token := encode(extensions.gen_random_bytes(32), 'hex');

  loop
    v_order_reference :=
      'OB-' ||
      to_char(now() at time zone v_settings.timezone, 'YYYYMMDD') ||
      '-' ||
      upper(substr(encode(extensions.gen_random_bytes(6), 'hex'), 1, 12));
    exit when not exists (
      select 1 from public.orders where order_reference = v_order_reference
    );
  end loop;

  insert into public.orders (
    order_reference,
    customer_id,
    customer_name,
    customer_mobile,
    delivery_address,
    purok_landmark,
    order_notes,
    delivery_date,
    delivery_time,
    slot_interval_minutes,
    timezone,
    scheduled_at,
    subtotal,
    delivery_fee,
    discount,
    total,
    tracking_token_hash
  )
  values (
    v_order_reference,
    (select auth.uid()),
    trim(p_customer ->> 'full_name'),
    trim(p_customer ->> 'mobile'),
    trim(p_customer ->> 'address'),
    trim(p_customer ->> 'purok_landmark'),
    trim(coalesce(p_order_notes, '')),
    p_delivery_date,
    p_delivery_time,
    v_settings.slot_interval_minutes,
    v_settings.timezone,
    v_scheduled_at,
    v_subtotal,
    v_delivery_fee,
    0,
    v_total,
    encode(extensions.digest(v_tracking_token, 'sha256'), 'hex')
  )
  returning id into v_order_id;

  insert into public.order_items (
    order_id, product_id, product_name, product_image_url, unit_price, quantity, line_total
  )
  select
    v_order_id,
    (item.value ->> 'product_id')::uuid,
    item.value ->> 'product_name',
    item.value ->> 'product_image_url',
    (item.value ->> 'unit_price')::numeric,
    (item.value ->> 'quantity')::integer,
    (item.value ->> 'line_total')::numeric
  from jsonb_array_elements(v_order_items) as item(value);

  insert into public.notifications (order_id, event_type, message, payload)
  values (
    v_order_id,
    'incoming_order',
    'New order ' || v_order_reference,
    jsonb_build_object(
      'order_reference', v_order_reference,
      'status', 'pending',
      'scheduled_at', v_scheduled_at
    )
  );

  return jsonb_build_object(
    'order_reference', v_order_reference,
    'tracking_token', v_tracking_token,
    'status', 'pending',
    'delivery_date', p_delivery_date,
    'delivery_time', p_delivery_time,
    'slot_interval_minutes', v_settings.slot_interval_minutes,
    'timezone', v_settings.timezone,
    'subtotal', v_subtotal,
    'delivery_fee', v_delivery_fee,
    'discount', 0,
    'total', v_total,
    'payment_method', 'Cash on Delivery',
    'items', v_order_items
  );
end;
$$;

create function public.track_order(p_order_reference text, p_tracking_token text)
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
      'line_total', line_total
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

revoke all on function public.create_order(jsonb, jsonb, date, time, text) from public, anon, authenticated;
revoke all on function public.track_order(text, text) from public, anon, authenticated;
grant execute on function public.create_order(jsonb, jsonb, date, time, text) to anon, authenticated;
grant execute on function public.track_order(text, text) to anon, authenticated;
