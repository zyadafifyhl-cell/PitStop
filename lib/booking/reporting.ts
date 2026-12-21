import { isCashPaymentMethod } from '@/lib/booking/paymentMethod';
import { PLATFORM_FEE_RATE } from '@/lib/booking/offerPricing';
import type { Shop, Booking } from '@/lib/booking/types';
import { APP_BRAND_NAME } from '@/constants/Brand';
import {
  formatReportCancelledValue,
  formatReportCustomerName,
  getReportPrintLabels,
  reportBookingSourceLabel,
} from '@/lib/booking/reportPrintLabels';

export type ReportPreset = '2d' | '3d' | '7d' | '30d' | 'custom';

export type DateRange = {
  start: Date;
  end: Date;
};

export function resolveLastNDaysRange(days: number, now = new Date()): DateRange | null {
  const safeDays = Math.floor(days);
  if (!Number.isFinite(safeDays) || safeDays < 1 || safeDays > 366) return null;
  const end = endOfDay(now);
  const start = startOfDay(now);
  start.setDate(start.getDate() - (safeDays - 1));
  return { start, end };
}

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function endOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
}

function escapeHtml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function safeJsonForHtml(value: unknown): string {
  return JSON.stringify(value).replaceAll('<', '\\u003c');
}

export function estimateDefaultPriceEgp(type: Booking['shopType']): number {
  if (type === 'maintenance') return 650;
  if (type === 'wash') return 220;
  if (type === 'detailing_studio') return 2500;
  if (type === 'winch') return 500;
  return 420;
}

export type NormalizeBookingMoneyOptions = {
  /** When false, missing prices stay 0 instead of inventing catalog defaults (reports). */
  estimateMissing?: boolean;
};

export function normalizeBookingMoney(
  booking: Booking,
  options: NormalizeBookingMoneyOptions = {},
): {
  servicePriceEgp: number;
  platformFeeEgp: number;
  ownerNetEgp: number;
  priceMissing: boolean;
} {
  const estimateMissing = options.estimateMissing !== false;
  const priceMissing =
    booking.servicePriceEgp == null || !Number.isFinite(booking.servicePriceEgp);
  const servicePriceEgp = Math.max(
    0,
    booking.servicePriceEgp ?? (estimateMissing ? estimateDefaultPriceEgp(booking.shopType) : 0),
  );
  const walkIn = booking.bookingType === 'walk_in';
  const fallbackFee = walkIn ? 0 : servicePriceEgp * PLATFORM_FEE_RATE;
  const platformFeeEgp = Math.max(
    0,
    booking.platformFeeEgp ?? (priceMissing && !estimateMissing ? 0 : fallbackFee),
  );
  const ownerNetEgp = Math.max(0, servicePriceEgp - platformFeeEgp);
  return { servicePriceEgp, platformFeeEgp, ownerNetEgp, priceMissing };
}

export function formatEgp(value: number, locale: 'en' | 'ar'): string {
  const safe = Math.round(Number.isFinite(value) ? value : 0);
  return safe.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-EG', {
    style: 'currency',
    currency: 'EGP',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}

const REPORT_GENERATED_AT_OPTIONS: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
};

function stripTimestampSeconds(text: string): string {
  return text.replace(/(\d{1,2}:\d{2}):\d{2}(?!\d)/g, '$1');
}

/** Executive report "Generated at" stamp: date + hour/minute, no seconds. */
export function formatReportGeneratedAt(value: Date | string | number, locale: 'en' | 'ar' = 'en'): string {
  const localeTag = locale === 'ar' ? 'ar-EG' : 'en-EG';
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isNaN(date.getTime())) {
    return date.toLocaleString(localeTag, REPORT_GENERATED_AT_OPTIONS);
  }
  return typeof value === 'string' ? stripTimestampSeconds(value) : String(value);
}

