/** Car-wash POS queries and RPCs. */
import { isCashPaymentMethod, tenderFromPaymentMethod } from '@/lib/booking/paymentMethod';
import type { Booking } from '@/lib/booking/types';
import { emitDataChange } from '@/lib/data/dataChanges';
import {
    DEMO_SHOP_ANALYTICS,
    EMPTY_SHOP_ANALYTICS,
    type FinanceActivityRow,
    type FinanceCardId,
    type FinanceDetailLine,
    type FinanceReceivableRow,
    type FinanceTrendPoint,
    type PayrollRecordType,
    type PeakHourBucket,
    type PeakWeekdayBucket,
    type PosJobOrder,
    type PosOrderItemInput,
    type PosPaymentMethod,
    type PosShift,
    type PosWorkflowStage,
    type ShopAnalytics,
    type ShopAnalyticsTimeframe,
    type ShopExpenseCategory,
    type ShopFinancials,
    type ShopPosCustomer
} from '@/lib/posTypes';
import { getSupabase } from '@/lib/supabase/client';
import { toTitleCaseLabel, toTitleCaseLabelTrimmed } from '@/lib/text/titleCaseLabel';
import type { DbBranchEmployee } from '@/lib/supabase/database.types';

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function mapCustomer(row: Record<string, unknown>): ShopPosCustomer {
  return {
    id: String(row.id),
    shopId: String(row.shop_id),
    phone: String(row.phone ?? ''),
    fullName: toTitleCaseLabel(String(row.full_name ?? '')),
    licensePlate: row.license_plate ? String(row.license_plate) : undefined,
    carType: toTitleCaseLabel(String(row.car_type ?? '')),
    totalVisits: num(row.total_visits),
    lastVisitAt: row.last_visit_at ? String(row.last_visit_at) : undefined,
    notes: row.notes ? String(row.notes) : undefined,
  };
}

function mapShift(row: Record<string, unknown>): PosShift {
  return {
    id: String(row.id),
    shopId: String(row.shop_id),
    openedAt: String(row.opened_at),
    closedAt: row.closed_at ? String(row.closed_at) : undefined,
    openedBy: row.opened_by ? String(row.opened_by) : undefined,
    closedBy: row.closed_by ? String(row.closed_by) : undefined,
    openingCashFloat: num(row.opening_cash_float),
    systemCashExpected: num(row.system_cash_expected),
    actualCashCounted: row.actual_cash_counted == null ? undefined : num(row.actual_cash_counted),
    cashDifference: num(row.cash_difference),
    status: row.status === 'closed' ? 'closed' : 'open',
  };
}

export async function lookupShopCustomer(shopId: string, phone: string): Promise<ShopPosCustomer | null> {
  const supabase = getSupabase();
  if (!supabase || !phone.trim()) return null;
  const { data } = await supabase.rpc('pos_normalize_phone', { p_phone: phone.trim() });
  const normalized = typeof data === 'string' ? data : phone.trim();
  const { data: row } = await supabase
    .from('customers')
    .select('*')
    .eq('shop_id', shopId)
    .eq('phone', normalized)
    .maybeSingle();
  return row ? mapCustomer(row as Record<string, unknown>) : null;
}

export async function listShopCustomers(shopId: string, query?: string): Promise<ShopPosCustomer[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  let request = supabase.from('customers').select('*').eq('shop_id', shopId).order('last_visit_at', { ascending: false, nullsFirst: false });
  const q = query?.trim().replace(/[%_\\,()]/g, '');
  if (q) {
    request = request.or(`phone.ilike.%${q}%,full_name.ilike.%${q}%,car_type.ilike.%${q}%`);
  }
  const { data, error } = await request.limit(80);
  if (error || !data) return [];
  return (data as Record<string, unknown>[]).map(mapCustomer);
}

export async function getLatestPosShift(shopId: string): Promise<PosShift | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data } = await supabase
    .from('pos_shifts')
    .select('*')
    .eq('shop_id', shopId)
    .order('opened_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ? mapShift(data as Record<string, unknown>) : null;
}

export async function getOpenPosShift(shopId: string): Promise<PosShift | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('pos_shifts')
    .select('*')
    .eq('shop_id', shopId)
    .eq('status', 'open')
    .order('opened_at', { ascending: false })
    .limit(1);
  if (error || !data?.[0]) return null;
  return mapShift(data[0] as Record<string, unknown>);
}

export async function ensureOpenPosShift(shopId: string, openingFloat = 0): Promise<string | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('pos_ensure_open_shift', {
    p_shop_id: shopId,
    p_opening_float: openingFloat,
  });
  if (error) throw error;
  return typeof data === 'string' ? data : null;
}

export async function startPosShift(shopId: string, openingFloat = 0): Promise<PosShift> {
  const existing = await getOpenPosShift(shopId);
  if (existing) return existing;
  await ensureOpenPosShift(shopId, openingFloat);
  const opened = await getOpenPosShift(shopId);
  if (!opened) throw new Error('Could not start shift');
  emitDataChange('finance');
  return opened;
}

export async function closePosShift(
  shiftId: string,
  actualCash: number,
  expectedCash?: number,
): Promise<PosShift> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase is not configured');
  if (expectedCash != null && Number.isFinite(expectedCash)) {
    const { error: expectedError } = await supabase
      .from('pos_shifts')
      .update({ system_cash_expected: expectedCash })
      .eq('id', shiftId)
      .eq('status', 'open');
    if (expectedError) throw expectedError;
  }
  const { data, error } = await supabase.rpc('pos_close_shift', {
    p_shift_id: shiftId,
    p_actual_cash: actualCash,
  });
  if (error || !data) throw error ?? new Error('Could not close shift');
  emitDataChange('finance');
  return mapShift(data as Record<string, unknown>);
}

export async function createWalkInPosOrder(input: {
  shopId: string;
  serviceId: string;
  price: number;
  carType: string;
  phone?: string;
  fullName?: string;
  licensePlate?: string;
  employeeId?: string;
  notes?: string;
  items?: PosOrderItemInput[];
  bookingId?: string;
  depositPaid?: number;
  remainingBalance?: number;
  carChassisNumber?: string;
  estimatedDeliveryDate?: string;
  workflowStage?: PosWorkflowStage;
  paymentMethod?: PosPaymentMethod;
}): Promise<string> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase is not configured');
  const rpcPayload = {
    p_shop_id: input.shopId,
    p_service_id: input.serviceId,
    p_price: input.price,
    p_car_type: toTitleCaseLabelTrimmed(input.carType) || input.carType,
    p_phone: input.phone ?? null,
    p_full_name: toTitleCaseLabelTrimmed(input.fullName) || '',
    p_license_plate: input.licensePlate ?? null,
    p_employee_id: input.employeeId ?? null,
    p_notes: input.notes ?? null,
    p_items: (input.items ?? []).map((item) => ({
      product_id: item.productId,
      quantity: item.quantity,
      unit_price: item.unitPrice,
    })),
    p_booking_id: input.bookingId ?? null,
    p_payment_status: (input.remainingBalance ?? 0) > 0 ? 'unpaid' : 'paid',
    p_payment_method: input.paymentMethod ?? 'cash',
  };
  let { data, error } = await supabase.rpc('pos_create_walk_in_order', rpcPayload);
  if (error && (error.code === 'PGRST202' || String(error.message ?? '').includes('p_payment_method'))) {
    const { p_payment_method: _paymentMethod, ...withoutMethod } = rpcPayload;
    ({ data, error } = await supabase.rpc('pos_create_walk_in_order', withoutMethod));
  }
  if (error && (error.code === 'PGRST202' || String(error.message ?? '').includes('p_payment_status'))) {
    const { p_payment_status: _paymentStatus, p_payment_method: _method, ...legacyPayload } = rpcPayload;
    ({ data, error } = await supabase.rpc('pos_create_walk_in_order', legacyPayload));
  }
  if (error || typeof data !== 'string') {
    throw error ?? new Error('Could not create POS order');
  }
  const remaining = Math.max(0, input.remainingBalance ?? 0);
  const deposit = Math.max(0, input.depositPaid ?? 0);
  if (deposit > 0 || remaining > 0 || input.carChassisNumber || input.estimatedDeliveryDate || input.workflowStage) {
    await supabase.rpc('pos_apply_detailing_fields', {
      p_order_id: data,
      p_deposit_paid: deposit,
      p_remaining_balance: remaining,
      p_car_chassis_number: input.carChassisNumber ?? null,
      p_estimated_delivery_date: input.estimatedDeliveryDate ?? null,
      p_workflow_stage: input.workflowStage ?? (remaining > 0 ? 'in_progress' : 'ready_for_delivery'),
    });
  }
  emitDataChange('finance');
  return data;
}

