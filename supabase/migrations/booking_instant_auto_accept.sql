-- Instant auto-accept: customers may insert confirmed bookings.
-- Capacity is still enforced by trg_enforce_booking_bay_capacity under a branch lock.

alter table public.bookings
  alter column status set default 'confirmed';

update public.bookings
set status = 'confirmed'
where status = 'pending'
  and scheduled_at >= now() - interval '1 day';

drop policy if exists "Customers and shop staff can create bookings" on public.bookings;
create policy "Customers and shop staff can create bookings"
  on public.bookings
  for insert
  with check (
    public.can_manage_shop(shop_id)
    or (
      auth.uid() is not null
      and customer_id = auth.uid()
      and status = 'confirmed'::public.booking_status
      and booking_type::text = 'app'
    )
  );

create or replace function public.enforce_booking_bay_capacity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bays integer;
  v_duration integer;
  v_count integer;
  v_check_locks boolean;
begin
  if new.branch_id is null then
    return new;
  end if;

  if new.status in ('cancelled', 'no_show', 'suspended_by_shop', 'done') then
    return new;
  end if;

  -- Serialize inserts/updates for this branch so two customers cannot take the last bay.
  perform pg_advisory_xact_lock(hashtext('bay:' || new.branch_id::text));

  select coalesce(total_bays, 3)
  into v_bays
  from public.shop_branches
  where id = new.branch_id;

  if v_bays is null then
    return new;
  end if;

  v_check_locks :=
    coalesce(new.booking_type::text, 'app') <> 'walk_in'
    and (tg_op = 'INSERT' or new.scheduled_at is distinct from old.scheduled_at);

  v_duration := greatest(coalesce(new.service_duration_minutes, 30), 1);
  v_count := public.peak_bay_load(
    new.branch_id,
    new.scheduled_at,
    v_duration,
    case when tg_op = 'UPDATE' then new.id else null end,
    v_bays,
    v_check_locks
  );

  if v_count >= v_bays then
    raise exception 'SLOT_FULL'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_booking_bay_capacity on public.bookings;
create trigger trg_enforce_booking_bay_capacity
  before insert or update of scheduled_at, status, branch_id, service_duration_minutes
  on public.bookings
  for each row
  execute function public.enforce_booking_bay_capacity();

-- Customer slot grids must see every occupying booking, including walk-ins,
-- plus shop-locked bays. peak_bay_load is security definer so RLS cannot hide rows.
create or replace function public.check_slot_availability(
  p_branch_id uuid,
  p_target_time timestamptz,
  p_duration_minutes integer default 30
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_bays integer;
  v_duration integer;
  v_count integer;
  v_remaining integer;
begin
  select coalesce(total_bays, 3)
  into v_bays
  from public.shop_branches
  where id = p_branch_id
    and is_active = true;

  if v_bays is null then
    return jsonb_build_object(
      'is_available', false,
      'remaining_bays', 0,
      'total_bays', 0,
      'occupied_bays', 0
    );
  end if;

  v_duration := greatest(coalesce(p_duration_minutes, 30), 1);
  v_count := public.peak_bay_load(p_branch_id, p_target_time, v_duration, null, v_bays, true);
  v_remaining := greatest(v_bays - v_count, 0);

  return jsonb_build_object(
    'is_available', v_remaining > 0,
    'remaining_bays', v_remaining,
    'total_bays', v_bays,
    'occupied_bays', least(v_count, v_bays)
  );
end;
$$;

revoke all on function public.check_slot_availability(uuid, timestamptz, integer) from public;
grant execute on function public.check_slot_availability(uuid, timestamptz, integer) to anon, authenticated;
