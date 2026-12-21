-- Cash walk-in payments still increase the drawer. Visa / online payments do not.

create or replace function public.pos_create_walk_in_order(
  p_shop_id text,
  p_service_id uuid,
  p_price numeric,
  p_car_type text,
  p_phone text default null,
  p_full_name text default '',
  p_license_plate text default null,
  p_employee_id uuid default null,
  p_notes text default null,
  p_items jsonb default '[]'::jsonb,
  p_booking_id uuid default null,
  p_payment_method text default 'cash',
  p_payment_status text default 'paid',
  p_deposit_paid numeric default 0,
  p_remaining_balance numeric default 0,
  p_car_chassis_number text default null,
  p_estimated_delivery_date timestamptz default null,
  p_workflow_stage text default 'ready_for_delivery'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_shift_id uuid;
  v_customer_id uuid;
  v_order_id uuid;
  v_item jsonb;
  v_product_id uuid;
  v_qty integer;
  v_unit numeric;
  v_subtotal numeric;
  v_stock integer;
  v_accessories numeric := 0;
  v_method text := coalesce(nullif(trim(p_payment_method), ''), 'cash');
  v_pay_status text := coalesce(nullif(trim(p_payment_status), ''), 'paid');
  v_deposit numeric := greatest(0, coalesce(p_deposit_paid, 0));
  v_remaining numeric := greatest(0, coalesce(p_remaining_balance, 0));
  v_total numeric := coalesce(p_price, 0);
  v_stage text := coalesce(nullif(trim(p_workflow_stage), ''), 'ready_for_delivery');
begin
  if not public.can_manage_shop(p_shop_id) and not public.is_platform_admin() then
    raise exception 'not authorized';
  end if;
  if v_method not in ('cash', 'instapay', 'credit') then
    v_method := 'cash';
  end if;
  if v_stage not in ('in_progress', 'curing_inspection', 'ready_for_delivery') then
    v_stage := 'ready_for_delivery';
  end if;
  if v_pay_status not in ('paid', 'unpaid') then
    v_pay_status := case when v_method = 'credit' or v_remaining > 0 then 'unpaid' else 'paid' end;
  end if;
  if v_method = 'credit' or v_remaining > 0 then
    v_pay_status := 'unpaid';
  end if;

  v_shift_id := public.pos_ensure_open_shift(p_shop_id, 0);
  v_customer_id := public.pos_upsert_customer(
    p_shop_id, p_phone, p_full_name, p_license_plate, p_car_type, p_notes, true
  );

  insert into public.pos_orders (
    shop_id, shift_id, customer_id, booking_id, source, service_id, car_type,
    price, assigned_employee_id, pitstop_commission, status,
    payment_status, payment_method, subtotal, tax, total_amount,
    deposit_paid, remaining_balance, car_chassis_number, estimated_delivery_date, workflow_stage
  ) values (
    p_shop_id, v_shift_id, v_customer_id, p_booking_id, 'walk_in', p_service_id,
    coalesce(nullif(trim(p_car_type), ''), 'sedan'),
    coalesce(p_price, 0),
    p_employee_id,
    0,
    'completed',
    v_pay_status,
    v_method,
    coalesce(p_price, 0),
    0,
    coalesce(p_price, 0),
    v_deposit,
    v_remaining,
    nullif(trim(p_car_chassis_number), ''),
    p_estimated_delivery_date,
    v_stage
  )
  returning id into v_order_id;

  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb))
  loop
    v_product_id := nullif(v_item->>'product_id', '')::uuid;
    v_qty := greatest(1, coalesce((v_item->>'quantity')::integer, 1));
    v_unit := coalesce((v_item->>'unit_price')::numeric, 0);
    v_subtotal := round(v_unit * v_qty, 2);

    if v_product_id is not null then
      select stock_quantity into v_stock
      from public.products
      where id = v_product_id and shop_id = p_shop_id
      for update;

      if v_stock is null then
        raise exception 'product not found';
      end if;
      if v_stock < v_qty then
        raise exception 'insufficient stock';
      end if;

      update public.products
      set
        stock_quantity = stock_quantity - v_qty,
        stock = coalesce(stock, stock_quantity) - v_qty,
        updated_at = now()
      where id = v_product_id;
    end if;

    insert into public.pos_order_items (order_id, product_id, quantity, unit_price, subtotal)
    values (v_order_id, v_product_id, v_qty, v_unit, v_subtotal);

    v_accessories := v_accessories + v_subtotal;
  end loop;

  v_total := coalesce(p_price, 0) + v_accessories;
  if v_remaining <= 0 and v_deposit > 0 and v_deposit < v_total then
    v_remaining := v_total - v_deposit;
  end if;
  if v_remaining > 0 then
    v_pay_status := 'unpaid';
  end if;

  update public.pos_orders
  set
    subtotal = v_total,
    total_amount = v_total,
    remaining_balance = v_remaining,
    payment_status = v_pay_status
  where id = v_order_id;

  if v_pay_status = 'unpaid' and v_customer_id is not null and v_remaining > 0 then
    insert into public.customer_credits (shop_id, customer_id, agency_name, amount_due, status)
    values (p_shop_id, v_customer_id, coalesce(nullif(trim(p_full_name), ''), p_phone), v_remaining, 'pending');
  elsif v_pay_status = 'unpaid' and v_customer_id is not null then
    insert into public.customer_credits (shop_id, customer_id, agency_name, amount_due, status)
    values (p_shop_id, v_customer_id, coalesce(nullif(trim(p_full_name), ''), p_phone), v_total, 'pending');
  end if;

  if v_method = 'cash' then
    if v_deposit > 0 then
      update public.pos_shifts
      set system_cash_expected = system_cash_expected + v_deposit
      where id = v_shift_id;
    elsif v_pay_status = 'paid' then
      update public.pos_shifts
      set system_cash_expected = system_cash_expected + v_total
      where id = v_shift_id;
    end if;
  end if;

  return v_order_id;
end;
$$;

grant execute on function public.pos_create_walk_in_order(text, uuid, numeric, text, text, text, text, uuid, text, jsonb, uuid, text, text, numeric, numeric, text, timestamptz, text) to authenticated;
