alter table public.orders
  add column delivery_latitude double precision,
  add column delivery_longitude double precision,
  add constraint orders_delivery_coordinates_check
    check (
      (delivery_latitude is null and delivery_longitude is null)
      or (
        delivery_latitude is not null
        and delivery_longitude is not null
        and
        delivery_latitude between -90 and 90
        and delivery_longitude between -180 and 180
      )
    );

alter function public.create_order(jsonb, jsonb, date, time, text)
  rename to create_order_with_location_legacy;
revoke all on function public.create_order_with_location_legacy(jsonb, jsonb, date, time, text)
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
  v_location jsonb;
  v_latitude double precision;
  v_longitude double precision;
  v_result jsonb;
  v_order_reference text;
begin
  v_location := p_customer -> 'delivery_location';
  if jsonb_typeof(v_location) is distinct from 'object'
     or jsonb_typeof(v_location -> 'latitude') is distinct from 'number'
     or jsonb_typeof(v_location -> 'longitude') is distinct from 'number' then
    raise exception using errcode = '22023', message = 'Choose a delivery location on the map.';
  end if;

  v_latitude := (v_location ->> 'latitude')::double precision;
  v_longitude := (v_location ->> 'longitude')::double precision;
  if v_latitude not between -90 and 90 or v_longitude not between -180 and 180 then
    raise exception using errcode = '22023', message = 'The selected map location is invalid.';
  end if;

  v_result := public.create_order_with_location_legacy(
    p_customer,
    p_items,
    p_delivery_date,
    p_delivery_time,
    p_order_notes
  );
  v_order_reference := v_result ->> 'order_reference';

  update public.orders
  set delivery_latitude = v_latitude,
      delivery_longitude = v_longitude
  where order_reference = v_order_reference;

  if not found then
    raise exception 'Could not save the selected delivery location for the order.';
  end if;

  return v_result;
end;
$$;

revoke all on function public.create_order(jsonb, jsonb, date, time, text)
  from public, anon, authenticated;
grant execute on function public.create_order(jsonb, jsonb, date, time, text)
  to anon, authenticated;