export async function listPosJobOrders(shopId: string): Promise<PosJobOrder[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('pos_orders')
    .select('id, shop_id, car_type, price, total_amount, deposit_paid, remaining_balance, car_chassis_number, estimated_delivery_date, workflow_stage, created_at, notes, customers(full_name, phone)')
    .eq('shop_id', shopId)
    .neq('status', 'cancelled')
    .order('created_at', { ascending: false })
    .limit(80);
  if (error) {
    console.warn('listPosJobOrders', error.message);
    return [];
  }
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => {
    const customer = row.customers as { full_name?: string; phone?: string } | { full_name?: string; phone?: string }[] | null;
    const profile = Array.isArray(customer) ? customer[0] : customer;
    const stage = String(row.workflow_stage ?? 'ready_for_delivery');
    return {
      id: String(row.id),
      shopId: String(row.shop_id),
      carType: toTitleCaseLabel(String(row.car_type ?? '')),
      price: num(row.total_amount) || num(row.price),
      depositPaid: num(row.deposit_paid),
      remainingBalance: num(row.remaining_balance),
      carChassisNumber: row.car_chassis_number ? String(row.car_chassis_number) : undefined,
      estimatedDeliveryDate: row.estimated_delivery_date ? String(row.estimated_delivery_date) : undefined,
      workflowStage:
        stage === 'curing_inspection' || stage === 'in_progress' || stage === 'ready_for_delivery'
          ? stage
          : 'ready_for_delivery',
      createdAt: String(row.created_at),
      notes: row.notes ? String(row.notes) : undefined,
      customerName: profile?.full_name ? toTitleCaseLabel(profile.full_name) : profile?.full_name,
      customerPhone: profile?.phone,
    };
  });
}

export async function updatePosOrderWorkflow(orderId: string, stage: PosWorkflowStage): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase is not configured');
  const { error } = await supabase.rpc('pos_update_order_workflow', {
    p_order_id: orderId,
    p_workflow_stage: stage,
  });
  if (error) throw error;
  emitDataChange('finance', 'orders');
}

export async function logShopExpense(input: {
  shopId: string;
  category: ShopExpenseCategory;
  itemName: string;
  amount: number;
  notes?: string;
  deductCash?: boolean;
}): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase is not configured');
  const { error } = await supabase.rpc('pos_log_expense', {
    p_shop_id: input.shopId,
    p_category: input.category,
    p_item_name: input.itemName,
    p_amount: input.amount,
    p_notes: input.notes ?? null,
    p_deduct_cash: input.deductCash ?? true,
  });
  if (error) throw error;
  emitDataChange('finance');
}

export async function deleteShopExpense(expenseId: string): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase is not configured');
  const { error } = await supabase.from('shop_expenses').delete().eq('id', expenseId);
  if (error) throw error;
  emitDataChange('finance');
}

export async function logEmployeePayroll(input: {
  shopId: string;
  employeeId: string;
  type: PayrollRecordType;
  amount: number;
  notes?: string;
}): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase is not configured');
  const { error } = await supabase.from('employee_payroll_records').insert({
    shop_id: input.shopId,
    employee_id: input.employeeId,
    type: input.type,
    amount: input.amount,
    notes: input.notes ?? null,
  });
  if (error) throw error;
  if (input.type === 'advance_deduction') {
    await logShopExpense({
      shopId: input.shopId,
      category: 'labor_advance',
      itemName: input.notes?.trim() || 'Employee cash advance',
      amount: input.amount,
      notes: input.notes,
      deductCash: true,
    });
  } else if (input.type === 'daily_wage' || input.type === 'monthly_salary') {
    await deductOpenShiftCash(input.shopId, input.amount);
  }
  emitDataChange('finance');
}

async function deductOpenShiftCash(shopId: string, amount: number) {
  const supabase = getSupabase();
  if (!supabase || !(amount > 0)) return;
  const shift = await getOpenPosShift(shopId);
  if (!shift) return;
  const { error } = await supabase
    .from('pos_shifts')
    .update({ system_cash_expected: Math.max(0, shift.systemCashExpected - amount) })
    .eq('id', shift.id)
    .eq('status', 'open');
  if (error) throw error;
}

export async function updateEmployeePayRates(input: {
  employeeId: string;
  dailyWage: number;
  commissionRate: number;
  monthlySalary: number;
}): Promise<boolean> {
  const supabase = getSupabase();
  if (!supabase) return false;
  const { error } = await supabase
    .from('branch_employees')
    .update({
      daily_wage: input.dailyWage,
      commission_rate: input.commissionRate,
      monthly_salary: input.monthlySalary,
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.employeeId);
  if (!error) emitDataChange('finance');
  return !error;
}

function mapAnalytics(row: Record<string, unknown>, extras?: Partial<ShopAnalytics>): ShopAnalytics {
  return {
    totalSales: num(row.totalSales),
    walkInSales: num(row.walkInSales),
    appBookingSales: num(row.appBookingSales),
    washRevenue: num(row.washRevenue),
    accessorySales: num(row.accessorySales),
    operatingExpenses: num(row.operatingExpenses),
    rawMaterials: num(row.rawMaterials),
    operations: num(row.operations),
    rent: num(row.rent),
    payroll: num(row.payroll),
    employeeCommissions: num(row.employeeCommissions),
    pitstopFees: num(row.appCommission ?? row.pitstopFees),
    appCommission: num(row.appCommission ?? row.pitstopFees),
    pitstopFeesDue: num(row.pitstopFeesDue),
    uncollected: num(row.uncollected),
    unpaidOrders: num(row.unpaidOrders),
    pendingCredits: num(row.pendingCredits),
    netProfit: num(row.netProfit),
    usedFallbackRange: false,
    isDemo: false,
    ...extras,
  };
}

function isEmptyAnalytics(row: ShopAnalytics): boolean {
  return (
    row.totalSales === 0 &&
    row.operatingExpenses === 0 &&
    row.rent === 0 &&
    row.payroll === 0 &&
    row.uncollected === 0 &&
    row.pitstopFees === 0
  );
}

export function currentMonthTimeframe(now = new Date()): ShopAnalyticsTimeframe {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `month:${now.getFullYear()}-${month}` as ShopAnalyticsTimeframe;
}

export function recentMonthTimeframes(count = 12, now = new Date()): ShopAnalyticsTimeframe[] {
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - index, 1);
    return currentMonthTimeframe(date);
  });
}

export function monthTimeframeDate(timeframe: ShopAnalyticsTimeframe): Date | null {
  if (!timeframe.startsWith('month:')) return null;
  const [yearText, monthText] = timeframe.slice('month:'.length).split('-');
  const year = Number(yearText);
  const month = Number(monthText);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return null;
  return new Date(year, month - 1, 1);
}

