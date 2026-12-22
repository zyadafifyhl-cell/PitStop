-- Per-bay slot locks: one row can close a single (slot_start, bay_index).
-- Legacy rows with bay_index null still close every bay, or blocked_bays of them.

alter table public.shop_slot_locks
  add column if not exists bay_index integer;

alter table public.shop_slot_locks
  drop constraint if exists shop_slot_locks_bay_index_check;

alter table public.shop_slot_locks
  add constraint shop_slot_locks_bay_index_check
  check (bay_index is null or bay_index >= 0);

alter table public.shop_slot_locks
  drop constraint if exists shop_slot_locks_branch_id_slot_start_key;

drop index if exists public.shop_slot_locks_branch_slot_bay_uidx;
create unique index shop_slot_locks_branch_slot_bay_uidx
  on public.shop_slot_locks (branch_id, slot_start, bay_index)
  where bay_index is not null;

drop index if exists public.shop_slot_locks_branch_slot_all_uidx;
create unique index shop_slot_locks_branch_slot_all_uidx
  on public.shop_slot_locks (branch_id, slot_start)
  where bay_index is null;

create or replace function public.peak_bay_load(
  p_branch_id uuid,
  p_start timestamptz,
  p_duration_minutes integer,
  p_exclude_booking_id uuid,
  p_total_bays integer,
  p_include_locks boolean
)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  with blocks as (
    select p_start + make_interval(mins => step) as block_start
    from generate_series(0, greatest(coalesce(p_duration_minutes, 30), 1) - 1, 30) as step
  ),
  loads as (
    select
      (
        select count(*)::int
        from public.bookings b
        where b.branch_id = p_branch_id
          and b.status not in ('cancelled', 'no_show', 'suspended_by_shop', 'done')
          and (p_exclude_booking_id is null or b.id <> p_exclude_booking_id)
          and b.scheduled_at < blocks.block_start + interval '30 minutes'
          and b.scheduled_at + make_interval(mins => greatest(coalesce(b.service_duration_minutes, 30), 1))
              > blocks.block_start
      )
      + case when p_include_locks then coalesce((
          select least(
            p_total_bays,
            case
              when exists (
                select 1
                from public.shop_slot_locks l
                where l.branch_id = p_branch_id
                  and l.bay_index is null
                  and l.blocked_bays is null
                  and l.slot_start < blocks.block_start + interval '30 minutes'
                  and l.slot_start + interval '30 minutes' > blocks.block_start
              ) then p_total_bays
              else coalesce((
                select count(distinct l.bay_index)::int
                from public.shop_slot_locks l
                where l.branch_id = p_branch_id
                  and l.bay_index is not null
                  and l.bay_index >= 0
                  and l.bay_index < p_total_bays
                  and l.slot_start < blocks.block_start + interval '30 minutes'
                  and l.slot_start + interval '30 minutes' > blocks.block_start
              ), 0)
              + coalesce((
                select sum(least(p_total_bays, l.blocked_bays))::int
                from public.shop_slot_locks l
                where l.branch_id = p_branch_id
                  and l.bay_index is null
                  and l.blocked_bays is not null
                  and l.slot_start < blocks.block_start + interval '30 minutes'
                  and l.slot_start + interval '30 minutes' > blocks.block_start
              ), 0)
            end
          )
        ), 0) else 0 end
      as load
    from blocks
  )
  select coalesce(max(load), 0)::int from loads;
$$;
