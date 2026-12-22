-- Cash drawer counts app cash only after Complete Wash.
-- Safe to re-run: add completed_at when missing, and backfill done rows.

alter table public.bookings
  add column if not exists completed_at timestamptz;

update public.bookings
set completed_at = coalesce(updated_at, created_at, now())
where status = 'done'
  and completed_at is null;
