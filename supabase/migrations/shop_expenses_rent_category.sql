-- Allow rent as a shop expense category and subtract it from net profit.

alter table public.shop_expenses drop constraint if exists shop_expenses_category_check;
alter table public.shop_expenses
  add constraint shop_expenses_category_check
  check (category in (
    'raw_materials', 'utilities', 'labor_advance', 'staff_advance', 'staff_wage',
    'tea_food', 'maintenance', 'rent', 'other'
  ));
