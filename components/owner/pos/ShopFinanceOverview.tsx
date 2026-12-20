import FontAwesome from '@expo/vector-icons/FontAwesome';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

import { BOXED_OVERLAY } from '@/constants/Theme';
import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';
import { formatEgp } from '@/lib/booking/reporting';
import { useDataChanges } from '@/lib/data/dataChanges';
import type { TranslationKey } from '@/lib/i18n/strings';
import {
  deleteShopExpense,
  fetchFinanceActivity,
  fetchFinanceCardDetails,
  fetchFinanceReceivables,
  fetchFinanceTrend,
  getOpenPosShift,
  markFinanceReceivablePaid,
  monthTimeframeDate,
  rangeForAnalyticsTimeframe,
  recentMonthTimeframes,
} from '@/lib/posRepository';
import type {
  FinanceActivityKind,
  FinanceActivityRow,
  FinanceCardId,
  FinanceDetailLine,
  FinanceReceivableRow,
  FinanceTrendPoint,
  PosShift,
  ShopAnalytics,
  ShopAnalyticsTimeframe,
} from '@/lib/posTypes';
import { showCustomConfirm } from '@/lib/ui/CustomConfirmProvider';
import { OverlayPortal } from '@/lib/ui/overlayPortal';
import { userAlert } from '@/lib/ui/userAlert';

const NAVY = '#0d2040';
const CARD_RADIUS = 14;

function financePeriodLabel(
  timeframe: ShopAnalyticsTimeframe,
  locale: 'en' | 'ar',
  todayLabel: string,
  weekLabel: string,
  thisMonthLabel: string,
) {
  if (timeframe === 'today') return todayLabel;
  if (timeframe === 'week') return weekLabel;
  const date = monthTimeframeDate(timeframe);
  if (!date) return thisMonthLabel;
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-US', {
    month: 'long',
    year: 'numeric',
  }).format(date);
}

type Props = {
  shopId?: string;
  analytics: ShopAnalytics;
  loading?: boolean;
  timeframe: ShopAnalyticsTimeframe;
  onTimeframeChange: (timeframe: ShopAnalyticsTimeframe) => void;
  onRecordSale?: () => void;
  onLogExpense?: () => void;
  onLogPayroll?: () => void;
  onEndShift?: () => void;
  onChanged?: () => void;
};

