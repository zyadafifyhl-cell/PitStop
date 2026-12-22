import FontAwesome from '@expo/vector-icons/FontAwesome';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';

import {
  FinanceFilterPills,
  FinanceTransactionRow,
  filterFinanceRows,
  type TenderFilter,
} from '@/components/owner/pos/FinanceTransactionList';
import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';
import { formatEgp } from '@/lib/booking/reporting';
import { useDataChanges } from '@/lib/data/dataChanges';
import { downloadMoneyExcel } from '@/lib/export/downloadMoneyExcel';
import { buildMoneyExcel } from '@/lib/export/moneyExcel';
import {
  fetchFinanceActivity,
  fetchFinanceTenderSplit,
  fetchMoneyDrawerExpected,
  fetchShopAnalytics,
  monthTimeframeDate,
  rangeForAnalyticsTimeframe,
  recentMonthTimeframes,
} from '@/lib/posRepository';
import type { FinanceActivityRow, PosShift, ShopAnalytics, ShopAnalyticsTimeframe } from '@/lib/posTypes';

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
  onStartShift?: () => void;
  onChanged?: () => void;
  onRefresh?: () => void | Promise<void>;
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
  onStartShift,
  onRefresh,
}: Props) {
  const theme = useAppTheme();
  const { t, tp, locale, isRTL } = useI18n();
  const { width } = useWindowDimensions();
  const stacked = width < 720;
  const [rangeOpen, setRangeOpen] = useState(false);
  const [activity, setActivity] = useState<FinanceActivityRow[]>([]);
  const [shift, setShift] = useState<PosShift | null>(null);
  const [cashSales, setCashSales] = useState(0);
  const [expectedCash, setExpectedCash] = useState<number | null>(null);
  const [filter, setFilter] = useState<TenderFilter>('all');
  const [exporting, setExporting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [boardAnalytics, setBoardAnalytics] = useState(analytics);
  const analyticsRef = useRef(analytics);
  analyticsRef.current = analytics;
  const monthChoices = useMemo(() => recentMonthTimeframes(12), []);
  const range = useMemo(() => rangeForAnalyticsTimeframe(timeframe), [timeframe]);
  const periodLabel = financePeriodLabel(
    timeframe,
    locale,
    t('pos_finance_today'),
    t('pos_finance_week'),
    t('pos_finance_month'),
  );

  const demoAppCash = Math.round((boardAnalytics.appBookingSales / 2) * 100) / 100;
  const cashTotal = boardAnalytics.isDemo ? boardAnalytics.walkInSales + demoAppCash : cashSales;
  const onlineTotal = Math.max(0, boardAnalytics.totalSales - cashTotal);
  const appCommission = boardAnalytics.appCommission ?? boardAnalytics.pitstopFees;
  const operatingCosts = boardAnalytics.operatingExpenses + boardAnalytics.payroll + boardAnalytics.rent;
  const reconciledOperating =
    Math.abs(boardAnalytics.totalSales - operatingCosts - appCommission - boardAnalytics.netProfit) < 0.05
      ? operatingCosts
      : Math.max(0, boardAnalytics.totalSales - boardAnalytics.netProfit - appCommission);
  const visibleRows = useMemo(() => filterFinanceRows(activity, filter, 'all'), [activity, filter]);

  const counted = shift?.actualCashCounted;
  const difference =
    expectedCash != null && counted != null ? counted - expectedCash : null;

  const reloadBoard = useCallback(async () => {
    const current = analyticsRef.current;
    if (!shopId || current.isDemo) {
      setBoardAnalytics(current);
      setActivity(demoSales(current));
      setShift(null);
      setCashSales(current.walkInSales);
      setExpectedCash(null);
      return;
    }
    setRefreshing(true);
    try {
      const fromIso = range.from.toISOString();
      const toIso = range.to.toISOString();
      const today = rangeForAnalyticsTimeframe('today');
      const [nextAnalytics, nextActivity, tender, drawer] = await Promise.all([
        fetchShopAnalytics(shopId, fromIso, toIso, { allowFallbackRange: true }),
        fetchFinanceActivity(shopId, today.from.toISOString(), today.to.toISOString()),
        fetchFinanceTenderSplit(shopId, fromIso, toIso),
        fetchMoneyDrawerExpected(shopId),
      ]);
      setBoardAnalytics(nextAnalytics);
      setActivity(nextActivity);
      setShift(drawer.shift);
      setCashSales(tender.cash);
      setExpectedCash(drawer.expectedCash);
    } finally {
      setRefreshing(false);
    }
  }, [range.from, range.to, shopId]);

  useEffect(() => {
    void reloadBoard();
  }, [reloadBoard, analytics.isDemo]);

  useFocusEffect(
    useCallback(() => {
      void reloadBoard();
    }, [reloadBoard]),
  );

  useDataChanges(['finance', 'bookings'], () => {
    void reloadBoard();
  });

  async function onExport() {
    if (exporting) return;
    setExporting(true);
    try {
      const exportRows =
        shopId && !analytics.isDemo
          ? await fetchFinanceActivity(shopId, range.from.toISOString(), range.to.toISOString(), { limit: 1000 })
          : activity;
      const bytes = buildMoneyExcel({
        periodLabel,
        totalSales: boardAnalytics.totalSales,
        cash: cashTotal,
        online: onlineTotal,
        operatingExpenses: reconciledOperating,
        appCommission,
        netProfit: boardAnalytics.netProfit,
        rows: exportRows,
        locale,
        rtl: isRTL,
        labels: {
          sheetName: t('pos_export_sheet'),
          period: t('pos_export_period'),
          totalSales: t('pos_export_total_sales'),
          cash: t('pos_money_cash'),
          online: t('pos_money_online'),
          totalExpenses: t('pos_export_total_expenses'),
          appCommission: t('pos_export_app_commission'),
          netProfit: t('pos_metric_net_profit'),
          date: t('pos_finance_tx_date'),
          type: t('pos_export_type'),
          details: t('pos_export_details'),
          customerEmployee: t('pos_export_customer_employee'),
          payment: t('pos_export_payment'),
          amount: t('pos_finance_tx_amount'),
          typeApp: t('pos_money_source_app'),
          typeWalkIn: t('pos_money_source_walk_in'),
          typeExpense: t('pos_export_type_expense'),
          typePayroll: t('pos_export_type_payroll'),
          typeAdvance: t('pos_export_type_advance'),
          typeAppCommission: t('pos_export_type_app_commission'),
          appCommissionDetail: t('pos_export_app_commission_detail'),
          payCash: t('pos_money_pay_cash'),
          payVisaOnline: t('walk_in_pay_visa_online'),
          cashAdvance: t('pos_export_cash_advance'),
          payroll: t('pos_payroll_type_payroll'),
          pitstopFee: t('pos_finance_cat_fee'),
        },
      });
      await downloadMoneyExcel(
        `pitstop-money-${timeframe.replace(':', '-')}.xlsx`,
        bytes,
        t('pos_finance_export_excel'),
      );
    } catch {
      Alert.alert(t('pos_finance_export_excel'), t('pos_finance_export_fail'));
    } finally {
      setExporting(false);
    }
  }

  const webDir = Platform.OS === 'web' ? ({ dir: isRTL ? 'rtl' : 'ltr' } as object) : null;

  return (
    <View style={styles.page} {...webDir}>
      <View style={[styles.header, isRTL && styles.rowRtl, stacked && styles.headerStack]}>
        <View style={styles.headerCopy}>
          <Text style={[styles.kicker, { color: theme.textMuted }, isRTL && styles.rtl]}>{t('owner_group_money')}</Text>
          <Text style={[styles.title, { color: theme.text }, isRTL && styles.rtl]}>{t('pos_finance_title')}</Text>
        </View>
        <View style={[styles.headerActions, isRTL && styles.rowRtl]}>
          <Pressable
            onPress={() => {
              void (async () => {
                await reloadBoard();
                await onRefresh?.();
              })();
            }}
            disabled={refreshing}
            style={[styles.refreshBtn, { backgroundColor: theme.card, borderColor: theme.border, opacity: refreshing ? 0.7 : 1 }]}>
            {refreshing ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <FontAwesome name="refresh" size={13} color={theme.accent} />
            )}
            <Text style={[styles.refreshBtnText, { color: theme.text }]}>{t('pos_finance_refresh')}</Text>
          </Pressable>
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
          {loading || exporting || refreshing ? <ActivityIndicator size="small" color={theme.accent} /> : null}
          {onLogExpense ? (
            <HeaderAction label={t('pos_finance_record_expense')} onPress={onLogExpense} filled />
          ) : null}
          {onLogPayroll ? <HeaderAction label={t('pos_finance_record_payroll')} onPress={onLogPayroll} filled /> : null}
          <HeaderAction
            label={t('pos_finance_export_excel')}
            onPress={() => {
              void onExport();
            }}
            filled
          />
        </View>
      </View>

      <View style={[styles.profitCard, { backgroundColor: theme.accent }]}>
        <Text style={[styles.navyLabel, isRTL && styles.rtl]}>{t('pos_metric_net_profit')}</Text>
        <Text style={[styles.profitValue, isRTL && styles.rtl]}>{formatEgp(boardAnalytics.netProfit, locale)}</Text>
        <View style={styles.formula}>
          <FormulaLine
            sign="+"
            label={t('pos_money_total_sources')}
            value={formatEgp(boardAnalytics.totalSales, locale)}
          />
          <FormulaLine
            sign="−"
            label={t('pos_money_costs')}
            value={formatEgp(reconciledOperating, locale)}
          />
          <FormulaLine
            sign="−"
            label={t('pos_money_app_commission')}
            value={formatEgp(appCommission, locale)}
          />
          <View style={styles.formulaRule} />
          <FormulaLine
            sign="="
            label={t('pos_metric_net_profit')}
            value={formatEgp(boardAnalytics.netProfit, locale)}
            strong
          />
        </View>
      </View>

      <View style={[styles.summaryRow, stacked && styles.summaryStack, isRTL && !stacked && styles.rowRtl]}>
        <View style={[styles.summaryCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.cardLabel, { color: theme.textMuted }, isRTL && styles.rtl]}>{t('pos_money_total')}</Text>
          <Text style={[styles.cardValue, { color: theme.text }, isRTL && styles.rtl]}>{formatEgp(boardAnalytics.totalSales, locale)}</Text>
        </View>
        <View style={[styles.summaryCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.cardLabel, { color: theme.textMuted }, isRTL && styles.rtl]}>{t('pos_money_cash')}</Text>
          <Text style={[styles.cardValue, { color: theme.text }, isRTL && styles.rtl]}>{formatEgp(cashTotal, locale)}</Text>
        </View>
        <View style={[styles.summaryCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.cardLabel, { color: theme.textMuted }, isRTL && styles.rtl]}>{t('pos_money_online')}</Text>
          <Text style={[styles.cardValue, { color: theme.text }, isRTL && styles.rtl]}>{formatEgp(onlineTotal, locale)}</Text>
        </View>
      </View>

      <View style={[styles.commissionCard, isRTL && styles.rowRtl, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <View style={styles.commissionCopy}>
          <Text style={[styles.cardLabel, { color: theme.textMuted }, isRTL && styles.rtl]}>{t('pos_money_app_commission')}</Text>
          <Text style={[styles.commissionHint, { color: theme.textMuted }, isRTL && styles.rtl]}>
            {t('pos_money_app_commission_hint')}
          </Text>
        </View>
        <Text style={[styles.commissionValue, { color: theme.text }, isRTL && styles.rtl]}>
          {formatEgp(appCommission, locale)}
        </Text>
      </View>

      <View style={[styles.drawer, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <View style={[styles.drawerHead, isRTL && styles.rowRtl]}>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>{t('pos_money_shift')}</Text>
          <View style={[styles.headActions, isRTL && styles.rowRtl]}>
            {shift ? (
              <View style={[styles.badge, { backgroundColor: theme.accentSoft, borderColor: theme.chipBorder }]}>
                <Text style={[styles.badgeText, { color: theme.accent }]}>
                  {shift.status === 'open' ? t('pos_money_shift_open') : t('pos_money_shift_closed')}
                </Text>
              </View>
            ) : null}
            {onEndShift && shift?.status === 'open' ? (
              <Pressable onPress={onEndShift} style={[styles.endBtn, { backgroundColor: theme.accent }]}>
                <Text style={[styles.endBtnText, { color: theme.onAccent }]}>{t('pos_shift_end_button')}</Text>
              </Pressable>
            ) : null}
            {onStartShift && shift?.status !== 'open' ? (
              <Pressable onPress={onStartShift} style={[styles.endBtn, { backgroundColor: theme.accent }]}>
                <Text style={[styles.endBtnText, { color: theme.onAccent }]}>{t('pos_shift_start_button')}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
        {expectedCash == null && shift?.status !== 'open' ? (
          <Text style={[styles.empty, { color: theme.textMuted }, isRTL && styles.rtl]}>{t('pos_finance_cash_none')}</Text>
        ) : (
          <>
            <Text style={[styles.floatLine, { color: theme.textMuted }, isRTL && styles.rtl]}>
              {t('pos_shift_opening_float')} · {formatEgp(shift?.openingCashFloat ?? 0, locale)}
            </Text>
            <View style={[styles.drawerGrid, stacked && styles.summaryStack, isRTL && !stacked && styles.rowRtl]}>
              <DrawerStat
                label={t('pos_money_expected')}
                value={expectedCash == null ? '—' : formatEgp(expectedCash, locale)}
              />
              <DrawerStat
                label={t('pos_money_actual')}
                value={counted == null ? t('pos_money_not_counted') : formatEgp(counted, locale)}
              />
              <View style={styles.drawerStat}>
                {difference == null ? (
                  <Text style={[styles.cardLabel, { color: theme.textMuted }, isRTL && styles.rtl]}>
                    {t('pos_money_not_counted')}
                  </Text>
                ) : (
                  <View
                    style={[
                      styles.resultPill,
                      {
                        backgroundColor:
                          difference > 0 ? theme.successSoft : difference < 0 ? theme.dangerSoft : theme.accentSoft,
                      },
                    ]}>
                    <Text
                      style={[
                        styles.resultText,
                        {
                          color: difference > 0 ? theme.success : difference < 0 ? theme.danger : theme.accent,
                        },
                      ]}>
                      {difference > 0
                        ? tp('pos_shift_variance_over', { amount: formatEgp(difference, locale) })
                        : difference < 0
                          ? tp('pos_shift_variance_short', { amount: formatEgp(Math.abs(difference), locale) })
                          : t('pos_shift_variance_exact')}
                    </Text>
                  </View>
                )}
              </View>
            </View>
          </>
        )}
      </View>

      <View style={[styles.listCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <View style={[styles.listHead, isRTL && styles.rowRtl]}>
          <View>
            <Text style={[styles.sectionTitle, { color: theme.text }, isRTL && styles.rtl]}>{t('pos_money_tx_title')}</Text>
            <Text style={[styles.todayHint, { color: theme.textMuted }, isRTL && styles.rtl]}>{t('pos_finance_today')}</Text>
          </View>
          <Pressable
            onPress={() => router.push('/shop/transactions-history')}
            style={[styles.historyBtn, { backgroundColor: theme.accent }]}>
            <Text style={[styles.historyBtnText, { color: theme.onAccent }]}>{t('pos_money_history')}</Text>
          </Pressable>
        </View>
        <FinanceFilterPills
          value={filter}
          onChange={setFilter}
          options={[
            { id: 'all', label: t('pos_money_filter_all') },
            { id: 'cash', label: t('pos_money_cash') },
            { id: 'online', label: t('pos_money_online') },
          ]}
        />
        {visibleRows.length === 0 ? (
          <Text style={[styles.empty, { color: theme.textMuted }, isRTL && styles.rtl]}>{t('pos_finance_tx_empty')}</Text>
        ) : (
          visibleRows.map((row) => <FinanceTransactionRow key={row.id} row={row} />)
        )}
      </View>
    </View>
  );
}

function HeaderAction({ label, onPress, filled }: { label: string; onPress: () => void; filled?: boolean }) {
  const theme = useAppTheme();
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [
        styles.headerBtn,
        {
          backgroundColor: filled ? (hovered || pressed ? theme.accentHover : theme.accent) : theme.card,
          borderColor: filled ? (hovered || pressed ? theme.accentHover : theme.accent) : theme.border,
        },
      ]}>
      <Text style={[styles.headerBtnText, { color: filled ? theme.onAccent : theme.text }]}>{label}</Text>
    </Pressable>
  );
}

function FormulaLine({
  sign,
  label,
  value,
  strong,
}: {
  sign: string;
  label: string;
  value: string;
  strong?: boolean;
}) {
  const { isRTL } = useI18n();
  return (
    <View style={[styles.formulaRow, isRTL && styles.rowRtl]}>
      <Text style={styles.formulaSign}>{sign}</Text>
      <Text style={[styles.formulaLabel, strong && styles.formulaStrong, isRTL && styles.rtl]}>{label}</Text>
      <Text style={[styles.formulaValue, strong && styles.formulaStrong]}>{value}</Text>
    </View>
  );
}

function DrawerStat({ label, value }: { label: string; value: string }) {
  const theme = useAppTheme();
  const { isRTL } = useI18n();
  return (
    <View style={styles.drawerStat}>
      <Text style={[styles.cardLabel, { color: theme.textMuted }, isRTL && styles.rtl]}>{label}</Text>
      <Text style={[styles.drawerValue, { color: theme.text }, isRTL && styles.rtl]}>{value}</Text>
    </View>
  );
}

function demoSales(analytics: ShopAnalytics): FinanceActivityRow[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'd1',
      at: now,
      description: 'walk_in',
      category: 'sale',
      status: 'paid',
      amount: analytics.walkInSales,
      direction: 'in',
      source: 'walk_in',
      tender: 'cash',
      carModel: 'Hyundai Elantra',
      customerName: 'Ahmed Hassan',
      serviceName: 'Full wash',
      serviceNameAr: 'غسيل كامل',
    },
    {
      id: 'd2',
      at: now,
      description: 'app',
      category: 'sale',
      status: 'paid',
      amount: Math.max(0, analytics.appBookingSales - Math.round((analytics.appBookingSales / 2) * 100) / 100),
      direction: 'in',
      source: 'app',
      tender: 'online',
      carModel: 'Toyota Corolla',
      customerName: 'Mona Ali',
      serviceName: 'Interior clean',
      serviceNameAr: 'تنظيف داخلي',
    },
    {
      id: 'd2b',
      at: now,
      description: 'app',
      category: 'sale',
      status: 'paid',
      amount: Math.round((analytics.appBookingSales / 2) * 100) / 100,
      direction: 'in',
      source: 'app',
      tender: 'cash',
      carModel: 'Nissan Sunny',
      customerName: 'Omar Farouk',
      serviceName: 'Exterior wash',
      serviceNameAr: 'غسيل خارجي',
    },
    {
      id: 'd3',
      at: now,
      description: 'Soap restock',
      category: 'supplies',
      status: 'posted',
      amount: analytics.rawMaterials,
      direction: 'out',
    },
    {
      id: 'd4',
      at: now,
      description: 'Interior clean',
      category: 'fee',
      status: 'posted',
      amount: analytics.appCommission ?? analytics.pitstopFees,
      direction: 'out',
      source: 'app',
      carModel: 'Toyota Corolla',
      customerName: 'Mona Ali',
      serviceName: 'Interior clean',
      serviceNameAr: 'تنظيف داخلي',
    },
  ];
}

const styles = StyleSheet.create({
  page: { width: '100%', maxWidth: 960, alignSelf: 'center', gap: 12 },
  header: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start', zIndex: 4 },
  headerStack: { flexDirection: 'column' },
  headerCopy: { flex: 1, minWidth: 0 },
  kicker: { fontSize: 12, fontWeight: '800' },
  title: { marginTop: 2, fontSize: 24, fontWeight: '800', letterSpacing: -0.3 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  rangeBtn: {
    minHeight: 36,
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
    top: 40,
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
  refreshBtn: {
    minHeight: 36,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  refreshBtnText: { fontSize: 12, fontWeight: '800' },
  headerBtn: {
    minHeight: 36,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerBtnText: { fontSize: 12, fontWeight: '800' },
  summaryRow: { flexDirection: 'row', gap: 10 },
  summaryStack: { flexDirection: 'column' },
  summaryCard: { flex: 1, borderWidth: 1, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 14, minWidth: 0 },
  commissionCard: {
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  commissionCopy: { flex: 1, minWidth: 0 },
  commissionHint: { marginTop: 2, fontSize: 12, fontWeight: '700' },
  commissionValue: { fontSize: 22, fontWeight: '900', letterSpacing: -0.3 },
  profitCard: { borderRadius: 14, paddingVertical: 16, paddingHorizontal: 16, gap: 4 },
  navyLabel: { color: 'rgba(255,255,255,0.78)', fontSize: 12, fontWeight: '800' },
  profitValue: { marginTop: 2, color: '#FFFFFF', fontSize: 32, fontWeight: '900', letterSpacing: -0.5 },
  formula: { marginTop: 10, gap: 6 },
  formulaRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  formulaSign: { width: 16, color: '#FFFFFF', fontSize: 14, fontWeight: '900', textAlign: 'center' },
  formulaLabel: { flex: 1, color: 'rgba(255,255,255,0.82)', fontSize: 13, fontWeight: '700' },
  formulaValue: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  formulaStrong: { color: '#FFFFFF', fontWeight: '900' },
  formulaRule: { height: StyleSheet.hairlineWidth, marginVertical: 2, backgroundColor: 'rgba(255,255,255,0.28)' },
  cardLabel: { fontSize: 12, fontWeight: '800' },
  cardValue: { marginTop: 6, fontSize: 22, fontWeight: '900', letterSpacing: -0.3 },
  drawer: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 10 },
  drawerHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  headActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sectionTitle: { fontSize: 15, fontWeight: '800' },
  floatLine: { fontSize: 12, fontWeight: '700' },
  drawerGrid: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  drawerStat: { flex: 1, minWidth: 0, gap: 4 },
  drawerValue: { fontSize: 18, fontWeight: '800' },
  resultPill: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
  resultText: { fontSize: 12, fontWeight: '800' },
  endBtn: { borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  endBtnText: { fontSize: 12, fontWeight: '800' },
  listCard: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 10 },
  listHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  todayHint: { marginTop: 2, fontSize: 12, fontWeight: '700' },
  historyBtn: { borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  historyBtnText: { fontSize: 12, fontWeight: '800' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  pillText: { fontSize: 12, fontWeight: '800' },
  saleRow: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, gap: 4 },
  saleTop: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start' },
  saleCopy: { flex: 1, minWidth: 0 },
  saleTitle: { fontSize: 14, fontWeight: '800' },
  saleSub: { fontSize: 12, fontWeight: '600' },
  saleAmount: { alignItems: 'flex-end', gap: 4 },
  saleAmountRtl: { alignItems: 'flex-start' },
  amountText: { fontSize: 14, fontWeight: '800' },
  saleMeta: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  badge: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2 },
  badgeText: { fontSize: 10, fontWeight: '800' },
  empty: { fontSize: 13, fontWeight: '600' },
  rowRtl: { flexDirection: 'row-reverse' },
  rtl: { textAlign: 'right' },
});