export function rangeForAnalyticsTimeframe(
  timeframe: ShopAnalyticsTimeframe,
  now = new Date(),
): { from: Date; to: Date } {
  if (timeframe === 'today') {
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const to = new Date(from);
    to.setDate(to.getDate() + 1);
    return { from, to };
  }
  if (timeframe === 'week') {
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const weekday = from.getDay();
    const daysFromSaturday = (weekday + 1) % 7;
    from.setDate(from.getDate() - daysFromSaturday);
    const to = new Date(from);
    to.setDate(to.getDate() + 7);
    return { from, to };
  }
  const monthStart = monthTimeframeDate(timeframe) ?? new Date(now.getFullYear(), now.getMonth(), 1);
  return {
    from: monthStart,
    to: new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 1),
  };
}

async function fetchRentTotal(shopId: string, fromIso: string, toIso: string): Promise<number> {
  const supabase = getSupabase();
  if (!supabase) return 0;
  const { data } = await supabase
    .from('shop_expenses')
    .select('amount, created_at, recorded_at, category')
    .eq('shop_id', shopId)
    .eq('category', 'rent');
  const from = new Date(fromIso);
  const to = new Date(toIso);
  return ((data ?? []) as Array<{ amount?: number; created_at?: string; recorded_at?: string }>).reduce((sum, row) => {
    const at = new Date(String(row.created_at ?? row.recorded_at ?? ''));
    if (Number.isNaN(at.getTime()) || at < from || at >= to) return sum;
    return sum + num(row.amount);
  }, 0);
}

function withRent(analytics: ShopAnalytics, rent: number): ShopAnalytics {
  const alreadyCounted = analytics.rent > 0 && Math.abs(analytics.rent - rent) < 0.01;
  const nextRent = rent || analytics.rent;
  if (alreadyCounted) return { ...analytics, rent: nextRent };
  const profitWithoutRent =
    analytics.totalSales - analytics.operatingExpenses - analytics.payroll - analytics.pitstopFees;
  const rentAlreadyInProfit = Math.abs(analytics.netProfit - (profitWithoutRent - nextRent)) < 0.05;
  return {
    ...analytics,
    rent: nextRent,
    netProfit: rentAlreadyInProfit ? analytics.netProfit : analytics.netProfit - nextRent,
  };
}

async function fetchShopAnalyticsRange(shopId: string, fromIso: string, toIso: string): Promise<ShopAnalytics> {
  const supabase = getSupabase();
  if (!supabase) return EMPTY_SHOP_ANALYTICS;
  const { data, error } = await supabase.rpc('shop_pos_analytics', {
    p_shop_id: shopId,
    p_from: fromIso,
    p_to: toIso,
  });
  if (!error && data && typeof data === 'object') {
    const mapped = mapAnalytics(data as Record<string, unknown>);
    const withBalances = await overlayDetailingBalances(shopId, fromIso, toIso, mapped);
    return withRent(withBalances, await fetchRentTotal(shopId, fromIso, toIso));
  }
  return fetchShopAnalyticsFallback(shopId, fromIso, toIso);
}

async function overlayDetailingBalances(
  shopId: string,
  fromIso: string,
  toIso: string,
  analytics: ShopAnalytics,
): Promise<ShopAnalytics> {
  const supabase = getSupabase();
  if (!supabase) return analytics;
  const { data } = await supabase
    .from('pos_orders')
    .select('source, deposit_paid, remaining_balance, payment_status, total_amount, price, created_at, status')
    .eq('shop_id', shopId)
    .eq('status', 'completed');
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  const inRange = rows.filter((row) => {
    const at = new Date(String(row.created_at ?? ''));
    return at >= new Date(fromIso) && at < new Date(toIso);
  });
  const remaining = rows.reduce((sum, row) => sum + num(row.remaining_balance), 0);
  if (remaining <= 0 && inRange.every((row) => num(row.deposit_paid) <= 0)) return analytics;
  const walkInSales = inRange
    .filter((row) => row.source === 'walk_in')
    .reduce((sum, row) => {
      if (num(row.deposit_paid) > 0) return sum + num(row.deposit_paid);
      if (row.payment_status === 'paid') return sum + (num(row.total_amount) || num(row.price));
      return sum;
    }, 0);
  const unpaidWithoutBalance = rows
    .filter((row) => row.payment_status === 'unpaid' && num(row.remaining_balance) <= 0)
    .reduce((sum, row) => sum + (num(row.total_amount) || num(row.price)), 0);
  const unpaidOrders = remaining + unpaidWithoutBalance;
  return {
    ...analytics,
    walkInSales: walkInSales || analytics.walkInSales,
    totalSales: (walkInSales || analytics.walkInSales) + analytics.appBookingSales,
    unpaidOrders,
    uncollected: unpaidOrders + analytics.pendingCredits,
  };
}

async function fetchShopAnalyticsFallback(shopId: string, fromIso: string, toIso: string): Promise<ShopAnalytics> {
  const supabase = getSupabase();
  if (!supabase) return EMPTY_SHOP_ANALYTICS;
  const from = new Date(fromIso);
  const to = new Date(toIso);

  const [ordersRes, itemsRes, expensesRes, payrollRes, bookingsRes, creditsRes] = await Promise.all([
    supabase
      .from('pos_orders')
      .select('source, status, price, total_amount, payment_status, pitstop_commission, created_at, deposit_paid, remaining_balance')
      .eq('shop_id', shopId)
      .eq('status', 'completed')
      .gte('created_at', fromIso)
      .lt('created_at', toIso),
    supabase
      .from('pos_order_items')
      .select('subtotal, pos_orders!inner(shop_id, status, created_at)')
      .eq('pos_orders.shop_id', shopId)
      .eq('pos_orders.status', 'completed')
      .gte('pos_orders.created_at', fromIso)
      .lt('pos_orders.created_at', toIso),
    supabase
      .from('shop_expenses')
      .select('category, amount, created_at, recorded_at')
      .eq('shop_id', shopId),
    supabase
      .from('employee_payroll_records')
      .select('type, amount, date')
      .eq('shop_id', shopId)
      .gte('date', fromIso.slice(0, 10))
      .lt('date', toIso.slice(0, 10)),
    supabase
      .from('bookings')
      .select('booking_type, status, service_price_egp, final_amount_paid_egp, total_price, platform_fee_egp, scheduled_at')
      .eq('shop_id', shopId)
      .eq('booking_type', 'app')
      .in('status', ['done', 'confirmed', 'in_progress'])
      .gte('scheduled_at', fromIso)
      .lt('scheduled_at', toIso),
    supabase.from('customer_credits').select('amount_due, status').eq('shop_id', shopId).eq('status', 'pending'),
  ]);

  const orders = (ordersRes.data ?? []) as Array<Record<string, unknown>>;
  const walkInSales = orders
    .filter((row) => row.source === 'walk_in')
    .reduce((sum, row) => {
      if (num(row.deposit_paid) > 0) return sum + num(row.deposit_paid);
      if (row.payment_status === 'paid') return sum + (num(row.total_amount) || num(row.price));
      return sum;
    }, 0);
  const posAppSales = orders
    .filter((row) => row.source === 'pitstop_app')
    .reduce((sum, row) => {
      if (num(row.deposit_paid) > 0) return sum + num(row.deposit_paid);
      if (row.payment_status === 'paid') return sum + (num(row.total_amount) || num(row.price));
      return sum;
    }, 0);
  const bookingSales = (bookingsRes.data ?? []).reduce(
    (sum, row) =>
      sum + num((row as { final_amount_paid_egp?: number; service_price_egp?: number; total_price?: number }).final_amount_paid_egp
        ?? (row as { service_price_egp?: number }).service_price_egp
        ?? (row as { total_price?: number }).total_price),
    0,
  );
  const appBookingSales = posAppSales + bookingSales;
  const washRevenue = orders.reduce((sum, row) => sum + num(row.price), 0) + bookingSales;
  const accessorySales = ((itemsRes.data ?? []) as Array<{ subtotal?: number }>).reduce((sum, row) => sum + num(row.subtotal), 0);
  const expenses = (expensesRes.data ?? []) as Array<{ category?: string; amount?: number; created_at?: string; recorded_at?: string }>;
  const inRange = expenses.filter((row) => {
    const at = new Date(String(row.created_at ?? row.recorded_at ?? ''));
    return at >= from && at < to;
  });
  const rawMaterials = inRange.filter((row) => row.category === 'raw_materials').reduce((sum, row) => sum + num(row.amount), 0);
  const operations = inRange
    .filter((row) => ['utilities', 'tea_food', 'maintenance', 'other'].includes(String(row.category)))
    .reduce((sum, row) => sum + num(row.amount), 0);
  const rent = inRange.filter((row) => row.category === 'rent').reduce((sum, row) => sum + num(row.amount), 0);
  const staffExpenses = inRange
    .filter((row) => ['staff_advance', 'staff_wage', 'labor_advance'].includes(String(row.category)))
    .reduce((sum, row) => sum + num(row.amount), 0);
  const payrollRows = (payrollRes.data ?? []) as Array<{ type?: string; amount?: number }>;
  const payrollRecords = payrollRows
    .filter((row) => ['daily_wage', 'monthly_salary', 'commission'].includes(String(row.type)))
    .reduce((sum, row) => sum + num(row.amount), 0);
  const employeeCommissions = payrollRows
    .filter((row) => row.type === 'commission')
    .reduce((sum, row) => sum + num(row.amount), 0);
  const pitstopFees = (bookingsRes.data ?? []).reduce((sum, row) => sum + num((row as { platform_fee_egp?: number }).platform_fee_egp), 0);
  const unpaidOrders = orders.reduce((sum, row) => {
    if (num(row.remaining_balance) > 0) return sum + num(row.remaining_balance);
    if (row.payment_status === 'unpaid') return sum + (num(row.total_amount) || num(row.price));
    return sum;
  }, 0);
  const pendingCredits = ((creditsRes.data ?? []) as Array<{ amount_due?: number }>).reduce((sum, row) => sum + num(row.amount_due), 0);
  const payroll = staffExpenses + payrollRecords;
  const totalSales = walkInSales + appBookingSales;
  return {
    totalSales,
    walkInSales,
    appBookingSales,
    washRevenue,
    accessorySales,
    operatingExpenses: rawMaterials + operations,
    rawMaterials,
    operations,
    rent,
    payroll,
    employeeCommissions,
    pitstopFees,
    appCommission: pitstopFees,
    pitstopFeesDue: pitstopFees,
    uncollected: unpaidOrders + pendingCredits,
    unpaidOrders,
    pendingCredits,
    netProfit: totalSales - (rawMaterials + operations) - payroll - rent - pitstopFees,
    usedFallbackRange: false,
    isDemo: false,
  };
}