export function ShopFinanceOverview({
  shopId,
  analytics,
  loading,
  timeframe,
  onTimeframeChange,
  onLogExpense,
  onLogPayroll,
  onEndShift,
  onChanged,
}: Props) {
  const theme = useAppTheme();
  const { t, locale, isRTL } = useI18n();
  const { width } = useWindowDimensions();
  const desktop = width >= 960;
  const tablet = width >= 760;
  const profitPositive = analytics.netProfit >= 0;
  const [openCard, setOpenCard] = useState<FinanceCardId | null>(null);
  const [rangeOpen, setRangeOpen] = useState(false);
  const [chartMode, setChartMode] = useState<'weekly' | 'monthly'>('weekly');
  const [trend, setTrend] = useState<FinanceTrendPoint[]>([]);
  const [activity, setActivity] = useState<FinanceActivityRow[]>([]);
  const [receivables, setReceivables] = useState<FinanceReceivableRow[]>([]);
  const [shift, setShift] = useState<PosShift | null>(null);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const monthChoices = useMemo(() => recentMonthTimeframes(12), []);
  const range = useMemo(() => rangeForAnalyticsTimeframe(timeframe), [timeframe]);
  const periodLabel = financePeriodLabel(
    timeframe,
    locale,
    t('pos_finance_today'),
    t('pos_finance_week'),
    t('pos_finance_month'),
  );
  const totalCosts = analytics.operatingExpenses + analytics.payroll + analytics.rent + analytics.pitstopFees;
  const margin = analytics.totalSales > 0 ? (analytics.netProfit / analytics.totalSales) * 100 : 0;

  async function reloadBoard() {
    if (!shopId || analytics.isDemo) {
      setTrend(demoTrend(analytics, chartMode, locale));
      setActivity(demoActivity(analytics));
      setReceivables(demoReceivables(analytics));
      setShift(null);
      return;
    }
    const fromIso = range.from.toISOString();
    const toIso = range.to.toISOString();
    const [nextTrend, nextActivity, nextReceivables, nextShift] = await Promise.all([
      fetchFinanceTrend(shopId, fromIso, toIso, chartMode, locale),
      fetchFinanceActivity(shopId, fromIso, toIso),
      fetchFinanceReceivables(shopId),
      getOpenPosShift(shopId),
    ]);
    setTrend(nextTrend);
    setActivity(nextActivity);
    setReceivables(nextReceivables);
    setShift(nextShift);
  }

  useEffect(() => {
    void reloadBoard();
  }, [shopId, analytics, timeframe, chartMode, locale, range.from, range.to]);

  useDataChanges(['finance', 'bookings'], () => {
    void reloadBoard();
  });

  function onMarkPaid(row: FinanceReceivableRow) {
    if (analytics.isDemo) return;
    showCustomConfirm({
      title: t('pos_finance_mark_paid'),
      message: `${row.subtitle || row.title} · ${formatEgp(row.amount, locale)}`,
      confirmLabel: t('pos_finance_mark_paid'),
      cancelLabel: t('alert_cancel'),
      onConfirm: async () => {
        setMarkingId(row.id);
        try {
          await markFinanceReceivablePaid(row);
          setReceivables((current) => current.filter((item) => item.id !== row.id));
          onChanged?.();
        } catch {
          userAlert(t('pos_finance_uncollected_title'), t('pos_finance_mark_paid_fail'));
        } finally {
          setMarkingId(null);
        }
      },
    });
  }

  function onExport() {
    const rows = [
      ['Period', periodLabel],
      ['Total sales', String(analytics.totalSales)],
      ['Walk-in cash', String(analytics.walkInSales)],
      ['PitStop app', String(analytics.appBookingSales)],
      ['Expenses', String(analytics.operatingExpenses)],
      ['Payroll', String(analytics.payroll)],
      ['Rent', String(analytics.rent)],
      ['PitStop fees', String(analytics.pitstopFees)],
      ['Net profit', String(analytics.netProfit)],
      [],
      ['Date', 'Description', 'Category', 'Status', 'Amount'],
      ...activity.map((row) => [
        row.at ? new Date(row.at).toISOString() : '',
        activityDescription(row, t),
        categoryLabel(row.category, t),
        statusLabel(row.status, t),
        String(row.direction === 'out' ? -row.amount : row.amount),
      ]),
    ];
    const csv = `\uFEFF${rows.map((cols) => cols.map(csvCell).join(',')).join('\n')}`;
    const filename = `pitstop-money-${timeframe.replace(':', '-')}.csv`;
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.click();
      URL.revokeObjectURL(url);
    }
  }

  return (
    <View style={styles.page}>
      <View style={[styles.header, isRTL && styles.rowRtl, !tablet && styles.headerStack]}>
        <View style={styles.headerCopy}>
          <Text style={[styles.kicker, { color: theme.textMuted }, isRTL && styles.rtl]}>{t('owner_group_money')}</Text>
          <Text style={[styles.title, { color: theme.text }, isRTL && styles.rtl]}>{t('pos_finance_title')}</Text>
          <Text style={[styles.lead, { color: theme.textMuted }, isRTL && styles.rtl]}>
            {analytics.isDemo
              ? t('pos_finance_demo_hint')
              : analytics.usedFallbackRange
                ? t('pos_finance_fallback_hint')
                : t('pos_finance_lead')}
          </Text>
        </View>
        <View style={[styles.headerActions, isRTL && styles.rowRtl, !tablet && styles.headerActionsWrap]}>
          <View>
            <Pressable
              onPress={() => setRangeOpen((open) => !open)}
              style={[styles.rangeBtn, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <Text style={[styles.rangeBtnText, { color: theme.text }]}>{periodLabel}</Text>
              <FontAwesome name={rangeOpen ? 'chevron-up' : 'chevron-down'} size={11} color={theme.textMuted} />
            </Pressable>
            {rangeOpen ? (
              <View
                style={[
                  styles.rangeMenu,
                  isRTL ? styles.rangeMenuRtl : styles.rangeMenuLtr,
                  { backgroundColor: theme.card, borderColor: theme.border },
                ]}>
                {(['today', 'week'] as ShopAnalyticsTimeframe[]).map((item) => (
                  <Pressable
                    key={item}
                    onPress={() => {
                      onTimeframeChange(item);
                      setRangeOpen(false);
                    }}
                    style={styles.rangeItem}>
                    <Text style={{ color: timeframe === item ? theme.accent : theme.text, fontWeight: '700' }}>
                      {financePeriodLabel(item, locale, t('pos_finance_today'), t('pos_finance_week'), t('pos_finance_month'))}
                    </Text>
                  </Pressable>
                ))}
                {monthChoices.map((month) => (
                  <Pressable
                    key={month}
                    onPress={() => {
                      onTimeframeChange(month);
                      setRangeOpen(false);
                    }}
                    style={styles.rangeItem}>
                    <Text style={{ color: timeframe === month ? theme.accent : theme.text, fontWeight: '700' }}>
                      {financePeriodLabel(month, locale, t('pos_finance_today'), t('pos_finance_week'), t('pos_finance_month'))}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
          {loading ? <ActivityIndicator size="small" color={theme.accent} /> : null}
          {onLogExpense ? (
            <HeaderAction label={`+ ${t('pos_finance_record_expense')}`} onPress={onLogExpense} filled />
          ) : null}
          {onLogPayroll ? (
            <HeaderAction label={`+ ${t('pos_finance_record_payroll')}`} onPress={onLogPayroll} />
          ) : null}
          {onEndShift ? <HeaderAction label={t('pos_shift_end_button')} onPress={onEndShift} /> : null}
          <HeaderAction label={t('pos_finance_export_excel')} onPress={onExport} />
        </View>
      </View>

      <View style={[styles.topGrid, desktop ? styles.topGridDesktop : tablet ? styles.topGridTablet : null]}>
        <View style={[styles.col, desktop ? styles.colSide : tablet ? styles.colTablet : null]}>
          <Pressable onPress={() => setOpenCard('profit')} style={[styles.navyCard, { backgroundColor: NAVY }]}>
            <Text style={styles.navyLabel}>{t('pos_metric_net_profit')}</Text>
            <Text style={[styles.navyValue, profitPositive ? styles.navyProfit : styles.navyLoss]}>
              {formatEgp(analytics.netProfit, locale)}
            </Text>
            <View style={[styles.marginRow, isRTL && styles.rowRtl]}>
              <Text style={styles.navyMeta}>{t('pos_finance_margin')}</Text>
              <Text style={[styles.navyMargin, profitPositive ? styles.navyProfit : styles.navyLoss]}>
                {margin.toFixed(1)}%
              </Text>
            </View>
            <Text style={styles.navyFormula}>{t('pos_finance_formula')}</Text>
            <Text style={styles.navyBreakdown}>
              {formatEgp(analytics.totalSales, locale)} − {formatEgp(analytics.operatingExpenses, locale)} −{' '}
              {formatEgp(analytics.payroll, locale)} − {formatEgp(analytics.rent, locale)} −{' '}
              {formatEgp(analytics.pitstopFees, locale)}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setOpenCard('expenses')}
            style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.cardTitle, { color: theme.text }, isRTL && styles.rtl]}>{t('pos_finance_costs_title')}</Text>
            <Text style={[styles.cardValue, { color: theme.text }]}>{formatEgp(totalCosts, locale)}</Text>
            <CostRow label={t('pos_pnl_materials')} value={formatEgp(analytics.rawMaterials, locale)} />
            <CostRow label={t('pos_card_payroll')} value={formatEgp(analytics.payroll, locale)} />
            <CostRow label={t('pos_finance_rent')} value={formatEgp(analytics.rent, locale)} />
            <CostRow label={t('pos_pnl_fees')} value={formatEgp(analytics.pitstopFees, locale)} />
          </Pressable>
        </View>

        <View style={[styles.col, desktop ? styles.colCenter : tablet ? styles.colTabletWide : null]}>
          <View style={[styles.card, styles.chartCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <View style={[styles.cardHead, isRTL && styles.rowRtl]}>
              <Text style={[styles.cardTitle, { color: theme.text }]}>{t('pos_finance_chart_title')}</Text>
              <View style={[styles.toggle, { borderColor: theme.border, backgroundColor: theme.bg }]}>
                {(['weekly', 'monthly'] as const).map((mode) => {
                  const active = chartMode === mode;
                  return (
                    <Pressable
                      key={mode}
                      onPress={() => setChartMode(mode)}
                      style={[styles.toggleBtn, active && { backgroundColor: theme.accent }]}>
                      <Text style={{ color: active ? theme.onAccent : theme.textMuted, fontSize: 12, fontWeight: '800' }}>
                        {mode === 'weekly' ? t('pos_finance_chart_weekly') : t('pos_finance_chart_monthly')}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            <RevenueExpenseChart points={trend} />
          </View>
        </View>

        <View style={[styles.col, desktop ? styles.colSide : tablet ? styles.colTablet : null]}>
          <Pressable
            onPress={() => setOpenCard('sales')}
            style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.cardTitle, { color: theme.text }, isRTL && styles.rtl]}>{t('pos_finance_cash_title')}</Text>
            <Text style={[styles.cardValue, { color: theme.text }]}>{formatEgp(analytics.totalSales, locale)}</Text>
            <CostRow label={t('pos_finance_source_walk_in')} value={formatEgp(analytics.walkInSales, locale)} />
            <CostRow label={t('pos_finance_source_app')} value={formatEgp(analytics.appBookingSales, locale)} />
            <Sparkline values={trend.map((point) => point.revenue)} color={theme.accent} />
            <View style={[styles.cashBox, { backgroundColor: theme.bg, borderColor: theme.border }]}>
              <Text style={[styles.cashLabel, { color: theme.textMuted }, isRTL && styles.rtl]}>
                {t('pos_finance_cash_expected')}
              </Text>
              <Text style={[styles.cashValue, { color: theme.text }]}>
                {shift ? formatEgp(shift.systemCashExpected, locale) : t('pos_finance_cash_none')}
              </Text>
            </View>
            <View style={[styles.inlineActions, isRTL && styles.rowRtl]}>
              {onLogExpense ? (
                <Pressable onPress={onLogExpense} style={[styles.miniBtn, { borderColor: theme.accent }]}>
                  <Text style={[styles.miniBtnText, { color: theme.accent }]}>{t('pos_finance_record_expense')}</Text>
                </Pressable>
              ) : null}
              {onEndShift ? (
                <Pressable onPress={onEndShift} style={[styles.miniBtn, { borderColor: theme.border }]}>
                  <Text style={[styles.miniBtnText, { color: theme.text }]}>{t('pos_shift_end_button')}</Text>
                </Pressable>
              ) : null}
            </View>
          </Pressable>
        </View>
      </View>

      <View style={[styles.bottomGrid, tablet && styles.bottomGridWide]}>
        <View style={[styles.card, styles.tableCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.cardTitle, { color: theme.text }, isRTL && styles.rtl]}>{t('pos_finance_tx_title')}</Text>
          {activity.length === 0 ? (
            <Text style={[styles.empty, { color: theme.textMuted }, isRTL && styles.rtl]}>{t('pos_finance_tx_empty')}</Text>
          ) : tablet ? (
            <View>
              <View style={[styles.tableHead, isRTL && styles.rowRtl, { borderBottomColor: theme.border }]}>
                <Text style={[styles.th, styles.thDate, { color: theme.textMuted }]}>{t('pos_finance_tx_date')}</Text>
                <Text style={[styles.th, styles.thDesc, { color: theme.textMuted }]}>{t('pos_finance_tx_desc')}</Text>
                <Text style={[styles.th, styles.thCat, { color: theme.textMuted }]}>{t('pos_finance_tx_category')}</Text>
                <Text style={[styles.th, styles.thStatus, { color: theme.textMuted }]}>{t('pos_finance_tx_status')}</Text>
                <Text style={[styles.th, styles.thAmt, { color: theme.textMuted }]}>{t('pos_finance_tx_amount')}</Text>
              </View>
              {activity.map((row) => (
                <View key={row.id} style={[styles.tableRow, isRTL && styles.rowRtl, { borderBottomColor: theme.border }]}>
                  <Text style={[styles.td, styles.thDate, { color: theme.textMuted }]}>
                    {row.at ? new Date(row.at).toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-GB') : '—'}
                  </Text>
                  <Text numberOfLines={1} style={[styles.td, styles.thDesc, { color: theme.text }]}>
                    {activityDescription(row, t)}
                  </Text>
                  <View style={styles.thCat}>
                    <CategoryBadge kind={row.category} />
                  </View>
                  <Text style={[styles.td, styles.thStatus, { color: theme.textMuted }]}>{statusLabel(row.status, t)}</Text>
                  <Text style={[styles.td, styles.thAmt, { color: row.direction === 'in' ? theme.success : theme.text }]}>
                    {row.direction === 'out' ? '−' : '+'}
                    {formatEgp(row.amount, locale)}
                  </Text>
                </View>
              ))}
            </View>
          ) : (
            activity.map((row) => (
              <View key={row.id} style={[styles.mobileRow, { borderColor: theme.border }]}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.mobileTitle, { color: theme.text }, isRTL && styles.rtl]}>
                    {activityDescription(row, t)}
                  </Text>
                  <Text style={[styles.mobileMeta, { color: theme.textMuted }]}>
                    {row.at ? new Date(row.at).toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-GB') : '—'} ·{' '}
                    {statusLabel(row.status, t)}
                  </Text>
                  <CategoryBadge kind={row.category} />
                </View>
                <Text style={[styles.mobileAmt, { color: row.direction === 'in' ? theme.success : theme.text }]}>
                  {formatEgp(row.amount, locale)}
                </Text>
              </View>
            ))
          )}
        </View>

        <View style={[styles.card, styles.sideCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.cardTitle, { color: theme.text }, isRTL && styles.rtl]}>
            {t('pos_finance_uncollected_title')}
          </Text>
          <Text style={[styles.cardValue, { color: theme.text }]}>{formatEgp(analytics.uncollected, locale)}</Text>
          <CostRow label={t('pos_finance_unpaid_order')} value={formatEgp(analytics.unpaidOrders, locale)} />
          <CostRow label={t('pos_finance_credit')} value={formatEgp(analytics.pendingCredits, locale)} />
          {receivables.length === 0 ? (
            <Text style={[styles.empty, { color: theme.textMuted }, isRTL && styles.rtl]}>{t('pos_finance_detail_empty')}</Text>
          ) : (
            receivables.map((row) => (
              <View key={row.id} style={[styles.recvRow, { borderColor: theme.border }]}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.mobileTitle, { color: theme.text }, isRTL && styles.rtl]}>
                    {row.kind === 'credit' ? t('pos_finance_credit') : t('pos_finance_unpaid_order')}
                  </Text>
                  {row.subtitle ? (
                    <Text style={[styles.mobileMeta, { color: theme.textMuted }, isRTL && styles.rtl]}>{row.subtitle}</Text>
                  ) : null}
                  <Text style={[styles.recvAmt, { color: theme.text }]}>{formatEgp(row.amount, locale)}</Text>
                </View>
                <Pressable
                  onPress={() => onMarkPaid(row)}
                  disabled={markingId === row.id || analytics.isDemo}
                  style={[styles.paidBtn, { backgroundColor: theme.accent, opacity: markingId === row.id ? 0.6 : 1 }]}>
                  {markingId === row.id ? (
                    <ActivityIndicator size="small" color={theme.onAccent} />
                  ) : (
                    <Text style={[styles.paidBtnText, { color: theme.onAccent }]}>{t('pos_finance_mark_paid')}</Text>
                  )}
                </Pressable>
              </View>
            ))
          )}
        </View>
      </View>

      <FinanceCardDetailModal
        visible={openCard != null}
        card={openCard}
        shopId={shopId}
        analytics={analytics}
        timeframe={timeframe}
        onClose={() => setOpenCard(null)}
        onChanged={onChanged}
      />
    </View>
  );
}

function HeaderAction({ label, onPress, filled }: { label: string; onPress: () => void; filled?: boolean }) {
  const theme = useAppTheme();
  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.headerBtn,
        {
          backgroundColor: filled ? theme.accent : theme.card,
          borderColor: filled ? theme.accent : theme.border,
        },
      ]}>
      <Text style={[styles.headerBtnText, { color: filled ? theme.onAccent : theme.text }]}>{label}</Text>
    </Pressable>
  );
}

function CostRow({ label, value }: { label: string; value: string }) {
  const theme = useAppTheme();
  const { isRTL } = useI18n();
  return (
    <View style={[styles.costRow, isRTL && styles.rowRtl]}>
      <Text style={[styles.costLabel, { color: theme.textMuted }]}>{label}</Text>
      <Text style={[styles.costValue, { color: theme.text }]}>{value}</Text>
    </View>
  );
}

function CategoryBadge({ kind }: { kind: FinanceActivityKind }) {
  const theme = useAppTheme();
  const { t } = useI18n();
  return (
    <View style={[styles.badge, { backgroundColor: theme.accentSoft, borderColor: theme.chipBorder }]}>
      <Text style={[styles.badgeText, { color: theme.accent }]}>{categoryLabel(kind, t)}</Text>
    </View>
  );
}

function RevenueExpenseChart({ points }: { points: FinanceTrendPoint[] }) {
  const theme = useAppTheme();
  const [width, setWidth] = useState(0);
  const height = 220;
  const padX = 8;
  const padTop = 12;
  const padBottom = 28;
  const max = Math.max(1, ...points.flatMap((point) => [point.revenue, point.expenses]));
  const plotH = height - padTop - padBottom;
  const groupW = points.length > 0 && width > 0 ? (width - padX * 2) / points.length : 0;
  const barW = Math.max(6, Math.min(14, groupW * 0.28));

  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={styles.chartWrap}>
      {width > 0 ? (
        <Svg width={width} height={height}>
          {points.map((point, index) => {
            const x = padX + index * groupW + groupW / 2;
            const revH = (point.revenue / max) * plotH;
            const expH = (point.expenses / max) * plotH;
            return (
              <React.Fragment key={point.key}>
                <Rect
                  x={x - barW - 2}
                  y={padTop + plotH - revH}
                  width={barW}
                  height={Math.max(revH, 2)}
                  rx={3}
                  fill={theme.accent}
                />
                <Rect
                  x={x + 2}
                  y={padTop + plotH - expH}
                  width={barW}
                  height={Math.max(expH, 2)}
                  rx={3}
                  fill="#94A3B8"
                />
              </React.Fragment>
            );
          })}
        </Svg>
      ) : (
        <View style={{ height }} />
      )}
      <View style={styles.chartLabels}>
        {points.map((point) => (
          <Text key={point.key} numberOfLines={1} style={[styles.chartLabel, { color: theme.textMuted }]}>
            {point.label}
          </Text>
        ))}
      </View>
    </View>
  );
}

function Sparkline({ values, color }: { values: number[]; color: string }) {
  const [width, setWidth] = useState(0);
  const height = 56;
  const max = Math.max(1, ...values);
  const path = values
    .map((value, index) => {
      const x = values.length <= 1 ? 0 : (index / (values.length - 1)) * Math.max(width, 1);
      const y = height - 6 - (value / max) * (height - 12);
      return `${index === 0 ? 'M' : 'L'} ${x} ${y}`;
    })
    .join(' ');
  const area = values.length
    ? `${path} L ${Math.max(width, 1)} ${height} L 0 ${height} Z`
    : '';

  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={{ height, marginTop: 8 }}>
      {width > 0 && values.length > 0 ? (
        <Svg width={width} height={height}>
          <Path d={area} fill="rgba(0, 37, 92, 0.10)" />
          <Path d={path} stroke={color} strokeWidth={2} fill="none" />
        </Svg>
      ) : null}
    </View>
  );
}

