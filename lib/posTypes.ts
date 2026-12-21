export type PosCarType = 'sedan' | 'suv' | 'truck' | 'hatchback' | 'coupe' | 'van' | 'other';

export type PosOrderSource = 'walk_in' | 'pitstop_app';

export type PosOrderStatus = 'completed' | 'cancelled';

export type PosShiftStatus = 'open' | 'closed';

export type ShopExpenseCategory =
  | 'raw_materials'
  | 'utilities'
  | 'labor_advance'
  | 'staff_advance'
  | 'staff_wage'
  | 'tea_food'
  | 'maintenance'
  | 'rent'
  | 'other';

/** `today`, `week`, or a calendar month such as `month:2026-10`. */
export type ShopAnalyticsTimeframe = 'today' | 'week' | `month:${number}-${string}`;

export type FinanceTrendPoint = {
  key: string;
  label: string;
  revenue: number;
  expenses: number;
};

export type FinanceActivityKind = 'sale' | 'supplies' | 'payroll' | 'rent' | 'fee' | 'operations';

export type FinanceSaleTender = 'cash' | 'visa' | 'online';

export type FinanceActivityRow = {
  id: string;
  at?: string;
  description: string;
  category: FinanceActivityKind;
  status: 'paid' | 'pending' | 'posted';
  amount: number;
  direction: 'in' | 'out';
  source?: 'walk_in' | 'app';
  tender?: FinanceSaleTender;
  carModel?: string;
  customerName?: string;
  serviceName?: string;
  serviceNameAr?: string;
  employeeName?: string;
  note?: string;
  expenseCategory?: string;
  payrollType?: PayrollRecordType;
};

export type FinanceReceivableRow = {
  id: string;
  kind: 'unpaid' | 'credit';
  title: string;
  subtitle?: string;
  amount: number;
  at?: string;
};

export type FinanceCardId = 'sales' | 'expenses' | 'payroll' | 'profit' | 'uncollected';

export type FinanceDetailLine = {
  id: string;
  title: string;
  subtitle?: string;
  amount: number;
  at?: string;
};

export type PosPaymentStatus = 'paid' | 'unpaid';

export type PosPaymentMethod = 'cash' | 'instapay' | 'credit';

export type PayrollRecordType = 'daily_wage' | 'commission' | 'advance_deduction' | 'monthly_salary';

export type InventoryKind = 'retail' | 'supply';

export type ShopPosCustomer = {
  id: string;
  shopId: string;
  phone: string;
  fullName: string;
  licensePlate?: string;
  carType: string;
  totalVisits: number;
  lastVisitAt?: string;
  notes?: string;
};

export type PosShift = {
  id: string;
  shopId: string;
  openedAt: string;
  closedAt?: string;
  openedBy?: string;
  closedBy?: string;
  openingCashFloat: number;
  systemCashExpected: number;
  actualCashCounted?: number;
  cashDifference: number;
  status: PosShiftStatus;
};

export type PosWorkflowStage = 'in_progress' | 'curing_inspection' | 'ready_for_delivery';

export type PosJobOrder = {
  id: string;
  shopId: string;
  carType: string;
  price: number;
  depositPaid: number;
  remainingBalance: number;
  carChassisNumber?: string;
  estimatedDeliveryDate?: string;
  workflowStage: PosWorkflowStage;
  createdAt: string;
  notes?: string;
  customerName?: string;
  customerPhone?: string;
};

export const POS_WORKFLOW_STAGES: PosWorkflowStage[] = [
  'in_progress',
  'curing_inspection',
  'ready_for_delivery',
];

export type PosOrderItemInput = {
  productId: string;
  quantity: number;
  unitPrice: number;
};

export type ShopFinancials = {
  walkInRevenue: number;
  appBookingRevenue: number;
  accessorySales: number;
  rawMaterialPurchases: number;
  operatingExpenses: number;
  rent: number;
  payrollAndAdvances: number;
  pitstopCommissions: number;
  pitstopFeesDue: number;
  netProfit: number;
};

export type PeakHourBucket = {
  hour: number;
  count: number;
  isPeak: boolean;
};

export type PeakWeekdayBucket = {
  weekday: number;
  label: string;
  count: number;
};

export const POS_CAR_TYPES: PosCarType[] = [
  'sedan',
  'suv',
  'truck',
  'hatchback',
  'coupe',
  'van',
  'other',
];

export type ShopAnalytics = {
  totalSales: number;
  walkInSales: number;
  appBookingSales: number;
  washRevenue: number;
  accessorySales: number;
  operatingExpenses: number;
  rawMaterials: number;
  operations: number;
  rent: number;
  payroll: number;
  employeeCommissions: number;
  pitstopFees: number;
  appCommission: number;
  pitstopFeesDue: number;
  uncollected: number;
  unpaidOrders: number;
  pendingCredits: number;
  netProfit: number;
  usedFallbackRange: boolean;
  isDemo: boolean;
};

export const EMPTY_SHOP_ANALYTICS: ShopAnalytics = {
  totalSales: 0,
  walkInSales: 0,
  appBookingSales: 0,
  washRevenue: 0,
  accessorySales: 0,
  operatingExpenses: 0,
  rawMaterials: 0,
  operations: 0,
  rent: 0,
  payroll: 0,
  employeeCommissions: 0,
  pitstopFees: 0,
  appCommission: 0,
  pitstopFeesDue: 0,
  uncollected: 0,
  unpaidOrders: 0,
  pendingCredits: 0,
  netProfit: 0,
  usedFallbackRange: false,
  isDemo: false,
};

export const DEMO_SHOP_ANALYTICS: ShopAnalytics = {
  totalSales: 4280,
  walkInSales: 2650,
  appBookingSales: 1630,
  washRevenue: 3710,
  accessorySales: 570,
  operatingExpenses: 940,
  rawMaterials: 620,
  operations: 320,
  rent: 350,
  payroll: 1100,
  employeeCommissions: 180,
  pitstopFees: 245,
  appCommission: 245,
  pitstopFeesDue: 245,
  uncollected: 850,
  unpaidOrders: 600,
  pendingCredits: 250,
  netProfit: 1645,
  usedFallbackRange: false,
  isDemo: true,
};

export const EMPTY_SHOP_FINANCIALS: ShopFinancials = {
  walkInRevenue: 0,
  appBookingRevenue: 0,
  accessorySales: 0,
  rawMaterialPurchases: 0,
  operatingExpenses: 0,
  rent: 0,
  payrollAndAdvances: 0,
  pitstopCommissions: 0,
  pitstopFeesDue: 0,
  netProfit: 0,
};
