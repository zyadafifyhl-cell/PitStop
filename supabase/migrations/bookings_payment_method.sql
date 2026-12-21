-- App bookings store the same tender values as POS walk-ins.
-- Historical rows default to cash so existing totals stay defined.

alter table public.bookings
  add column if not exists payment_method text;

update public.bookings
set payment_method = 'cash'
where payment_method is null
   or btrim(payment_method) = '';

update public.bookings b
set payment_method = o.payment_method
from public.pos_orders o
where o.booking_id = b.id
  and o.payment_method in ('cash', 'instapay', 'credit');

alter table public.bookings
  alter column payment_method set default 'cash';

alter table public.bookings
  alter column payment_method set not null;

alter table public.bookings drop constraint if exists bookings_payment_method_check;
alter table public.bookings
  add constraint bookings_payment_method_check
  check (payment_method in ('cash', 'instapay', 'credit'));
