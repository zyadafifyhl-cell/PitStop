-- Expose App commission separately. v_fees already sums App booking platform_fee_egp
-- plus stored pos_orders.pitstop_commission. Walk-in orders keep pitstop_commission = 0.
-- Existing platform_fee_egp values are not rewritten.

create or replace function public.shop_pos_analytics(
  p_shop_id text,
  p_from timestamptz,
  p_to timestamptz
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_walk_in numeric := 0;
  v_app numeric := 0;
  v_wash numeric := 0;
  v_accessories numeric := 0;
  v_materials numeric := 0;
  v_operating numeric := 0;
  v_payroll numeric := 0;
  v_commissions numeric := 0;
  v_fees numeric := 0;
  v_fees_due numeric := 0;
  v_unpaid numeric := 0;
  v_credits numeric := 0;
  v_remaining numeric := 0;
begin
  if not public.can_manage_shop(p_shop_id) and not public.is_platform_admin() then
    raise exception 'not authorized';
  end if;

  select coalesce(sum(
    case
      when coalesce(deposit_paid, 0) > 0 then deposit_paid
      when payment_status = 'paid' then coalesce(nullif(total_amount, 0), price)
      else 0
    end
  ), 0) into v_walk_in
  from public.pos_orders
  where shop_id = p_shop_id
    and source = 'walk_in'
    and status = 'completed'
    and created_at >= p_from and created_at < p_to;

  select coalesce(sum(
    case
      when coalesce(deposit_paid, 0) > 0 then deposit_paid
      when payment_status = 'paid' then coalesce(nullif(total_amount, 0), price)
      else 0
    end
  ), 0) into v_app
  from public.pos_orders
  where shop_id = p_shop_id
    and source = 'pitstop_app'
    and status = 'completed'
    and created_at >= p_from and created_at < p_to;

  v_app := v_app + coalesce((
    select sum(coalesce(final_amount_paid_egp, service_price_egp, total_price, 0))
    from public.bookings
    where shop_id = p_shop_id
      and booking_type = 'app'
      and status in ('done', 'confirmed', 'in_progress')
      and scheduled_at >= p_from and scheduled_at < p_to
      and (id is null or id not in (
        select booking_id from public.pos_orders
        where shop_id = p_shop_id and booking_id is not null
      ))
  ), 0);

  v_wash := v_walk_in + v_app;

  select coalesce(sum(i.subtotal), 0) into v_accessories
  from public.pos_order_items i
  join public.pos_orders o on o.id = i.order_id
  where o.shop_id = p_shop_id
    and o.status = 'completed'
    and o.created_at >= p_from and o.created_at < p_to;

  select coalesce(sum(amount), 0) into v_materials
  from public.shop_expenses
  where shop_id = p_shop_id
    and category = 'raw_materials'
    and coalesce(created_at, recorded_at) >= p_from
    and coalesce(created_at, recorded_at) < p_to;

  select coalesce(sum(amount), 0) into v_operating
  from public.shop_expenses
  where shop_id = p_shop_id
    and category in ('utilities', 'tea_food', 'maintenance', 'other')
    and coalesce(created_at, recorded_at) >= p_from
    and coalesce(created_at, recorded_at) < p_to;

  select coalesce(sum(amount), 0) into v_payroll
  from public.shop_expenses
  where shop_id = p_shop_id
    and category in ('staff_advance', 'staff_wage', 'labor_advance')
    and coalesce(created_at, recorded_at) >= p_from
    and coalesce(created_at, recorded_at) < p_to;

  v_payroll := v_payroll + coalesce((
    select sum(amount) from public.employee_payroll_records
    where shop_id = p_shop_id
      and type in ('daily_wage', 'monthly_salary', 'commission')
      and date >= p_from::date and date < p_to::date
  ), 0);

  v_commissions := coalesce((
    select sum(amount) from public.employee_payroll_records
    where shop_id = p_shop_id
      and type = 'commission'
      and date >= p_from::date and date < p_to::date
  ), 0);

  v_commissions := v_commissions + coalesce((
    select sum(coalesce(nullif(o.total_amount, 0), o.price) * coalesce(e.commission_rate, 0) / 100.0)
    from public.pos_orders o
    join public.branch_employees e on e.id = o.assigned_employee_id
    where o.shop_id = p_shop_id
      and o.status = 'completed'
      and o.created_at >= p_from and o.created_at < p_to
      and coalesce(e.commission_rate, 0) > 0
  ), 0);

  v_payroll := v_payroll + coalesce((
    select sum(coalesce(nullif(o.total_amount, 0), o.price) * coalesce(e.commission_rate, 0) / 100.0)
    from public.pos_orders o
    join public.branch_employees e on e.id = o.assigned_employee_id
    where o.shop_id = p_shop_id
      and o.status = 'completed'
      and o.created_at >= p_from and o.created_at < p_to
      and coalesce(e.commission_rate, 0) > 0
  ), 0);

  select coalesce(sum(platform_fee_egp), 0) into v_fees
  from public.bookings
  where shop_id = p_shop_id
    and booking_type = 'app'
    and status in ('done', 'confirmed', 'in_progress')
    and scheduled_at >= p_from and scheduled_at < p_to;

  v_fees := v_fees + coalesce((
    select sum(pitstop_commission) from public.pos_orders
    where shop_id = p_shop_id
      and status = 'completed'
      and created_at >= p_from and created_at < p_to
  ), 0);

  select coalesce(sum(pitstop_commission), 0) into v_fees_due
  from public.pos_orders
  where shop_id = p_shop_id
    and status = 'completed'
    and commission_settled = false
    and pitstop_commission > 0;

  v_fees_due := v_fees_due + coalesce((
    select sum(b.platform_fee_egp)
    from public.bookings b
    join public.shops s on s.id = b.shop_id
    where b.shop_id = p_shop_id
      and b.booking_type = 'app'
      and b.status in ('done', 'confirmed', 'in_progress')
      and b.scheduled_at > coalesce(s.platform_fee_last_settled_at, '1970-01-01'::timestamptz)
  ), 0);

  select coalesce(sum(remaining_balance), 0) into v_remaining
  from public.pos_orders
  where shop_id = p_shop_id
    and status = 'completed'
    and remaining_balance > 0;

  select coalesce(sum(coalesce(nullif(total_amount, 0), price)), 0) into v_unpaid
  from public.pos_orders
  where shop_id = p_shop_id
    and status = 'completed'
    and payment_status = 'unpaid'
    and coalesce(remaining_balance, 0) = 0;

  select coalesce(sum(amount_due), 0) into v_credits
  from public.customer_credits
  where shop_id = p_shop_id
    and status = 'pending';

  return jsonb_build_object(
    'totalSales', v_walk_in + v_app,
    'walkInSales', v_walk_in,
    'appBookingSales', v_app,
    'washRevenue', v_wash,
    'accessorySales', v_accessories,
    'operatingExpenses', v_materials + v_operating,
    'rawMaterials', v_materials,
    'operations', v_operating,
    'payroll', v_payroll,
    'employeeCommissions', v_commissions,
    'pitstopFees', v_fees,
    'appCommission', v_fees,
    'pitstopFeesDue', v_fees_due,
    'uncollected', v_remaining + v_unpaid + v_credits,
    'unpaidOrders', v_remaining + v_unpaid,
    'pendingCredits', v_credits,
    'netProfit', (v_walk_in + v_app) - (v_materials + v_operating) - v_payroll - v_fees
  );
end;
$$;

grant execute on function public.shop_pos_analytics(text, timestamptz, timestamptz) to authenticated;