function csvCell(value: string) {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function categoryLabel(kind: FinanceActivityKind, t: (key: TranslationKey) => string) {
  if (kind === 'sale') return t('pos_finance_cat_sale');
  if (kind === 'supplies') return t('pos_finance_cat_supplies');
  if (kind === 'payroll') return t('pos_finance_cat_payroll');
  if (kind === 'rent') return t('pos_finance_cat_rent');
  if (kind === 'fee') return t('pos_finance_cat_fee');
  return t('pos_finance_cat_operations');
}

function statusLabel(status: FinanceActivityRow['status'], t: (key: TranslationKey) => string) {
  if (status === 'paid') return t('pos_finance_status_paid');
  if (status === 'pending') return t('pos_finance_status_pending');
  return t('pos_finance_status_posted');
}

function activityDescription(row: FinanceActivityRow, t: (key: TranslationKey) => string) {
  if (row.description === 'walk_in') return t('pos_finance_source_walk_in');
  if (row.description === 'app') return t('pos_finance_source_app');
  if (row.description === 'daily_wage') return t('pos_payroll_type_daily_wage');
  if (row.description === 'commission') return t('pos_payroll_type_commission');
  if (row.description === 'monthly_salary') return t('pos_payroll_type_monthly_salary');
  return row.description;
}

function demoTrend(analytics: ShopAnalytics, mode: 'weekly' | 'monthly', locale: 'en' | 'ar'): FinanceTrendPoint[] {
  const count = mode === 'weekly' ? 7 : 4;
  return Array.from({ length: count }, (_, index) => {
    const wave = 0.7 + ((index * 3) % 5) * 0.08;
    const date = new Date();
    date.setDate(date.getDate() - (count - 1 - index));
    return {
      key: String(index),
      label:
        mode === 'weekly'
          ? new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-US', { weekday: 'short' }).format(date)
          : `W${index + 1}`,
      revenue: Math.round((analytics.totalSales / count) * wave),
      expenses: Math.round(((analytics.operatingExpenses + analytics.payroll + analytics.rent) / count) * wave),
    };
  });
}

function demoActivity(analytics: ShopAnalytics): FinanceActivityRow[] {
  const now = new Date().toISOString();
  return [
    { id: 'd1', at: now, description: 'walk_in', category: 'sale', status: 'paid', amount: analytics.walkInSales, direction: 'in' },
    { id: 'd2', at: now, description: 'Soap restock', category: 'supplies', status: 'posted', amount: analytics.rawMaterials, direction: 'out' },
    { id: 'd3', at: now, description: 'daily_wage', category: 'payroll', status: 'posted', amount: analytics.payroll, direction: 'out' },
    { id: 'd4', at: now, description: 'Shop rent', category: 'rent', status: 'posted', amount: analytics.rent, direction: 'out' },
    { id: 'd5', at: now, description: 'PitStop fee', category: 'fee', status: 'posted', amount: analytics.pitstopFees, direction: 'out' },
  ];
}

function demoReceivables(analytics: ShopAnalytics): FinanceReceivableRow[] {
  return [
    { id: 'unpaid:demo', kind: 'unpaid', title: 'unpaid', subtitle: 'SUV', amount: analytics.unpaidOrders },
    { id: 'credit:demo', kind: 'credit', title: 'credit', subtitle: 'Fleet account', amount: analytics.pendingCredits },
  ];
}

function FinanceCardDetailModal({
  visible,
  card,
  shopId,
  analytics,
  timeframe,
  onClose,
  onChanged,
}: {
  visible: boolean;
  card: FinanceCardId | null;
  shopId?: string;
  analytics: ShopAnalytics;
  timeframe: ShopAnalyticsTimeframe;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const theme = useAppTheme();
  const { t, locale, isRTL } = useI18n();
  const [lines, setLines] = useState<FinanceDetailLine[]>([]);
  const [loading, setLoading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const range = useMemo(() => rangeForAnalyticsTimeframe(timeframe), [timeframe]);
  const canDeleteLines = card === 'expenses';

  async function reloadLines() {
    if (!card || !shopId || analytics.isDemo) {
      setLines([]);
      return;
    }
    setLoading(true);
    try {
      setLines(await fetchFinanceCardDetails(shopId, card, range.from.toISOString(), range.to.toISOString()));
    } finally {
      setLoading(false);
    }
  }

  useDataChanges(['finance'], () => {
    if (visible) void reloadLines();
  });

  function onDeleteExpense(line: FinanceDetailLine) {
    const expenseId = line.id.startsWith('exp:') ? line.id.slice(4) : line.id;
    showCustomConfirm({
      title: t('pos_finance_delete_title'),
      message: t('pos_finance_delete_body')
        .replace('{name}', lineTitle(line, t))
        .replace('{amount}', formatEgp(line.amount, locale)),
      confirmLabel: t('pos_finance_delete'),
      cancelLabel: t('alert_cancel'),
      destructive: true,
      onConfirm: async () => {
        setDeletingId(line.id);
        try {
          await deleteShopExpense(expenseId);
          setLines((current) => current.filter((row) => row.id !== line.id));
          onChanged?.();
        } catch {
          userAlert(t('pos_finance_delete_title'), t('pos_finance_delete_fail'));
        } finally {
          setDeletingId(null);
        }
      },
    });
  }

  useEffect(() => {
    if (!visible || !card) {
      setLines([]);
      setLoading(false);
      return;
    }
    void reloadLines();
  }, [visible, card, shopId, analytics.isDemo, range.from, range.to]);

  if (!card) return null;

  const title = t(cardTitleKey(card));
  const summary = cardSummaryRows(card, analytics, t, locale);

  return (
    <OverlayPortal visible={visible} onRequestClose={onClose}>
      <Pressable style={[BOXED_OVERLAY.backdrop, { backgroundColor: theme.overlay }]} onPress={onClose}>
        <Pressable
          onPress={(event) => event.stopPropagation()}
          style={[
            BOXED_OVERLAY.card,
            styles.detailCard,
            { backgroundColor: theme.card, borderColor: theme.border, maxWidth: 520 },
          ]}>
          <View style={[styles.detailHeader, isRTL && styles.detailHeaderRtl]}>
            <Text style={[styles.detailTitle, { color: theme.text }, isRTL && styles.rtl]}>{title}</Text>
            <Text style={[styles.detailPeriod, { color: theme.textMuted }]}>
              {financePeriodLabel(
                timeframe,
                locale,
                t('pos_finance_today'),
                t('pos_finance_week'),
                t('pos_finance_month'),
              )}
            </Text>
          </View>

          <ScrollView contentContainerStyle={styles.detailScroll} keyboardShouldPersistTaps="handled">
            <Text style={[styles.detailSection, { color: theme.textMuted }, isRTL && styles.rtl]}>
              {t('pos_finance_detail_summary')}
            </Text>
            {summary.map((row) => (
              <View key={row.label} style={styles.detailRow}>
                <Text style={[styles.detailLabel, { color: theme.textMuted }, isRTL && styles.rtl]}>{row.label}</Text>
                <Text style={[styles.detailValue, { color: theme.text }]}>{row.value}</Text>
              </View>
            ))}

            {card !== 'profit' ? (
              <>
                <Text style={[styles.detailSection, { color: theme.textMuted, marginTop: 16 }, isRTL && styles.rtl]}>
                  {t('pos_finance_detail_lines')}
                </Text>
                {loading ? <ActivityIndicator color={theme.accent} style={{ marginVertical: 16 }} /> : null}
                {!loading && lines.length === 0 ? (
                  <Text style={[styles.detailEmpty, { color: theme.textDim }, isRTL && styles.rtl]}>
                    {t('pos_finance_detail_empty')}
                  </Text>
                ) : null}
                {lines.map((line) => (
                  <View key={line.id} style={[styles.lineCard, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}>
                    <View style={styles.lineBody}>
                      <Text style={[styles.lineTitle, { color: theme.text }, isRTL && styles.rtl]}>
                        {lineTitle(line, t)}
                      </Text>
                      {line.subtitle ? (
                        <Text style={[styles.lineSub, { color: theme.textMuted }, isRTL && styles.rtl]}>{line.subtitle}</Text>
                      ) : null}
                      {line.at ? (
                        <Text style={[styles.lineSub, { color: theme.textDim }]}>
                          {new Date(line.at).toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')}
                        </Text>
                      ) : null}
                    </View>
                    <View style={styles.lineSide}>
                      <Text style={[styles.lineAmount, { color: theme.text }]}>{formatEgp(line.amount, locale)}</Text>
                      {canDeleteLines ? (
                        <Pressable
                          onPress={() => onDeleteExpense(line)}
                          disabled={deletingId === line.id}
                          style={[
                            styles.deleteBtn,
                            { borderColor: theme.danger, opacity: deletingId === line.id ? 0.6 : 1 },
                          ]}>
                          {deletingId === line.id ? (
                            <ActivityIndicator size="small" color={theme.danger} />
                          ) : (
                            <Text style={[styles.deleteBtnText, { color: theme.danger }]}>{t('pos_finance_delete')}</Text>
                          )}
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                ))}
              </>
            ) : null}
          </ScrollView>

          <Pressable onPress={onClose} style={[styles.detailClose, { backgroundColor: theme.accent }]}>
            <Text style={[styles.detailCloseText, { color: theme.onAccent }]}>{t('pos_finance_detail_close')}</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </OverlayPortal>
  );
}

function cardTitleKey(card: FinanceCardId): TranslationKey {
  if (card === 'sales') return 'pos_card_sales';
  if (card === 'expenses') return 'pos_card_expenses';
  if (card === 'payroll') return 'pos_card_payroll';
  if (card === 'profit') return 'pos_card_profit';
  return 'pos_card_uncollected';
}

function cardSummaryRows(
  card: FinanceCardId,
  analytics: ShopAnalytics,
  t: (key: TranslationKey) => string,
  locale: 'en' | 'ar',
): { label: string; value: string }[] {
  if (card === 'sales') {
    return [
      { label: t('pos_finance_source_walk_in'), value: formatEgp(analytics.walkInSales, locale) },
      { label: t('pos_finance_source_app'), value: formatEgp(analytics.appBookingSales, locale) },
      { label: t('pos_pnl_wash'), value: formatEgp(analytics.washRevenue, locale) },
      { label: t('pos_pnl_accessories'), value: formatEgp(analytics.accessorySales, locale) },
    ];
  }
  if (card === 'expenses') {
    return [
      { label: t('pos_pnl_materials'), value: formatEgp(analytics.rawMaterials, locale) },
      { label: t('pos_pnl_operations'), value: formatEgp(analytics.operations, locale) },
      { label: t('pos_finance_rent'), value: formatEgp(analytics.rent, locale) },
    ];
  }
  if (card === 'payroll') {
    return [
      { label: t('pos_pnl_wages'), value: formatEgp(analytics.payroll, locale) },
      { label: t('pos_payroll_type_commission'), value: formatEgp(analytics.employeeCommissions, locale) },
    ];
  }
  if (card === 'profit') {
    return [
      { label: t('pos_card_sales'), value: formatEgp(analytics.totalSales, locale) },
      { label: t('pos_card_expenses'), value: formatEgp(analytics.operatingExpenses, locale) },
      { label: t('pos_card_payroll'), value: formatEgp(analytics.payroll, locale) },
      { label: t('pos_finance_rent'), value: formatEgp(analytics.rent, locale) },
      { label: t('pos_pnl_fees'), value: formatEgp(analytics.pitstopFees, locale) },
      { label: t('pos_card_profit'), value: formatEgp(analytics.netProfit, locale) },
    ];
  }
  return [
    { label: t('pos_finance_unpaid_order'), value: formatEgp(analytics.unpaidOrders, locale) },
    { label: t('pos_finance_credit'), value: formatEgp(analytics.pendingCredits, locale) },
  ];
}

function lineTitle(line: FinanceDetailLine, t: (key: TranslationKey) => string): string {
  if (line.title === 'walk_in') return t('pos_finance_source_walk_in');
  if (line.title === 'app') return t('pos_finance_source_app');
  if (line.title === 'booking') return t('pos_finance_source_booking');
  if (line.title === 'unpaid') return t('pos_finance_unpaid_order');
  if (line.title === 'credit') return t('pos_finance_credit');
  if (line.title === 'daily_wage') return t('pos_payroll_type_daily_wage');
  if (line.title === 'commission') return t('pos_payroll_type_commission');
  if (line.title === 'advance_deduction' || line.title === 'labor_advance' || line.title === 'staff_advance') {
    return t('pos_payroll_type_advance_deduction');
  }
  if (line.title === 'monthly_salary' || line.title === 'staff_wage') return t('pos_payroll_type_monthly_salary');
  if (line.title === 'raw_materials') return t('pos_expense_cat_raw_materials');
  if (line.title === 'utilities') return t('pos_expense_cat_utilities');
  if (line.title === 'tea_food') return t('pos_expense_cat_tea_food');
  if (line.title === 'maintenance') return t('pos_expense_cat_maintenance');
  if (line.title === 'rent') return t('pos_expense_cat_rent');
  if (line.title === 'other') return t('pos_expense_cat_other');
  return line.title;
}

const styles = StyleSheet.create({
  page: { width: '100%', maxWidth: 1280, alignSelf: 'center', gap: 14, overflow: 'hidden' },
  header: { flexDirection: 'row', justifyContent: 'space-between', gap: 16, alignItems: 'flex-start', zIndex: 4 },
  headerStack: { flexDirection: 'column' },
  headerCopy: { flex: 1, minWidth: 0 },
  kicker: { fontSize: 12, fontWeight: '800', letterSpacing: 0.3 },
  title: { marginTop: 2, fontSize: 28, fontWeight: '800', letterSpacing: -0.4 },
  lead: { marginTop: 6, fontSize: 13, lineHeight: 19, fontWeight: '600' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' },
  headerActionsWrap: { width: '100%', justifyContent: 'flex-start' },
  rangeBtn: {
    minHeight: 40,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  rangeBtnText: { fontSize: 13, fontWeight: '800' },
  rangeMenu: {
    position: 'absolute',
    top: 44,
    minWidth: 180,
    maxHeight: 280,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 6,
    zIndex: 8,
    ...(Platform.OS === 'web' ? ({ overflowY: 'auto' } as object) : null),
  },
  rangeMenuLtr: { right: 0 },
  rangeMenuRtl: { left: 0 },
  rangeItem: { paddingHorizontal: 12, paddingVertical: 8 },
  headerBtn: {
    minHeight: 40,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerBtnText: { fontSize: 12, fontWeight: '800' },
  topGrid: { gap: 12 },
  topGridDesktop: { flexDirection: 'row', alignItems: 'stretch' },
  topGridTablet: { flexDirection: 'row', flexWrap: 'wrap' },
  col: { gap: 12, minWidth: 0, width: '100%' },
  colSide: { flex: 1, width: undefined },
  colCenter: { flex: 1.25, width: undefined },
  colTablet: { width: '48%', flexGrow: 1 },
  colTabletWide: { width: '100%' },
  card: { borderWidth: 1, borderRadius: CARD_RADIUS, padding: 16, gap: 8 },
  chartCard: { flex: 1, minHeight: 320 },
  navyCard: { borderRadius: CARD_RADIUS, padding: 18, gap: 8 },
  navyLabel: { color: 'rgba(255,255,255,0.72)', fontSize: 13, fontWeight: '800' },
  navyValue: { fontSize: 32, fontWeight: '900', letterSpacing: -0.6 },
  navyProfit: { color: '#8FCB9B' },
  navyLoss: { color: '#FCA5A5' },
  navyMeta: { color: 'rgba(255,255,255,0.72)', fontSize: 12, fontWeight: '700' },
  navyMargin: { fontSize: 13, fontWeight: '800' },
  navyFormula: { color: 'rgba(255,255,255,0.78)', fontSize: 12, fontWeight: '700', marginTop: 4 },
  navyBreakdown: { color: '#FFFFFF', fontSize: 12, fontWeight: '700', lineHeight: 18 },
  marginRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTitle: { fontSize: 15, fontWeight: '800' },
  cardValue: { fontSize: 26, fontWeight: '900', letterSpacing: -0.4 },
  cardHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  toggle: { flexDirection: 'row', borderWidth: 1, borderRadius: 12, padding: 3, gap: 2 },
  toggleBtn: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
  costRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  costLabel: { flex: 1, fontSize: 13, fontWeight: '600' },
  costValue: { fontSize: 13, fontWeight: '800' },
  cashBox: { borderWidth: 1, borderRadius: 12, padding: 12, marginTop: 4 },
  cashLabel: { fontSize: 12, fontWeight: '700' },
  cashValue: { marginTop: 4, fontSize: 18, fontWeight: '800' },
  inlineActions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  miniBtn: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 8 },
  miniBtnText: { fontSize: 12, fontWeight: '800' },
  bottomGrid: { gap: 12 },
  bottomGridWide: { flexDirection: 'row', alignItems: 'stretch' },
  tableCard: { flex: 1.6, minWidth: 0 },
  sideCard: { flex: 1, minWidth: 0 },
  tableHead: { flexDirection: 'row', gap: 8, paddingBottom: 8, borderBottomWidth: 1, marginTop: 6 },
  tableRow: { flexDirection: 'row', gap: 8, alignItems: 'center', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  th: { fontSize: 11, fontWeight: '800' },
  td: { fontSize: 12, fontWeight: '700' },
  thDate: { width: 78 },
  thDesc: { flex: 1, minWidth: 0 },
  thCat: { width: 92 },
  thStatus: { width: 64 },
  thAmt: { width: 88, textAlign: 'right' },
  badge: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3 },
  badgeText: { fontSize: 10, fontWeight: '800' },
  mobileRow: { borderWidth: 1, borderRadius: 12, padding: 12, flexDirection: 'row', gap: 10, marginTop: 8 },
  mobileTitle: { fontSize: 13, fontWeight: '800' },
  mobileMeta: { marginTop: 3, marginBottom: 6, fontSize: 12, fontWeight: '600' },
  mobileAmt: { fontSize: 13, fontWeight: '800' },
  recvRow: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 10, marginTop: 4 },
  recvAmt: { marginTop: 4, fontSize: 14, fontWeight: '800' },
  paidBtn: { alignSelf: 'flex-start', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, minHeight: 36, justifyContent: 'center' },
  paidBtnText: { fontSize: 12, fontWeight: '800' },
  empty: { fontSize: 13, fontWeight: '600', marginTop: 8 },
  chartWrap: { width: '100%', overflow: 'hidden' },
  chartLabels: { flexDirection: 'row', marginTop: -22 },
  chartLabel: { flex: 1, textAlign: 'center', fontSize: 10, fontWeight: '700' },
  rowRtl: { flexDirection: 'row-reverse' },
  rtl: { textAlign: 'right' },
  detailCard: { maxHeight: '86%', paddingBottom: 16 },
  detailHeader: { marginBottom: 12 },
  detailHeaderRtl: { alignItems: 'flex-end' },
  detailTitle: { fontSize: 18, fontWeight: '800' },
  detailPeriod: { marginTop: 4, fontSize: 12, fontWeight: '700' },
  detailScroll: { paddingBottom: 8 },
  detailSection: { fontSize: 12, fontWeight: '800', marginBottom: 8 },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, marginBottom: 8 },
  detailLabel: { flex: 1, fontSize: 13, fontWeight: '600' },
  detailValue: { fontSize: 13, fontWeight: '800' },
  detailEmpty: { fontSize: 13, fontWeight: '600', marginVertical: 8 },
  lineCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  lineBody: { flex: 1 },
  lineTitle: { fontSize: 14, fontWeight: '800' },
  lineSub: { marginTop: 3, fontSize: 12, fontWeight: '600' },
  lineSide: { alignItems: 'flex-end', gap: 8, minWidth: 88 },
  lineAmount: { fontSize: 14, fontWeight: '800' },
  deleteBtn: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 5,
    minWidth: 64,
    alignItems: 'center',
  },
  deleteBtnText: { fontSize: 12, fontWeight: '800' },
  detailClose: { marginTop: 12, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  detailCloseText: { fontSize: 15, fontWeight: '800' },
});