export async function fetchShopAnalytics(
  shopId: string,
  fromIso: string,
  toIso: string,
  options?: { allowFallbackRange?: boolean; allowDemo?: boolean },
): Promise<ShopAnalytics> {
  const primary = await fetchShopAnalyticsRange(shopId, fromIso, toIso);
  if (!isEmptyAnalytics(primary) || !options?.allowFallbackRange) {
    if (isEmptyAnalytics(primary) && options?.allowDemo && typeof __DEV__ !== 'undefined' && __DEV__) {
      return { ...DEMO_SHOP_ANALYTICS };
    }
    return primary;
  }

  const fallbackTo = new Date(toIso);
  const fallbackFrom = new Date(fallbackTo);
  fallbackFrom.setDate(fallbackFrom.getDate() - 30);
  const recent = await fetchShopAnalyticsRange(shopId, fallbackFrom.toISOString(), fallbackTo.toISOString());
  if (!isEmptyAnalytics(recent)) {
    return { ...recent, usedFallbackRange: true };
  }
  if (options?.allowDemo && typeof __DEV__ !== 'undefined' && __DEV__) {
    return { ...DEMO_SHOP_ANALYTICS };
  }
  return primary;
}

export async function fetchShopFinancials(
  shopId: string,
  fromIso: string,
  toIso: string,
): Promise<ShopFinancials> {
  const row = await fetchShopAnalytics(shopId, fromIso, toIso, { allowFallbackRange: true });
  return {
    walkInRevenue: row.walkInSales,
    appBookingRevenue: row.appBookingSales,
    accessorySales: row.accessorySales,
    rawMaterialPurchases: row.rawMaterials,
    operatingExpenses: row.operations,
    rent: row.rent,
    payrollAndAdvances: row.payroll,
    pitstopCommissions: row.pitstopFees,
    pitstopFeesDue: row.pitstopFeesDue,
    netProfit: row.netProfit,
  };
}

export async function fetchPeakAnalytics(
  shopId: string,
  bookings: Booking[],
): Promise<{ hours: PeakHourBucket[]; weekdays: PeakWeekdayBucket[] }> {
  const supabase = getSupabase();
  const hourCounts = Array.from({ length: 24 }, () => 0);
  const weekdayCounts = Array.from({ length: 7 }, () => 0);

  for (const booking of bookings) {
    if (booking.status === 'cancelled' || booking.status === 'no_show') continue;
    const at = new Date(booking.scheduledAt);
    hourCounts[at.getHours()] += 1;
    weekdayCounts[at.getDay()] += 1;
  }

  if (supabase) {
    const since = new Date();
    since.setDate(since.getDate() - 30);
    const { data } = await supabase
      .from('pos_orders')
      .select('created_at, status')
      .eq('shop_id', shopId)
      .gte('created_at', since.toISOString())
      .neq('status', 'cancelled');
    for (const row of data ?? []) {
      const at = new Date(String((row as { created_at: string }).created_at));
      hourCounts[at.getHours()] += 1;
      weekdayCounts[at.getDay()] += 1;
    }
  }

  const hourAvg = hourCounts.reduce((sum, n) => sum + n, 0) / 24;
  const weekdayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return {
    hours: hourCounts.map((count, hour) => ({
      hour,
      count,
      isPeak: count > 0 && count >= Math.max(1, hourAvg * 1.25),
    })),
    weekdays: weekdayCounts.map((count, weekday) => ({
      weekday,
      label: weekdayLabels[weekday],
      count,
    })),
  };
}

function money(row: Record<string, unknown>, ...keys: string[]): number {
  for (const key of keys) {
    if (row[key] != null) return num(row[key]);
  }
  return 0;
}

function nestedRecord(value: unknown): Record<string, unknown> | null {
  const row = Array.isArray(value) ? value[0] : value;
  return row && typeof row === 'object' ? (row as Record<string, unknown>) : null;
}

function collectedOrderAmount(row: Record<string, unknown>): number {
  if (num(row.deposit_paid) > 0) return num(row.deposit_paid);
  if (row.payment_status === 'paid') return num(row.total_amount) || num(row.price);
  return 0;
}

function drawerWalkInAmount(row: Record<string, unknown>): number {
  if (num(row.deposit_paid) > 0) return num(row.deposit_paid);
  return num(row.total_amount) || num(row.price);
}

function firstPositiveAmount(row: Record<string, unknown>, ...keys: string[]): number {
  for (const key of keys) {
    const value = num(row[key]);
    if (value > 0) return value;
  }
  return 0;
}

function timestampInWindow(value: unknown, fromMs: number, toMs: number): boolean {
  const at = new Date(String(value ?? '')).getTime();
  return Number.isFinite(at) && at >= fromMs && at <= toMs;
}

function isStrictCashPaymentMethod(value: unknown): boolean {
  return String(value ?? '')
    .trim()
    .toLowerCase() === 'cash';
}

function bookingCompletedAt(row: Record<string, unknown>): unknown {
  return row.completed_at ?? row.updated_at;
}

