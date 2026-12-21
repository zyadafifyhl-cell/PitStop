import type { Locale } from '@/lib/i18n/strings';
import { tp, translate } from '@/lib/i18n/strings';
import { toTitleCaseLabelTrimmed } from '@/lib/text/titleCaseLabel';

export type ReportPrintLabels = {
  executiveTitle: string;
  shop: string;
  dateRange: string;
  generatedAt: string;
  grossRevenue: string;
  platformFee: string;
  netEarnings: string;
  operationalInsights: string;
  aov: string;
  channelSplit: string;
  appPct: string;
  walkInPct: string;
  vehiclesServiced: string;
  appRevenue: string;
  walkInRevenue: string;
  cashRevenue: string;
  onlineRevenue: string;
  cancelledNoShows: string;
  bookingsUnit: string;
  tableBookingId: string;
  tableCustomer: string;
  tableDate: string;
  tableType: string;
  tableRevenue: string;
  emptyRows: string;
  badgeApp: string;
  badgeWalkIn: string;
  bookingsTitle: string;
  operationsSummary: string;
  financialSummary: string;
  bookingLedger: string;
  totalBookings: string;
  done: string;
  appBookings: string;
  walkInPos: string;
  confirmed: string;
  cancelled: string;
  noShow: string;
  maintenance: string;
  washPartsWinch: string;
  tableScheduled: string;
  tableSource: string;
  tableService: string;
  tableCustomerPhone: string;
  tableCarType: string;
  tableColor: string;
  tableStatus: string;
  tableServicePrice: string;
  tablePlatformFee: string;
  tableOwnerNet: string;
  noBookingsPeriod: string;
  priceNotSet: string;
  missingPricesNote: string;
  revenueCompletedOnlyNote: string;
};

export function getReportPrintLabels(locale: Locale): ReportPrintLabels {
  return {
    executiveTitle: translate(locale, 'report_print_executive_title'),
    shop: translate(locale, 'report_print_shop'),
    dateRange: translate(locale, 'report_print_date_range'),
    generatedAt: translate(locale, 'report_print_generated_at'),
    grossRevenue: translate(locale, 'report_print_gross_revenue'),
    platformFee: translate(locale, 'report_print_platform_fee'),
    netEarnings: translate(locale, 'report_print_net_earnings'),
    operationalInsights: translate(locale, 'report_print_operational_insights'),
    aov: translate(locale, 'report_print_aov'),
    channelSplit: translate(locale, 'report_print_channel_split'),
    appPct: translate(locale, 'report_print_app_pct'),
    walkInPct: translate(locale, 'report_print_walk_in_pct'),
    vehiclesServiced: translate(locale, 'report_print_vehicles_serviced'),
    appRevenue: translate(locale, 'report_print_app_revenue'),
    walkInRevenue: translate(locale, 'report_print_walk_in_revenue'),
    cashRevenue: translate(locale, 'report_print_cash_revenue'),
    onlineRevenue: translate(locale, 'report_print_online_revenue'),
    cancelledNoShows: translate(locale, 'report_print_cancelled_no_shows'),
    bookingsUnit: translate(locale, 'report_print_bookings_unit'),
    tableBookingId: translate(locale, 'report_print_table_booking_id'),
    tableCustomer: translate(locale, 'report_print_table_customer'),
    tableDate: translate(locale, 'report_print_table_date'),
    tableType: translate(locale, 'report_print_table_type'),
    tableRevenue: translate(locale, 'report_print_table_revenue'),
    emptyRows: translate(locale, 'report_print_empty_rows'),
    badgeApp: translate(locale, 'report_print_badge_app'),
    badgeWalkIn: translate(locale, 'report_print_badge_walk_in'),
    bookingsTitle: translate(locale, 'report_print_bookings_title'),
    operationsSummary: translate(locale, 'report_print_operations_summary'),
    financialSummary: translate(locale, 'report_print_financial_summary'),
    bookingLedger: translate(locale, 'report_print_booking_ledger'),
    totalBookings: translate(locale, 'report_print_total_bookings'),
    done: translate(locale, 'report_print_done'),
    appBookings: translate(locale, 'report_print_app_bookings'),
    walkInPos: translate(locale, 'report_print_walk_in_pos'),
    confirmed: translate(locale, 'report_print_confirmed'),
    cancelled: translate(locale, 'report_print_cancelled'),
    noShow: translate(locale, 'report_print_no_show'),
    maintenance: translate(locale, 'report_print_maintenance'),
    washPartsWinch: translate(locale, 'report_print_jobs_by_type'),
    tableScheduled: translate(locale, 'report_print_table_scheduled'),
    tableSource: translate(locale, 'report_print_table_source'),
    tableService: translate(locale, 'report_print_table_service'),
    tableCustomerPhone: translate(locale, 'report_print_table_customer_phone'),
    tableCarType: translate(locale, 'report_print_table_car_type'),
    tableColor: translate(locale, 'report_print_table_color'),
    tableStatus: translate(locale, 'report_print_table_status'),
    tableServicePrice: translate(locale, 'report_print_table_service_price'),
    tablePlatformFee: translate(locale, 'report_print_table_platform_fee'),
    tableOwnerNet: translate(locale, 'report_print_table_owner_net'),
    noBookingsPeriod: translate(locale, 'report_print_no_bookings_period'),
    priceNotSet: translate(locale, 'report_print_price_not_set'),
    missingPricesNote: translate(locale, 'report_print_missing_prices_note'),
    revenueCompletedOnlyNote: translate(locale, 'report_print_revenue_completed_only'),
  };
}

export function formatReportChannelSplitValue(
  locale: Locale,
  appPct: string,
  walkPct: string,
): string {
  return tp(locale, 'report_print_channel_value', { appPct, walkPct });
}

export function formatReportCancelledValue(locale: Locale, count: number): string {
  const countText = count.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-EG');
  return tp(locale, 'report_print_cancelled_value', { count: countText });
}

export function reportBookingSourceLabel(locale: Locale, isWalkIn: boolean): string {
  return isWalkIn
    ? translate(locale, 'report_print_badge_walk_in')
    : translate(locale, 'report_print_badge_app');
}

const REPORT_CUSTOMER_PLACEHOLDERS = new Set([
  'walk_in',
  'walk-in',
  'walk in',
  'n/a',
  'na',
  'none',
  'null',
  'undefined',
  '-',
  '—',
]);

/** Title Case customer name for report tables. Blank when missing or a placeholder. */
export function formatReportCustomerName(value: string | null | undefined): string {
  const trimmed = toTitleCaseLabelTrimmed(value);
  if (!trimmed) return '';
  if (REPORT_CUSTOMER_PLACEHOLDERS.has(trimmed.toLowerCase())) return '';
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(trimmed)) {
    return '';
  }
  return trimmed;
}
