do $$
declare
  v_function_definition text;
  v_fixed_definition text;
begin
  v_function_definition := pg_get_functiondef(
    'public.create_order_with_location_legacy(jsonb,jsonb,date,time,text)'::regprocedure
  );
  v_fixed_definition := replace(
    v_function_definition,
    '-> (v_item.ordinality - 1)',
    '-> ((v_item.ordinality - 1)::integer)'
  );

  if v_fixed_definition = v_function_definition then
    raise exception 'Expected JSONB array index expression was not found in create_order_with_location_legacy.';
  end if;

  execute v_fixed_definition;
end;
$$;