function localDayStart(now = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** Drawer window: currently open shift, from opened_at through now or closed_at. */
export function drawerWindowForShift(shift: PosShift, now = new Date()): { fromIso: string; toIso: string } {
  const opened = new Date(shift.openedAt);
  const from = Number.isFinite(opened.getTime()) ? opened : localDayStart(now);
  const end = shift.closedAt ? new Date(shift.closedAt) : now;
  return { fromIso: from.toISOString(), toIso: end.toISOString() };
}

function isoOrUndefined(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export async function fetchFinanceCardDetails(
  shopId: string,
  card: FinanceCardId,
  fromIso: string,
  toIso: string,
): Promise<FinanceDetailLine[]> {
  const supabase = getSupabase();
  if (!supabase || card === 'profit') return [];

  const from = new Date(fromIso);
  const to = new Date(toIso);

  if (card === 'sales') {
    const [ordersRes, bookingsRes] = await Promise.all([
      supabase
        .from('pos_orders')
        .select('id, source, price, total_amount, car_type, created_at, payment_status')
        .eq('shop_id', shopId)
        .eq('status', 'completed')
        .gte('created_at', fromIso)
        .lt('created_at', toIso)
        .order('created_at', { ascending: false })
        .limit(80),
      supabase
        .from('bookings')
        .select('id, booking_type, status, service_name, service_name_ar, customer_phone, scheduled_at, final_amount_paid_egp, service_price_egp, total_price')
        .eq('shop_id', shopId)
        .eq('booking_type', 'app')
        .in('status', ['done', 'confirmed', 'in_progress'])
        .gte('scheduled_at', fromIso)
        .lt('scheduled_at', toIso)
        .order('scheduled_at', { ascending: false })
        .limit(80),
    ]);
    const orders = ((ordersRes.data ?? []) as Record<string, unknown>[]).map((row) => ({
      id: `order:${row.id}`,
      title: row.source === 'walk_in' ? 'walk_in' : 'app',
      subtitle: row.car_type ? String(row.car_type) : undefined,
      amount: money(row, 'total_amount', 'price'),
      at: isoOrUndefined(row.created_at),
    }));
    const bookings = ((bookingsRes.data ?? []) as Record<string, unknown>[]).map((row) => ({
      id: `booking:${row.id}`,
      title: 'booking',
      subtitle: String(row.service_name_ar || row.service_name || row.customer_phone || ''),
      amount: money(row, 'final_amount_paid_egp', 'service_price_egp', 'total_price'),
      at: isoOrUndefined(row.scheduled_at),
    }));
    return [...orders, ...bookings].sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
  }

  if (card === 'expenses') {
    const { data } = await supabase
      .from('shop_expenses')
      .select('id, category, item_name, title, amount, created_at, recorded_at')
      .eq('shop_id', shopId)
      .in('category', ['raw_materials', 'utilities', 'tea_food', 'maintenance', 'rent', 'other'])
      .order('recorded_at', { ascending: false })
      .limit(120);
    return ((data ?? []) as Record<string, unknown>[])
      .filter((row) => {
        const at = new Date(String(row.created_at ?? row.recorded_at ?? ''));
        return at >= from && at < to;
      })
      .map((row) => ({
        id: String(row.id),
        title: String(row.item_name || row.title || row.category || ''),
        subtitle: row.category ? String(row.category) : undefined,
        amount: num(row.amount),
        at: isoOrUndefined(row.recorded_at ?? row.created_at),
      }));
  }

  if (card === 'payroll') {
    const [payrollRes, expenseRes] = await Promise.all([
      supabase
        .from('employee_payroll_records')
        .select('id, type, amount, date, notes, branch_employees(full_name)')
        .eq('shop_id', shopId)
        .gte('date', fromIso.slice(0, 10))
        .lt('date', toIso.slice(0, 10))
        .order('date', { ascending: false })
        .limit(80),
      supabase
        .from('shop_expenses')
        .select('id, category, item_name, title, amount, created_at, recorded_at')
        .eq('shop_id', shopId)
        .in('category', ['staff_advance', 'staff_wage', 'labor_advance'])
        .order('recorded_at', { ascending: false })
        .limit(80),
    ]);
    const payroll = ((payrollRes.data ?? []) as Record<string, unknown>[]).map((row) => {
      const employee = row.branch_employees as { full_name?: string } | { full_name?: string }[] | null;
      const name = Array.isArray(employee) ? employee[0]?.full_name : employee?.full_name;
      return {
        id: `pay:${row.id}`,
        title: String(row.type || 'payroll'),
        subtitle: name || (row.notes ? String(row.notes) : undefined),
        amount: num(row.amount),
        at: isoOrUndefined(row.date),
      };
    });
    const expenses = ((expenseRes.data ?? []) as Record<string, unknown>[])
      .filter((row) => {
        const at = new Date(String(row.created_at ?? row.recorded_at ?? ''));
        return at >= from && at < to;
      })
      .map((row) => ({
        id: `exp:${row.id}`,
        title: String(row.category || 'staff_wage'),
        subtitle: String(row.item_name || row.title || ''),
        amount: num(row.amount),
        at: isoOrUndefined(row.recorded_at ?? row.created_at),
      }));
    return [...payroll, ...expenses].sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
  }

  const [ordersRes, creditsRes] = await Promise.all([
    supabase
      .from('pos_orders')
      .select('id, source, price, total_amount, car_type, created_at, payment_status')
      .eq('shop_id', shopId)
      .eq('status', 'completed')
      .eq('payment_status', 'unpaid')
      .order('created_at', { ascending: false })
      .limit(80),
    supabase
      .from('customer_credits')
      .select('id, agency_name, amount_due, created_at, status')
      .eq('shop_id', shopId)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(80),
  ]);
  const unpaid = ((ordersRes.data ?? []) as Record<string, unknown>[]).map((row) => ({
    id: `unpaid:${row.id}`,
    title: 'unpaid',
    subtitle: row.car_type ? String(row.car_type) : undefined,
    amount: money(row, 'total_amount', 'price'),
    at: isoOrUndefined(row.created_at),
  }));
  const credits = ((creditsRes.data ?? []) as Record<string, unknown>[]).map((row) => ({
    id: `credit:${row.id}`,
    title: 'credit',
    subtitle: row.agency_name ? String(row.agency_name) : undefined,
    amount: num(row.amount_due),
    at: isoOrUndefined(row.created_at),
  }));
  return [...unpaid, ...credits];
}

export function employeePayDefaults(employee: DbBranchEmployee): {
  dailyWage: string;
  commissionRate: string;
  monthlySalary: string;
} {
  return {
    dailyWage: String(employee.daily_wage ?? 0),
    commissionRate: String(employee.commission_rate ?? 0),
    monthlySalary: String(employee.monthly_salary ?? 0),
  };
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function inRange(at: Date, from: Date, to: Date): boolean {
  return !Number.isNaN(at.getTime()) && at >= from && at < to;
}

export async function fetchFinanceTrend(
  shopId: string,
  fromIso: string,
  toIso: string,
  mode: 'weekly' | 'monthly',
  locale: 'en' | 'ar' = 'en',
): Promise<FinanceTrendPoint[]> {
  const supabase = getSupabase();
  const from = new Date(fromIso);
  const to = new Date(toIso);
  const points: FinanceTrendPoint[] = [];

  if (mode === 'weekly') {
    const cursor = new Date(from);
    while (cursor < to && points.length < 14) {
      const next = new Date(cursor);
      next.setDate(next.getDate() + 1);
      points.push({
        key: dayKey(cursor),
        label: new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-US', { weekday: 'short' }).format(cursor),
        revenue: 0,
        expenses: 0,
      });
      cursor.setDate(cursor.getDate() + 1);
    }
  } else {
    const cursor = new Date(from.getFullYear(), from.getMonth(), 1);
    while (cursor < to && points.length < 8) {
      const next = new Date(cursor);
      next.setDate(next.getDate() + 7);
      points.push({
        key: dayKey(cursor),
        label: `${cursor.getDate()}`,
        revenue: 0,
        expenses: 0,
      });
      cursor.setDate(cursor.getDate() + 7);
    }
  }

  if (!supabase || points.length === 0) return points;

  const [ordersRes, bookingsRes, expensesRes, payrollRes] = await Promise.all([
    supabase
      .from('pos_orders')
      .select('source, price, total_amount, payment_status, deposit_paid, created_at, status, pitstop_commission')
      .eq('shop_id', shopId)
      .eq('status', 'completed')
      .gte('created_at', fromIso)
      .lt('created_at', toIso),
    supabase
      .from('bookings')
      .select('final_amount_paid_egp, service_price_egp, total_price, platform_fee_egp, scheduled_at, status, booking_type')
      .eq('shop_id', shopId)
      .eq('booking_type', 'app')
      .in('status', ['done', 'confirmed', 'in_progress'])
      .gte('scheduled_at', fromIso)
      .lt('scheduled_at', toIso),
    supabase.from('shop_expenses').select('amount, category, created_at, recorded_at').eq('shop_id', shopId),
    supabase
      .from('employee_payroll_records')
      .select('amount, date, type')
      .eq('shop_id', shopId)
      .gte('date', fromIso.slice(0, 10))
      .lt('date', toIso.slice(0, 10)),
  ]);

  const bucketIndex = (at: Date) => {
    if (mode === 'weekly') {
      const key = dayKey(at);
      return points.findIndex((point) => point.key === key);
    }
    const start = new Date(from.getFullYear(), from.getMonth(), 1);
    const diffDays = Math.floor((at.getTime() - start.getTime()) / 86400000);
    return Math.min(points.length - 1, Math.max(0, Math.floor(diffDays / 7)));
  };

  for (const row of (ordersRes.data ?? []) as Record<string, unknown>[]) {
    const at = new Date(String(row.created_at ?? ''));
    if (!inRange(at, from, to)) continue;
    const index = bucketIndex(at);
    if (index < 0) continue;
    const collected =
      num(row.deposit_paid) > 0
        ? num(row.deposit_paid)
        : row.payment_status === 'paid'
          ? num(row.total_amount) || num(row.price)
          : 0;
    points[index].revenue += collected;
    points[index].expenses += num(row.pitstop_commission);
  }

  for (const row of (bookingsRes.data ?? []) as Record<string, unknown>[]) {
    const at = new Date(String(row.scheduled_at ?? ''));
    if (!inRange(at, from, to)) continue;
    const index = bucketIndex(at);
    if (index < 0) continue;
    points[index].revenue += num(row.final_amount_paid_egp) || num(row.service_price_egp) || num(row.total_price);
    points[index].expenses += num(row.platform_fee_egp);
  }

  for (const row of (expensesRes.data ?? []) as Record<string, unknown>[]) {
    const at = new Date(String(row.created_at ?? row.recorded_at ?? ''));
    if (!inRange(at, from, to)) continue;
    const index = bucketIndex(at);
    if (index < 0) continue;
    points[index].expenses += num(row.amount);
  }

  for (const row of (payrollRes.data ?? []) as Record<string, unknown>[]) {
    const at = new Date(String(row.date ?? ''));
    if (!inRange(at, from, to)) continue;
    const index = bucketIndex(at);
    if (index < 0) continue;
    points[index].expenses += num(row.amount);
  }

  return points;
}

function localYmd(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function saleAmount(row: Record<string, unknown>): number {
  const collected = collectedOrderAmount(row);
  if (collected > 0) return collected;
  return num(row.total_amount) || num(row.price);
}

function tenderFromMethod(method: unknown): FinanceActivityRow['tender'] {
  return tenderFromPaymentMethod(method);
}

async function linkedPosBookingIds(shopId: string): Promise<Set<string>> {
  const supabase = getSupabase();
  if (!supabase) return new Set();
  const { data } = await supabase
    .from('pos_orders')
    .select('booking_id')
    .eq('shop_id', shopId)
    .not('booking_id', 'is', null);
  return new Set(
    ((data ?? []) as { booking_id?: string | null }[])
      .map((row) => (row.booking_id ? String(row.booking_id) : ''))
      .filter(Boolean),
  );
}

async function fetchAppBookingCash(
  shopId: string,
  fromIso: string,
  toIso: string,
  statuses: string[],
  windowField: 'scheduled_at' | 'created_at' = 'scheduled_at',
): Promise<number> {
  const supabase = getSupabase();
  if (!supabase) return 0;
  const withMethod = await supabase
    .from('bookings')
    .select('id, payment_method, final_amount_paid_egp, service_price_egp, total_price')
    .eq('shop_id', shopId)
    .eq('booking_type', 'app')
    .in('status', statuses)
    .gte(windowField, fromIso)
    .lt(windowField, toIso);
  const rows = withMethod.error
    ? (((
        await supabase
          .from('bookings')
          .select('id, final_amount_paid_egp, service_price_egp, total_price')
          .eq('shop_id', shopId)
          .eq('booking_type', 'app')
          .in('status', statuses)
          .gte(windowField, fromIso)
          .lt(windowField, toIso)
      ).data ?? []) as Record<string, unknown>[])
    : ((withMethod.data ?? []) as Record<string, unknown>[]);
  const linked = await linkedPosBookingIds(shopId);
  return rows.reduce((sum, row) => {
    if (linked.has(String(row.id))) return sum;
    if (!isCashPaymentMethod(row.payment_method)) return sum;
    return sum + money(row, 'final_amount_paid_egp', 'service_price_egp', 'total_price');
  }, 0);
}

export async function fetchFinanceActivity(
  shopId: string,
  fromIso: string,
  toIso: string,
  options?: { limit?: number },
): Promise<FinanceActivityRow[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const from = new Date(fromIso);
  const to = new Date(toIso);
  const limit = options?.limit ?? 200;

  const [ordersRes, expensesRes, payrollRes, bookingsRes] = await Promise.all([
    supabase
      .from('pos_orders')
      .select(
        'id, source, booking_id, price, total_amount, created_at, payment_status, status, payment_method, car_type, deposit_paid, customers(full_name), branch_services(name, name_ar)',
      )
      .eq('shop_id', shopId)
      .neq('status', 'cancelled')
      .gte('created_at', fromIso)
      .lt('created_at', toIso)
      .order('created_at', { ascending: false })
      .limit(limit),
    supabase
      .from('shop_expenses')
      .select('id, category, item_name, title, notes, amount, created_at, recorded_at')
      .eq('shop_id', shopId)
      .order('recorded_at', { ascending: false })
      .limit(limit),
    supabase
      .from('employee_payroll_records')
      .select('id, type, amount, date, notes, created_at, branch_employees(full_name)')
      .eq('shop_id', shopId)
      .gte('date', localYmd(from))
      .lt('date', localYmd(to))
      .order('date', { ascending: false })
      .limit(Math.max(120, limit)),
    supabase
      .from('bookings')
      .select(
        'id, platform_fee_egp, scheduled_at, created_at, service_name, service_name_ar, status, booking_type, customer_name, car_type, final_amount_paid_egp, service_price_egp, total_price, payment_method',
      )
      .eq('shop_id', shopId)
      .in('booking_type', ['app', 'walk_in'])
      .in('status', ['done', 'confirmed', 'in_progress'])
      .gte('scheduled_at', fromIso)
      .lt('scheduled_at', toIso)
      .order('scheduled_at', { ascending: false })
      .limit(limit),
  ]);

  let orderRows = (ordersRes.data ?? []) as Record<string, unknown>[];
  if (ordersRes.error) {
    const fallbackOrders = await supabase
      .from('pos_orders')
      .select('id, source, booking_id, price, total_amount, created_at, payment_status, status, payment_method, car_type, deposit_paid')
      .eq('shop_id', shopId)
      .neq('status', 'cancelled')
      .gte('created_at', fromIso)
      .lt('created_at', toIso)
      .order('created_at', { ascending: false })
      .limit(limit);
    orderRows = (fallbackOrders.data ?? []) as Record<string, unknown>[];
  }

  let expenseRows = (expensesRes.data ?? []) as Record<string, unknown>[];
  if (expensesRes.error) {
    const fallbackExpenses = await supabase
      .from('shop_expenses')
      .select('id, category, item_name, title, amount, created_at, recorded_at')
      .eq('shop_id', shopId)
      .order('recorded_at', { ascending: false })
      .limit(limit);
    expenseRows = (fallbackExpenses.data ?? []) as Record<string, unknown>[];
  }

  let payrollRows = (payrollRes.data ?? []) as Record<string, unknown>[];
  if (payrollRes.error) {
    const fallbackPayroll = await supabase
      .from('employee_payroll_records')
      .select('id, type, amount, date, notes')
      .eq('shop_id', shopId)
      .gte('date', localYmd(from))
      .lt('date', localYmd(to))
      .order('date', { ascending: false })
      .limit(Math.max(120, limit));
    payrollRows = (fallbackPayroll.data ?? []) as Record<string, unknown>[];
  }

  let bookingRows = (bookingsRes.data ?? []) as Record<string, unknown>[];
  if (bookingsRes.error) {
    const fallbackBookings = await supabase
      .from('bookings')
      .select('id, platform_fee_egp, scheduled_at, service_name, status, booking_type')
      .eq('shop_id', shopId)
      .in('booking_type', ['app', 'walk_in'])
      .in('status', ['done', 'confirmed', 'in_progress'])
      .gte('scheduled_at', fromIso)
      .lt('scheduled_at', toIso)
      .order('scheduled_at', { ascending: false })
      .limit(limit);
    bookingRows = (fallbackBookings.data ?? []) as Record<string, unknown>[];
  }

  const walkInCreated = await supabase
    .from('bookings')
    .select(
      'id, platform_fee_egp, scheduled_at, created_at, service_name, service_name_ar, status, booking_type, customer_name, car_type, final_amount_paid_egp, service_price_egp, total_price, payment_method',
    )
    .eq('shop_id', shopId)
    .eq('booking_type', 'walk_in')
    .in('status', ['done', 'confirmed', 'in_progress'])
    .gte('created_at', fromIso)
    .lt('created_at', toIso)
    .limit(limit);
  if (!walkInCreated.error) {
    const seen = new Set(bookingRows.map((row) => String(row.id)));
    for (const row of (walkInCreated.data ?? []) as Record<string, unknown>[]) {
      if (!seen.has(String(row.id))) bookingRows.push(row);
    }
  }

  const sales: FinanceActivityRow[] = orderRows.map((row) => {
    const service = nestedRecord(row.branch_services);
    const customer = nestedRecord(row.customers);
    return {
      id: `sale:${row.id}`,
      at: isoOrUndefined(row.created_at),
      description: row.source === 'walk_in' ? 'walk_in' : 'app',
      category: 'sale' as const,
      status: row.payment_status === 'unpaid' ? ('pending' as const) : ('paid' as const),
      amount: saleAmount(row),
      direction: 'in' as const,
      source: row.source === 'walk_in' ? ('walk_in' as const) : ('app' as const),
      tender: row.payment_method ? tenderFromMethod(row.payment_method) : undefined,
      carModel: row.car_type ? String(row.car_type) : undefined,
      customerName: customer?.full_name ? String(customer.full_name) : undefined,
      serviceName: service?.name ? String(service.name) : undefined,
      serviceNameAr: service?.name_ar ? String(service.name_ar) : undefined,
    };
  });

  const expenses: FinanceActivityRow[] = expenseRows
    .filter((row) => inRange(new Date(String(row.created_at ?? row.recorded_at ?? '')), from, to))
    .map((row) => {
      const category = String(row.category ?? 'other');
      const kind: FinanceActivityRow['category'] =
        category === 'rent'
          ? 'rent'
          : ['staff_advance', 'staff_wage', 'labor_advance'].includes(category)
            ? 'payroll'
            : category === 'raw_materials'
              ? 'supplies'
              : 'operations';
      const itemName = String(row.item_name || row.title || category);
      const note = row.notes ? String(row.notes) : undefined;
      const personNote = itemName.includes(' · ') ? itemName.split(' · ')[0] : '';
      return {
        id: `exp:${row.id}`,
        at: isoOrUndefined(row.recorded_at ?? row.created_at),
        description: itemName,
        category: kind,
        status: 'posted' as const,
        amount: num(row.amount),
        direction: 'out' as const,
        expenseCategory: category,
        note,
        employeeName: personNote || undefined,
      };
    });

  const payroll: FinanceActivityRow[] = payrollRows
    .filter((row) => row.type !== 'advance_deduction')
    .map((row) => {
      const employee = nestedRecord(row.branch_employees);
      const employeeName = employee?.full_name ? String(employee.full_name) : undefined;
      const note = row.notes ? String(row.notes) : undefined;
      return {
        id: `pay:${row.id}`,
        at: isoOrUndefined(row.created_at ?? row.date),
        description: String(row.type || 'payroll'),
        category: 'payroll' as const,
        status: 'posted' as const,
        amount: num(row.amount),
        direction: 'out' as const,
        payrollType: String(row.type || 'daily_wage') as FinanceActivityRow['payrollType'],
        employeeName,
        note,
        customerName: employeeName,
      };
    });

  const linkedBookingIds = new Set(
    orderRows.map((row) => (row.booking_id ? String(row.booking_id) : '')).filter(Boolean),
  );

  const bookingSales: FinanceActivityRow[] = bookingRows.flatMap((row) => {
    const walkIn = row.booking_type === 'walk_in';
    if (walkIn && linkedBookingIds.has(String(row.id))) return [];
    if (!walkIn && row.booking_type !== 'app') return [];
    return [
      {
        id: `booking-sale:${row.id}`,
        at: isoOrUndefined(walkIn ? row.created_at ?? row.scheduled_at : row.scheduled_at),
        description: walkIn ? 'walk_in' : 'app',
        category: 'sale' as const,
        status: 'paid' as const,
        amount: money(row, 'final_amount_paid_egp', 'service_price_egp', 'total_price'),
        direction: 'in' as const,
        source: walkIn ? ('walk_in' as const) : ('app' as const),
        tender: tenderFromPaymentMethod(row.payment_method ?? (walkIn ? 'cash' : 'cash')),
        carModel: row.car_type ? String(row.car_type) : undefined,
        customerName: row.customer_name ? String(row.customer_name) : undefined,
        serviceName: row.service_name ? String(row.service_name) : undefined,
        serviceNameAr: row.service_name_ar ? String(row.service_name_ar) : undefined,
      },
    ];
  });

  const fees: FinanceActivityRow[] = bookingRows
    .filter((row) => row.booking_type === 'app' && num(row.platform_fee_egp) > 0)
    .map((row) => ({
      id: `fee:${row.id}`,
      at: isoOrUndefined(row.scheduled_at),
      description: String(row.service_name || 'App Commission'),
      category: 'fee' as const,
      status: 'posted' as const,
      amount: num(row.platform_fee_egp),
      direction: 'out' as const,
      source: 'app' as const,
      carModel: row.car_type ? String(row.car_type) : undefined,
      customerName: row.customer_name ? String(row.customer_name) : undefined,
      serviceName: row.service_name ? String(row.service_name) : undefined,
      serviceNameAr: row.service_name_ar ? String(row.service_name_ar) : undefined,
    }));

  return [...sales, ...bookingSales, ...expenses, ...payroll, ...fees]
    .filter((row) => row.amount > 0)
    .sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
}

/** Cash vs non-cash collected in the same window as shop analytics. Does not change shift math. */
export async function fetchFinanceTenderSplit(
  shopId: string,
  fromIso: string,
  toIso: string,
): Promise<{ cash: number }> {
  const supabase = getSupabase();
  if (!supabase) return { cash: 0 };
  const { data, error } = await supabase
    .from('pos_orders')
    .select('payment_method, payment_status, deposit_paid, total_amount, price')
    .eq('shop_id', shopId)
    .neq('status', 'cancelled')
    .gte('created_at', fromIso)
    .lt('created_at', toIso);
  const rows = error
    ? (((
        await supabase
          .from('pos_orders')
          .select('payment_status, deposit_paid, total_amount, price')
          .eq('shop_id', shopId)
          .neq('status', 'cancelled')
          .gte('created_at', fromIso)
          .lt('created_at', toIso)
      ).data ?? []) as Record<string, unknown>[])
    : ((data ?? []) as Record<string, unknown>[]);
  const cash = rows.reduce((sum, row) => {
    if (String(row.payment_method ?? 'cash') !== 'cash') return sum;
    return sum + saleAmount(row);
  }, 0);
  const appCash = await fetchAppBookingCash(shopId, fromIso, toIso, ['done', 'confirmed', 'in_progress']);
  return { cash: cash + appCash };
}

async function fetchCashWalkInTotal(
  shopId: string,
  fromIso: string,
  toIso: string,
  shiftId?: string,
): Promise<number> {
  const supabase = getSupabase();
  if (!supabase) return 0;
  const selectWithShift =
    'id, shift_id, payment_method, payment_status, deposit_paid, total_amount, price, status, created_at';
  const selectFallback = 'id, payment_method, payment_status, deposit_paid, total_amount, price, status, created_at';
  const windowQuery = supabase
    .from('pos_orders')
    .select(selectWithShift)
    .eq('shop_id', shopId)
    .neq('status', 'cancelled')
    .gte('created_at', fromIso)
    .lte('created_at', toIso);
  const windowRes = await windowQuery;
  let rows = ((windowRes.data ?? []) as Record<string, unknown>[]) ?? [];
  if (windowRes.error) {
    const fallback = await supabase
      .from('pos_orders')
      .select(selectFallback)
      .eq('shop_id', shopId)
      .neq('status', 'cancelled')
      .gte('created_at', fromIso)
      .lte('created_at', toIso);
    rows = ((fallback.data ?? []) as Record<string, unknown>[]) ?? [];
  }
  const fromMs = new Date(fromIso).getTime();
  const toMs = new Date(toIso).getTime();
  return rows.reduce((sum, row) => {
    if (!timestampInWindow(row.created_at, fromMs, toMs)) return sum;
    if (shiftId && row.shift_id && String(row.shift_id) !== shiftId) return sum;
    if (!isStrictCashPaymentMethod(row.payment_method)) return sum;
    return sum + drawerWalkInAmount(row);
  }, 0);
}

async function fetchDrawerAppBookingCash(shopId: string, fromIso: string, toIso: string): Promise<number> {
  const supabase = getSupabase();
  if (!supabase) return 0;
  const withCompletedAt = await supabase
    .from('bookings')
    .select(
      'id, payment_method, status, booking_type, completed_at, updated_at, final_amount_paid_egp, service_price_egp, total_price',
    )
    .eq('shop_id', shopId)
    .eq('booking_type', 'app')
    .eq('status', 'done');
  let rows = ((withCompletedAt.data ?? []) as Record<string, unknown>[]) ?? [];
  if (withCompletedAt.error) {
    const withoutCompletedAt = await supabase
      .from('bookings')
      .select(
        'id, payment_method, status, booking_type, updated_at, final_amount_paid_egp, service_price_egp, total_price',
      )
      .eq('shop_id', shopId)
      .eq('booking_type', 'app')
      .eq('status', 'done');
    if (withoutCompletedAt.error) return 0;
    rows = ((withoutCompletedAt.data ?? []) as Record<string, unknown>[]) ?? [];
  }
  const linked = await linkedPosBookingIds(shopId);
  const fromMs = new Date(fromIso).getTime();
  const toMs = new Date(toIso).getTime();
  return rows.reduce((sum, row) => {
    if (linked.has(String(row.id))) return sum;
    if (String(row.status ?? '') !== 'done') return sum;
    if (!isStrictCashPaymentMethod(row.payment_method)) return sum;
    if (!timestampInWindow(bookingCompletedAt(row), fromMs, toMs)) return sum;
    return sum + firstPositiveAmount(row, 'final_amount_paid_egp', 'service_price_egp', 'total_price');
  }, 0);
}

async function fetchDrawerCashOut(shopId: string, fromIso: string, toIso: string): Promise<number> {
  const supabase = getSupabase();
  if (!supabase) return 0;
  const [expensesRes, payrollRes] = await Promise.all([
    supabase.from('shop_expenses').select('amount, created_at, recorded_at').eq('shop_id', shopId),
    supabase
      .from('employee_payroll_records')
      .select('type, amount, date')
      .eq('shop_id', shopId)
      .gte('date', localYmd(new Date(fromIso)))
      .lte('date', localYmd(new Date(toIso))),
  ]);
  const opened = new Date(fromIso).getTime();
  const closed = new Date(toIso).getTime();
  const expenseOut = ((expensesRes.data ?? []) as Record<string, unknown>[]).reduce((sum, row) => {
    const at = new Date(String(row.recorded_at ?? row.created_at ?? '')).getTime();
    if (!Number.isFinite(at) || at < opened || at > closed) return sum;
    return sum + num(row.amount);
  }, 0);
  const wageOut = ((payrollRes.data ?? []) as Record<string, unknown>[]).reduce((sum, row) => {
    if (row.type === 'advance_deduction') return sum;
    return sum + num(row.amount);
  }, 0);
  return expenseOut + wageOut;
}

async function fetchDrawerExpectedForWindow(
  shopId: string,
  openingFloat: number,
  fromIso: string,
  toIso: string,
  shiftId?: string,
): Promise<number> {
  const [cash, appCash, cashOut] = await Promise.all([
    fetchCashWalkInTotal(shopId, fromIso, toIso, shiftId),
    fetchDrawerAppBookingCash(shopId, fromIso, toIso),
    fetchDrawerCashOut(shopId, fromIso, toIso),
  ]);
  return openingFloat + cash + appCash - cashOut;
}

/** Display-only drawer expected: opening float plus cash orders in the shift window. Does not change close math. */
export async function fetchShiftCashExpected(shopId: string, shift: PosShift): Promise<number> {
  const supabase = getSupabase();
  if (!supabase) return shift.systemCashExpected;
  const window = drawerWindowForShift(shift);
  try {
    return await fetchDrawerExpectedForWindow(
      shopId,
      shift.openingCashFloat,
      window.fromIso,
      window.toIso,
      shift.id,
    );
  } catch {
    return shift.systemCashExpected;
  }
}

/** Cash drawer for the Money page: open shift when present, otherwise no-open-shift. */
export async function fetchMoneyDrawerExpected(shopId: string): Promise<{
  shift: PosShift | null;
  expectedCash: number | null;
}> {
  const openShift = await getOpenPosShift(shopId);
  if (!openShift) return { shift: null, expectedCash: null };
  return { shift: openShift, expectedCash: await fetchShiftCashExpected(shopId, openShift) };
}

export async function fetchFinanceReceivables(shopId: string): Promise<FinanceReceivableRow[]> {
  const lines = await fetchFinanceCardDetails(shopId, 'uncollected', new Date(0).toISOString(), new Date().toISOString());
  return lines.map((line) => ({
    id: line.id,
    kind: line.id.startsWith('credit:') ? 'credit' : 'unpaid',
    title: line.title,
    subtitle: line.subtitle,
    amount: line.amount,
    at: line.at,
  }));
}

export async function markFinanceReceivablePaid(row: FinanceReceivableRow): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase is not configured');
  if (row.kind === 'credit') {
    const id = row.id.startsWith('credit:') ? row.id.slice(7) : row.id;
    const { error } = await supabase.from('customer_credits').update({ status: 'settled', amount_due: 0 }).eq('id', id);
    if (error) throw error;
  } else {
    const id = row.id.startsWith('unpaid:') ? row.id.slice(7) : row.id;
    const { error } = await supabase
      .from('pos_orders')
      .update({ payment_status: 'paid', remaining_balance: 0 })
      .eq('id', id);
    if (error) throw error;
  }
  emitDataChange('finance');
}