export function dateFromYmdLocal(ymd: string): Date | null {
  const d = new Date(`${ymd}T12:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function toYmdLocal(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function resolvePresetRange(preset: ReportPreset, now = new Date()): DateRange {
  const end = endOfDay(now);
  const start = startOfDay(now);
  const daysBack = preset === '2d' ? 2 : preset === '3d' ? 3 : preset === '7d' ? 7 : 30;
  start.setDate(start.getDate() - (daysBack - 1));
  return { start, end };
}

export function resolveCustomRange(startYmd: string, endYmd: string): DateRange | null {
  const start = dateFromYmdLocal(startYmd);
  const end = dateFromYmdLocal(endYmd);
  if (!start || !end) return null;
  if (start.getTime() > end.getTime()) return null;
  return { start: startOfDay(start), end: endOfDay(end) };
}

export function filterBookingsByRange(bookings: Booking[], range: DateRange): Booking[] {
  return bookings.filter((b) => {
    const time = new Date(b.scheduledAt).getTime();
    if (Number.isNaN(time)) return false;
    return time >= range.start.getTime() && time <= range.end.getTime();
  });
}

/** PDF / revenue totals — completed bookings only (excludes cancelled, no-show, pending, auto-completed). */
export function filterRevenueBookings(bookings: Booking[]): Booking[] {
  return bookings.filter((b) => b.status === 'done' && !b.lifecycleAutoCompleted);
}

export function formatRangeLabel(range: DateRange, locale: 'en' | 'ar'): string {
  const fmt = (d: Date) =>
    d.toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-EG', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  return `${fmt(range.start)} - ${fmt(range.end)}`;
}

function sourceBadgeHtml(sourceLabel: string, isWalkIn: boolean): string {
  const badgeClass = isWalkIn ? 'badge badge-walkin' : 'badge badge-app';
  return `<span class="${badgeClass}">${escapeHtml(sourceLabel)}</span>`;
}

function formatReportPercent(value: number, locale: 'en' | 'ar'): string {
  const safe = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
  return `${safe.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-EG', { maximumFractionDigits: 1 })}%`;
}

export function computeOperationalInsights(params: {
  totalBookings: number;
  /** Completed revenue bookings used for AOV / vehicles (defaults to totalBookings). */
  revenueBookingCount?: number;
  grossRevenue: number;
  appCount: number;
  walkInCount: number;
  appRevenueEgp: number;
  walkInRevenueEgp: number;
  cashRevenueEgp?: number;
  onlineRevenueEgp?: number;
  cancelledNoShowCount: number;
  locale: 'en' | 'ar';
}): {
  aovLabel: string;
  aovValue: string;
  appPctLabel: string;
  appPctValue: string;
  walkInPctLabel: string;
  walkInPctValue: string;
  vehiclesLabel: string;
  vehiclesValue: string;
  appRevenueLabel: string;
  appRevenueValue: string;
  walkInRevenueLabel: string;
  walkInRevenueValue: string;
  cashRevenueLabel: string;
  cashRevenueValue: string;
  onlineRevenueLabel: string;
  onlineRevenueValue: string;
  cancelledLabel: string;
  cancelledValue: string;
} {
  const {
    totalBookings,
    revenueBookingCount,
    grossRevenue,
    appCount,
    walkInCount,
    appRevenueEgp,
    walkInRevenueEgp,
    cashRevenueEgp,
    onlineRevenueEgp,
    cancelledNoShowCount,
    locale,
  } = params;
  const labels = getReportPrintLabels(locale);
  const revenueCount =
    typeof revenueBookingCount === 'number' && Number.isFinite(revenueBookingCount)
      ? Math.max(0, revenueBookingCount)
      : totalBookings;
  const aov = revenueCount > 0 ? grossRevenue / revenueCount : 0;
  const appPct = totalBookings > 0 ? (appCount / totalBookings) * 100 : 0;
  const walkPct = totalBookings > 0 ? (walkInCount / totalBookings) * 100 : 0;

  return {
    aovLabel: labels.aov,
    aovValue: formatEgp(aov, locale),
    appPctLabel: labels.appPct,
    appPctValue: formatReportPercent(appPct, locale),
    walkInPctLabel: labels.walkInPct,
    walkInPctValue: formatReportPercent(walkPct, locale),
    vehiclesLabel: labels.vehiclesServiced,
    vehiclesValue: revenueCount.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-EG'),
    appRevenueLabel: labels.appRevenue,
    appRevenueValue: formatEgp(appRevenueEgp, locale),
    walkInRevenueLabel: labels.walkInRevenue,
    walkInRevenueValue: formatEgp(walkInRevenueEgp, locale),
    cashRevenueLabel: labels.cashRevenue,
    cashRevenueValue: formatEgp(cashRevenueEgp ?? 0, locale),
    onlineRevenueLabel: labels.onlineRevenue,
    onlineRevenueValue: formatEgp(onlineRevenueEgp ?? Math.max(0, grossRevenue - (cashRevenueEgp ?? 0)), locale),
    cancelledLabel: labels.cancelledNoShows,
    cancelledValue: formatReportCancelledValue(locale, cancelledNoShowCount),
  };
}

export function renderOperationalInsightsGridHtml(insights: ReturnType<typeof computeOperationalInsights>): string {
  return `<div class="insights-grid">
      <div class="insight-card">
        <div class="label">${escapeHtml(insights.aovLabel)}</div>
        <div class="value">${escapeHtml(insights.aovValue)}</div>
      </div>
      <div class="insight-card">
        <div class="label">${escapeHtml(insights.appPctLabel)}</div>
        <div class="value">${escapeHtml(insights.appPctValue)}</div>
      </div>
      <div class="insight-card">
        <div class="label">${escapeHtml(insights.walkInPctLabel)}</div>
        <div class="value">${escapeHtml(insights.walkInPctValue)}</div>
      </div>
      <div class="insight-card">
        <div class="label">${escapeHtml(insights.vehiclesLabel)}</div>
        <div class="value">${escapeHtml(insights.vehiclesValue)}</div>
      </div>
      <div class="insight-card">
        <div class="label">${escapeHtml(insights.appRevenueLabel)}</div>
        <div class="value">${escapeHtml(insights.appRevenueValue)}</div>
      </div>
      <div class="insight-card">
        <div class="label">${escapeHtml(insights.walkInRevenueLabel)}</div>
        <div class="value">${escapeHtml(insights.walkInRevenueValue)}</div>
      </div>
      <div class="insight-card">
        <div class="label">${escapeHtml(insights.cashRevenueLabel)}</div>
        <div class="value">${escapeHtml(insights.cashRevenueValue)}</div>
      </div>
      <div class="insight-card">
        <div class="label">${escapeHtml(insights.onlineRevenueLabel)}</div>
        <div class="value">${escapeHtml(insights.onlineRevenueValue)}</div>
      </div>
      <div class="insight-card">
        <div class="label">${escapeHtml(insights.cancelledLabel)}</div>
        <div class="value">${escapeHtml(insights.cancelledValue)}</div>
      </div>
    </div>`;
}

export function buildOwnerReportHtml(params: {
  shop: Shop;
  bookings: Booking[];
  range: DateRange;
  rangeLabel: string;
  generatedAt: Date;
  locale: 'en' | 'ar';
}): string {
  const { shop, bookings, rangeLabel, generatedAt, locale } = params;
  const isAr = locale === 'ar';
  const labels = getReportPrintLabels(locale);

  const sortedBookings = bookings
    .slice()
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));

  const statusCount = { pending: 0, confirmed: 0, done: 0, cancelled: 0, no_show: 0 };
  const typeCount = { maintenance: 0, wash: 0, parts: 0, winch: 0 };
  let walkInCount = 0;
  let appRevenueEgp = 0;
  let walkInRevenueEgp = 0;
  let cashRevenueEgp = 0;
  let onlineRevenueEgp = 0;
  let cancelledNoShowCount = 0;
  let revenueBookingCount = 0;
  let missingPriceCount = 0;
  const totals = { gross: 0, fee: 0, net: 0 };
  const htmlRows: string[] = [];
  const     payloadRows: Array<{
    bookingId: string;
    customerName: string;
    dateText: string;
    serviceType: string;
    amountEgp: number;
    platformFeeEgp: number;
    netEgp: number;
  }> = [];

  for (let idx = 0; idx < sortedBookings.length; idx += 1) {
    const booking = sortedBookings[idx];
    const money = normalizeBookingMoney(booking, { estimateMissing: false });
    const isRevenue = booking.status === 'done' && !booking.lifecycleAutoCompleted;
    if (money.priceMissing && isRevenue) missingPriceCount += 1;

    if (isRevenue) {
      revenueBookingCount += 1;
      totals.gross += money.servicePriceEgp;
      totals.fee += money.platformFeeEgp;
      totals.net += money.ownerNetEgp;
    }

    const isWalkIn = booking.bookingType === 'walk_in';
    if (isRevenue) {
      if (isWalkIn) walkInRevenueEgp += money.servicePriceEgp;
      else appRevenueEgp += money.servicePriceEgp;
      if (isCashPaymentMethod(booking.paymentMethod)) cashRevenueEgp += money.servicePriceEgp;
      else onlineRevenueEgp += money.servicePriceEgp;
    }
    if (booking.status === 'cancelled' || booking.status === 'no_show') {
      cancelledNoShowCount += 1;
    }

    if (booking.status === 'pending' || booking.status === 'confirmed') statusCount.confirmed += 1;
    else if (booking.status === 'done') statusCount.done += 1;
    else if (booking.status === 'cancelled') statusCount.cancelled += 1;
    else if (booking.status === 'no_show') statusCount.no_show += 1;

    if (booking.shopType === 'maintenance') typeCount.maintenance += 1;
    else if (booking.shopType === 'wash') typeCount.wash += 1;
    else if (booking.shopType === 'parts') typeCount.parts += 1;
    else if (booking.shopType === 'winch') typeCount.winch += 1;

    if (isWalkIn) walkInCount += 1;
    const when = new Date(booking.scheduledAt).toLocaleString(isAr ? 'ar-EG' : 'en-EG');
    const sourceLabel = reportBookingSourceLabel(locale, isWalkIn);
    const serviceLabel =
      (isAr ? booking.serviceNameAr || booking.serviceName : booking.serviceName || booking.serviceNameAr) ||
      (isAr ? '—' : '-');
    const moneyCellClass = money.priceMissing ? 'col-money muted-money' : 'col-money';
    const moneyDisplay = money.priceMissing
      ? escapeHtml(labels.priceNotSet)
      : escapeHtml(formatEgp(money.servicePriceEgp, locale));
    const feeDisplay = money.priceMissing
      ? escapeHtml(isAr ? '—' : '-')
      : escapeHtml(formatEgp(money.platformFeeEgp, locale));
    const netDisplay = money.priceMissing
      ? escapeHtml(isAr ? '—' : '-')
      : escapeHtml(formatEgp(money.ownerNetEgp, locale));

    htmlRows.push(`
      <tr data-booking-id="${escapeHtml(booking.id)}" class="${isRevenue ? 'row-revenue' : 'row-ops'}">
        <td class="col-index">${idx + 1}</td>
        <td>${escapeHtml(when)}</td>
        <td>${sourceBadgeHtml(sourceLabel, isWalkIn)}</td>
        <td>${escapeHtml(serviceLabel)}</td>
        <td>${escapeHtml(booking.customerPhone || (isAr ? '—' : '-'))}</td>
        <td>${escapeHtml(booking.carType)}</td>
        <td>${escapeHtml(booking.carColor || (isAr ? '—' : '-'))}</td>
        <td><span class="status-pill status-${escapeHtml(booking.status)}">${escapeHtml(booking.status)}</span></td>
        <td class="${moneyCellClass}">${moneyDisplay}</td>
        <td class="col-money col-fee">${feeDisplay}</td>
        <td class="col-money col-net">${netDisplay}</td>
      </tr>`);

    payloadRows.push({
      bookingId: booking.id,
      customerName: formatReportCustomerName(booking.customerName),
      dateText: when,
      serviceType: sourceLabel,
      amountEgp: money.servicePriceEgp,
      platformFeeEgp: money.platformFeeEgp,
      netEgp: money.ownerNetEgp,
    });
  }

  const rows = htmlRows.join('');
  const appCount = bookings.length - walkInCount;

  const generatedLabel = formatReportGeneratedAt(generatedAt, locale);
  const reportPayload = safeJsonForHtml({
    shopName: isAr ? shop.nameAr : shop.name,
    reportTitle: labels.bookingsTitle,
    rangeLabel,
    generatedAt: generatedLabel,
    locale,
    totals: {
      gross: totals.gross,
      fee: totals.fee,
      net: totals.net,
    },
    insights: {
      totalBookings: bookings.length,
      revenueBookingCount,
      grossRevenue: totals.gross,
      appCount: bookings.length - walkInCount,
      walkInCount,
      appRevenueEgp,
      walkInRevenueEgp,
      cashRevenueEgp,
      onlineRevenueEgp,
      cancelledNoShowCount,
      missingPriceCount,
    },
    rows: payloadRows,
  });

  const reportTitle = labels.bookingsTitle;
  const shopLabel = labels.shop;
  const periodLabel = labels.dateRange;
  const generatedLabelKey = labels.generatedAt;
  const insights = computeOperationalInsights({
    totalBookings: bookings.length,
    revenueBookingCount,
    grossRevenue: totals.gross,
    appCount: bookings.length - walkInCount,
    walkInCount,
    appRevenueEgp,
    walkInRevenueEgp,
    cashRevenueEgp,
    onlineRevenueEgp,
    cancelledNoShowCount,
    locale,
  });
  const insightsTitle = labels.operationalInsights;
  const missingPriceNote =
    missingPriceCount > 0
      ? `<p class="report-note">${escapeHtml(
          labels.missingPricesNote.replace('{count}', String(missingPriceCount)),
        )}</p>`
      : '';
  const revenueNote = `<p class="report-note">${escapeHtml(labels.revenueCompletedOnlyNote)}</p>`;

  return `<!doctype html>
<html lang="${isAr ? 'ar' : 'en'}" dir="${isAr ? 'rtl' : 'ltr'}">
<head>
  <meta charset="utf-8" />
  <meta name="color-scheme" content="light" />
  <title>${escapeHtml(reportTitle)}</title>
  <style>
    :root {
      color-scheme: light;
      --radius: 0;
      --navy: #0F172A;
      --slate: #111827;
      --slate-soft: #64748B;
      --contrast: #FFFFFF;
      --green: #0F172A;
      --ink: #0f172a;
      --muted: #64748b;
      --line: #E2E8F0;
      --surface: #f8fafc;
      --surface-alt: #f1f5f9;
      --card-shadow: 0 1px 2px rgba(8, 13, 26, 0.06), 0 8px 24px rgba(8, 13, 26, 0.06);
    }
    * { box-sizing: border-box; border-radius: 0 !important; }
    html, body {
      margin: 0;
      min-height: 100%;
      height: auto;
      overflow-y: auto;
      -webkit-overflow-scrolling: touch;
      background: #ffffff !important;
      color: var(--ink) !important;
    }
    body {
      font-family: 'Inter', 'Segoe UI', system-ui, -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, sans-serif;
      padding: 0 0 32px;
      letter-spacing: -0.01em;
    }
    .report-shell { max-width: 980px; margin: 0 auto; padding: 28px 28px 0; }
    .report-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 20px;
      padding: 22px 24px;
      background: var(--navy);
      box-shadow: var(--card-shadow);
      margin-bottom: 22px;
    }
    .brand { display: flex; align-items: center; gap: 14px; min-width: 0; }
    .brand-mark {
      width: 46px;
      height: 46px;
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.20);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .brand-mark svg { display: block; }
    .brand-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .brand-name {
      font-size: 26px;
      font-weight: 800;
      line-height: 1;
      letter-spacing: -0.04em;
      color: #ffffff !important;
    }
    .brand-name span { color: var(--contrast) !important; }
    .brand-sub {
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: rgba(197, 209, 227, 0.82) !important;
    }
    .header-copy { text-align: ${isAr ? 'left' : 'right'}; min-width: 0; }
    .header-copy h1 {
      margin: 0 0 6px;
      font-size: 18px;
      font-weight: 700;
      color: #ffffff !important;
      letter-spacing: -0.02em;
    }
    .header-copy .doc-type {
      font-size: 12px;
      font-weight: 600;
      color: rgba(197, 209, 227, 0.78) !important;
      text-transform: uppercase;
      letter-spacing: 0.08em;
    }
    .meta-panel {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 22px;
    }
    .meta-item {
      padding: 14px 16px;
      background: var(--surface);
      border: 1px solid var(--line);
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
    }
    .meta-label {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--muted) !important;
      margin-bottom: 6px;
    }
    .meta-value {
      font-size: 14px;
      font-weight: 600;
      line-height: 1.45;
      color: var(--ink) !important;
      word-break: break-word;
    }
    .section-title {
      margin: 0 0 12px;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--muted) !important;
    }
    .stats-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(120px, 1fr));
      gap: 10px;
      margin-bottom: 22px;
    }
    .stat-card {
      padding: 12px 14px;
      background: #ffffff !important;
      border: 1px solid var(--line);
      box-shadow: var(--card-shadow);
    }
    .stat-card .label {
      color: var(--muted) !important;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }
    .stat-card .value {
      font-weight: 800;
      margin-top: 6px;
      font-size: 20px;
      color: var(--ink) !important;
      letter-spacing: -0.03em;
    }
    .financial-summary {
      display: grid;
      grid-template-columns: repeat(3, minmax(160px, 1fr));
      gap: 12px;
      margin-bottom: 24px;
    }
    .metric-card {
      padding: 16px 18px;
      background: var(--surface) !important;
      border: 1px solid var(--line);
      box-shadow: var(--card-shadow);
    }
    .metric-card .label {
      color: var(--muted) !important;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
    }
    .metric-card .value {
      font-weight: 800;
      margin-top: 8px;
      font-size: 24px;
      color: var(--ink) !important;
      letter-spacing: -0.03em;
    }
    .metric-card--net {
      background: linear-gradient(145deg, var(--navy) 0%, var(--slate) 100%) !important;
      border: 1px solid #E2E8F0;
      box-shadow: 0 10px 28px rgba(8, 13, 26, 0.18);
    }
    .metric-card--net .label,
    .metric-card--net .value {
      color: #FFFFFF !important;
    }
    .metric-card--net .value { font-size: 26px; }
    .insights-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 24px;
    }
    .insight-card {
      padding: 14px 16px;
      background: #ffffff !important;
      border: 1px solid var(--line);
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
    }
    .insight-card .label {
      color: var(--muted) !important;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      margin-bottom: 8px;
    }
    .insight-card .value {
      font-size: 18px;
      font-weight: 700;
      line-height: 1.35;
      color: var(--ink) !important;
      letter-spacing: -0.02em;
      word-break: break-word;
    }
    .report-note {
      margin: -8px 0 18px;
      font-size: 12px;
      font-weight: 600;
      color: var(--muted) !important;
      line-height: 1.45;
    }
    .muted-money { color: var(--muted) !important; font-style: italic; }
    .row-ops td { opacity: 0.92; }
    .table-wrap {
      width: 100%;
      overflow: hidden;
      border: 1px solid var(--line);
      box-shadow: var(--card-shadow);
      background: #ffffff !important;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      background: #ffffff !important;
      table-layout: fixed;
    }
    th, td {
      border: none;
      border-bottom: 1px solid var(--line);
      padding: 11px 10px;
      font-size: 11px;
      text-align: ${isAr ? 'right' : 'left'};
      white-space: normal;
      word-break: break-word;
      overflow-wrap: anywhere;
      color: var(--ink) !important;
      vertical-align: middle;
    }
    th {
      background: var(--surface-alt) !important;
      color: #64748B !important;
      font-weight: 700;
      font-size: 10px;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      position: sticky;
      top: 0;
      z-index: 1;
    }
    tbody tr:last-child td { border-bottom: none; }
    tbody tr:nth-child(even) td { background: #fafbfc !important; }
    tbody tr:nth-child(odd) td { background: #ffffff !important; }
    .col-index, .col-money { font-variant-numeric: tabular-nums; }
    .col-money { font-weight: 600; white-space: nowrap; }
    .col-fee { color: #64748b !important; }
    .col-net { color: #0F172A !important; font-weight: 700; }
    .badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 4px 10px;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      white-space: nowrap;
    }
    .badge-app {
      background: #F1F5F9 !important;
      color: #0F172A !important;
      border: 1px solid #E2E8F0;
    }
    .badge-walkin {
      background: rgba(100, 116, 139, 0.12) !important;
      color: #64748B !important;
      border: 1px solid rgba(100, 116, 139, 0.22);
    }
    .status-pill {
      display: inline-flex;
      padding: 3px 8px;
      font-size: 10px;
      font-weight: 700;
      text-transform: capitalize;
      background: #F1F5F9;
      color: #0F172A;
    }
    .status-done { background: #0F172A !important; color: #FFFFFF !important; }
    .status-cancelled { background: #F1F5F9 !important; color: #64748B !important; }
    .status-pending { background: #F1F5F9 !important; color: #64748B !important; }
    .status-confirmed { background: #E2E8F0 !important; color: #0F172A !important; }
    .empty-row td {
      text-align: center;
      padding: 28px 16px;
      color: var(--muted) !important;
      font-size: 13px;
    }
    @media print {
      html, body, table, td, th, .metric-card, .metric-card--net, .metric-card--net .label, .metric-card--net .value, .stat-card, .report-header, .badge {
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      .metric-card--net .label,
      .metric-card--net .value {
        color: #FFFFFF !important;
      }
      body { padding: 0; }
      .report-shell { padding: 12px 12px 0; max-width: none; }
      .report-header { break-inside: avoid; }
      .financial-summary, .stats-grid, .insights-grid { break-inside: avoid; }
    }
    @media (max-width: 760px) {
      .meta-panel, .stats-grid, .financial-summary, .insights-grid { grid-template-columns: 1fr; }
      .report-header { flex-direction: column; }
      .header-copy { text-align: ${isAr ? 'right' : 'left'}; width: 100%; }
    }
  </style>
</head>
<body>
  <script id="pitstop-report-payload" type="application/json">${reportPayload}</script>
  <div class="report-shell">
    <header class="report-header">
      <div class="brand">
        <div class="brand-mark" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M4 14h16l-1.2 4H5.2L4 14Z" fill="#FFFFFF" opacity="0.95"/>
            <path d="M6 10h12l-1.5 4H7.5L6 10Z" fill="#94A3B8"/>
            <circle cx="7.5" cy="18.5" r="1.6" fill="#ffffff"/>
            <circle cx="16.5" cy="18.5" r="1.6" fill="#ffffff"/>
          </svg>
        </div>
        <div class="brand-text">
          <div class="brand-name">Pit<span>Stop</span></div>
          <div class="brand-sub">${escapeHtml(APP_BRAND_NAME.replace(/^PitStop\s*/i, '').trim() || 'Executive Report')}</div>
        </div>
      </div>
      <div class="header-copy">
        <div class="doc-type">${escapeHtml(labels.executiveTitle)}</div>
        <h1>${escapeHtml(reportTitle)}</h1>
      </div>
    </header>

    <section class="meta-panel">
      <div class="meta-item">
        <div class="meta-label">${shopLabel}</div>
        <div class="meta-value">${escapeHtml(isAr ? shop.nameAr : shop.name)}</div>
      </div>
      <div class="meta-item">
        <div class="meta-label">${periodLabel}</div>
        <div class="meta-value">${escapeHtml(rangeLabel)}</div>
      </div>
      <div class="meta-item">
        <div class="meta-label">${generatedLabelKey}</div>
        <div class="meta-value">${escapeHtml(generatedLabel)}</div>
      </div>
    </section>

    <h2 class="section-title">${escapeHtml(labels.operationsSummary)}</h2>
    <div class="stats-grid">
      <div class="stat-card"><div class="label">${escapeHtml(labels.totalBookings)}</div><div class="value">${bookings.length}</div></div>
      <div class="stat-card"><div class="label">${escapeHtml(labels.done)}</div><div class="value">${statusCount.done}</div></div>
      <div class="stat-card"><div class="label">${escapeHtml(labels.appBookings)}</div><div class="value">${appCount}</div></div>
      <div class="stat-card"><div class="label">${escapeHtml(labels.walkInPos)}</div><div class="value">${walkInCount}</div></div>
      <div class="stat-card"><div class="label">${escapeHtml(labels.confirmed)}</div><div class="value">${statusCount.confirmed}</div></div>
      <div class="stat-card"><div class="label">${escapeHtml(labels.cancelled)}</div><div class="value">${statusCount.cancelled}</div></div>
      <div class="stat-card"><div class="label">${escapeHtml(labels.noShow)}</div><div class="value">${statusCount.no_show}</div></div>
      <div class="stat-card"><div class="label">${escapeHtml(labels.washPartsWinch)}</div><div class="value">${typeCount.wash + typeCount.parts + typeCount.winch + typeCount.maintenance}</div></div>
    </div>

    <h2 class="section-title">${escapeHtml(labels.financialSummary)}</h2>
    ${revenueNote}
    ${missingPriceNote}
    <div class="financial-summary">
      <div class="metric-card" data-metric="gross">
        <div class="label">${escapeHtml(labels.grossRevenue)}</div>
        <div class="value">${formatEgp(totals.gross, locale)}</div>
      </div>
      <div class="metric-card" data-metric="fee">
        <div class="label">${escapeHtml(labels.platformFee)}</div>
        <div class="value">${formatEgp(totals.fee, locale)}</div>
      </div>
      <div class="metric-card metric-card--net" data-metric="net">
        <div class="label">${escapeHtml(labels.netEarnings)}</div>
        <div class="value">${formatEgp(totals.net, locale)}</div>
      </div>
    </div>

    <h2 class="section-title">${escapeHtml(insightsTitle)}</h2>
    ${renderOperationalInsightsGridHtml(insights)}

    <h2 class="section-title">${escapeHtml(labels.bookingLedger)}</h2>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th style="width:4%">#</th>
            <th style="width:12%">${escapeHtml(labels.tableScheduled)}</th>
            <th style="width:7%">${escapeHtml(labels.tableSource)}</th>
            <th style="width:11%">${escapeHtml(labels.tableService)}</th>
            <th style="width:11%">${escapeHtml(labels.tableCustomerPhone)}</th>
            <th style="width:9%">${escapeHtml(labels.tableCarType)}</th>
            <th style="width:7%">${escapeHtml(labels.tableColor)}</th>
            <th style="width:8%">${escapeHtml(labels.tableStatus)}</th>
            <th style="width:10%">${escapeHtml(labels.tableServicePrice)}</th>
            <th style="width:10%">${escapeHtml(labels.tablePlatformFee)}</th>
            <th style="width:11%">${escapeHtml(labels.tableOwnerNet)}</th>
          </tr>
        </thead>
        <tbody>
          ${rows || `<tr class="empty-row"><td colspan="11">${escapeHtml(labels.noBookingsPeriod)}</td></tr>`}
        </tbody>
      </table>
    </div>
  </div>
</body>
</html>`;
}

function deferReportWork(): Promise<void> {
  return new Promise((resolve) => {
    const maybeGlobal = globalThis as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    };
    if (typeof maybeGlobal.requestIdleCallback === 'function') {
      maybeGlobal.requestIdleCallback(() => resolve(), { timeout: 120 });
      return;
    }
    setTimeout(resolve, 0);
  });
}

export async function buildOwnerReportHtmlDeferred(params: {
  shop: Shop;
  bookings: Booking[];
  range: DateRange;
  rangeLabel: string;
  generatedAt: Date;
  locale: 'en' | 'ar';
}): Promise<string> {
  await deferReportWork();
  return buildOwnerReportHtml(params);
}
