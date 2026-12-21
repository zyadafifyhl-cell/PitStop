import { useFocusEffect } from 'expo-router';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import React, { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import FontAwesome from '@expo/vector-icons/FontAwesome';

import { HistoryCardMenu } from '@/components/owner/HistoryOverflowMenu';
import { BookingDatePicker } from '@/components/ui/BookingDatePicker';
import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';
import { listArchivedBookingsForStaff, sortArchivedBookingsForDisplay } from '@/lib/booking/bookingHistoryRepository';
import { useDataChanges } from '@/lib/data/dataChanges';
import { promptMerchantNoShowOverride } from '@/lib/booking/merchantBookingOverride';
import { clearAllShopHistory, hideMerchantHistoryItem } from '@/lib/booking/merchantHistoryRepository';
import { isAutoCompletedBooking, markBookingNoShow } from '@/lib/booking/storage';
import { showCustomConfirm } from '@/lib/ui/CustomConfirmProvider';
import { userAlert } from '@/lib/ui/userAlert';
import { bookingStatusLabel, formatBookingDateTime } from '@/lib/booking/format';
import {
  buildOwnerReportHtmlDeferred,
  filterBookingsByRange,
  filterRevenueBookings,
  formatEgp,
  formatRangeLabel,
  formatReportGeneratedAt,
  normalizeBookingMoney,
  resolveCustomRange,
  resolveLastNDaysRange,
  toYmdLocal,
} from '@/lib/booking/reporting';
import { isCashPaymentMethod } from '@/lib/booking/paymentMethod';
import { formatReportCustomerName, reportBookingSourceLabel } from '@/lib/booking/reportPrintLabels';
import type { Booking, Shop } from '@/lib/booking/types';
import { insertShopReportHistory } from '@/lib/booking/reportHistoryRepository';
import type { WashCenterNotification } from '@/lib/booking/wash/types';
import { openReportPrintFrameWeb } from '@/lib/pdf/reportPrintWeb';
import type { ShopStaffUser } from '@/lib/shop/shopStaffUser';
import { subscribeMerchantBookingRealtime } from '@/lib/notifications/notificationService';

type HistoryFilter = 'all' | 'done' | 'cancelled';
type ReportQuickPreset = 'today' | '7d' | '30d';
type ReportBookingRow = Booking & {
  servicePriceEgp: number;
  platformFeeEgp: number;
  ownerNetEgp: number;
  priceMissing: boolean;
};

type Props = {
  shop: Shop;
  staff: ShopStaffUser | null;
  variant?: 'wash' | 'shop';
  pushReportNotification?: boolean;
  mode?: 'all' | 'reports' | 'history';
  branchOptions?: Array<{ id: string; label: string }>;
  selectedBranchId?: string;
  onSelectBranchId?: (branchId: string) => void;
  onReportGenerated?: (row: WashCenterNotification) => void;
};

export function OwnerHistoryPanel({
  shop,
  staff,
  variant = 'wash',
  pushReportNotification = false,
  mode = 'all',
  branchOptions,
  selectedBranchId = 'all',
  onSelectBranchId,
  onReportGenerated,
}: Props) {
  const theme = useAppTheme();
  const { t, locale, isRTL } = useI18n();
  const prefix = variant === 'shop' ? 'shop_report' : 'wash_report';
  const [rows, setRows] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [reportStartYmd, setReportStartYmd] = useState(() => {
    const start = new Date();
    start.setDate(start.getDate() - 29);
    return toYmdLocal(start);
  });
  const [reportEndYmd, setReportEndYmd] = useState(() => toYmdLocal(new Date()));
  const [lastDaysInput, setLastDaysInput] = useState('30');
  const [selectedRange, setSelectedRange] = useState<ReportQuickPreset | 'custom'>('30d');
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');
  const [historyDateYmd, setHistoryDateYmd] = useState<string | null>(null);
  const [menuBookingId, setMenuBookingId] = useState<string | null>(null);
  const deferredRows = useDeferredValue(rows);

  const branchId =
    staff?.role === 'branch_manager'
      ? staff.branchId
      : selectedBranchId && selectedBranchId !== 'all'
        ? selectedBranchId
        : undefined;
  const canGenerateAllBranches =
    staff?.role !== 'branch_manager' &&
    (branchOptions?.some((option) => option.id !== 'all') ?? false);
  const canGenerateSelectedBranch =
    staff?.role === 'branch_manager' || (selectedBranchId && selectedBranchId !== 'all');

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      // Finalized archive only — pending/confirmed stay on the operational dashboard.
      const archived = await listArchivedBookingsForStaff(shop.id, branchId, {
        excludeHiddenByMerchant: mode === 'history',
      });
      setRows(archived);
    } finally {
      setLoading(false);
    }
  }, [shop.id, branchId, mode]);

  useFocusEffect(
    useCallback(() => {
      loadHistory();
    }, [loadHistory]),
  );
  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  useDataChanges(['bookings'], () => {
    void loadHistory();
  });

  useEffect(() => {
    if (!shop.id) return;

    const unsubscribe = subscribeMerchantBookingRealtime(
      { shopId: shop.id, staff, activeBranchId: branchId ?? undefined },
      {
        onBookingUpdate: (booking, previousStatus) => {
          if (mode === 'history' && booking.isHiddenByMerchant) return;
          if (booking.status !== 'cancelled' || previousStatus === 'cancelled') return;
          const inScope =
            staff?.role === 'branch_manager'
              ? !branchId || !booking.branchId || booking.branchId === branchId
              : !branchId || !booking.branchId || booking.branchId === branchId;
          if (!inScope) return;
          setRows((prev) => {
            if (prev.some((row) => row.id === booking.id)) {
              return prev.map((row) => (row.id === booking.id ? booking : row));
            }
            return sortArchivedBookingsForDisplay([booking, ...prev]);
          });
        },
      },
    );

    return unsubscribe;
  }, [shop.id, staff, branchId, mode]);

  useEffect(() => {
    setBranchMenuOpen(false);
  }, [selectedBranchId]);

  const reportRange = useMemo(
    () => resolveCustomRange(reportStartYmd, reportEndYmd),
    [reportStartYmd, reportEndYmd],
  );

  const reportBookingsInRange = useMemo(() => {
    const mapped: ReportBookingRow[] = deferredRows.map((row) => {
      const money = normalizeBookingMoney(row, { estimateMissing: false });
      return { ...row, ...money };
    });
    return reportRange ? filterBookingsByRange(mapped, reportRange) : [];
  }, [deferredRows, reportRange]);

  const reportBookings = useMemo(
    () => filterRevenueBookings(reportBookingsInRange) as ReportBookingRow[],
    [reportBookingsInRange],
  );

  const reportOpsSummary = useMemo(() => {
    const cancelled = reportBookingsInRange.filter(
      (row) => row.status === 'cancelled' || row.status === 'no_show',
    ).length;
    const missingPrices = reportBookings.filter((row) => row.priceMissing).length;
    return {
      total: reportBookingsInRange.length,
      done: reportBookings.length,
      cancelled,
      missingPrices,
    };
  }, [reportBookings, reportBookingsInRange]);

  const financialTotals = useMemo(() => {
    return reportBookings.reduce(
      (acc, row) => {
        acc.gross += row.servicePriceEgp;
        acc.fee += row.platformFeeEgp;
        acc.net += row.ownerNetEgp;
        return acc;
      },
      { gross: 0, fee: 0, net: 0 },
    );
  }, [reportBookings]);

  const historyRows = useMemo(() => {
    const visible = deferredRows.filter((row) => !row.isHiddenByMerchant);
    const dated = historyDateYmd
      ? visible.filter((row) => {
          const stamp = row.scheduledAt || row.completedAt || row.createdAt;
          const when = new Date(stamp);
          return !Number.isNaN(when.getTime()) && toYmdLocal(when) === historyDateYmd;
        })
      : visible;
    if (historyFilter === 'done') {
      return dated.filter((row) => row.status === 'done' && !isAutoCompletedBooking(row));
    }
    if (historyFilter === 'cancelled') {
      return dated.filter((row) => row.status === 'cancelled' || row.status === 'no_show');
    }
    return dated;
  }, [deferredRows, historyFilter, historyDateYmd]);

  const visibleHistoryCount = useMemo(
    () => rows.filter((row) => !row.isHiddenByMerchant).length,
    [rows],
  );

  const historyFilterOptions = useMemo(
    () =>
      [
        { id: 'all' as const, label: t('owner_history_filter_all') },
        { id: 'done' as const, label: t('owner_history_filter_completed') },
        { id: 'cancelled' as const, label: t('owner_history_filter_cancelled') },
      ] as const,
    [t],
  );

  const reportQuickPresets = useMemo(
    () =>
      [
        { id: 'today' as const, days: 1, label: t(`${prefix}_preset_today`) },
        { id: '7d' as const, days: 7, label: t(`${prefix}_preset_7d`) },
        { id: '30d' as const, days: 30, label: t(`${prefix}_preset_30d`) },
      ] as const,
    [prefix, t],
  );

  function applyQuickPreset(preset: ReportQuickPreset) {
    const days = preset === 'today' ? 1 : preset === '7d' ? 7 : 30;
    const range = resolveLastNDaysRange(days);
    if (!range) return;
    setLastDaysInput(String(days));
    setReportStartYmd(toYmdLocal(range.start));
    setReportEndYmd(toYmdLocal(range.end));
    setSelectedRange(preset);
  }

  function applyLastDaysRange() {
    const days = Number(lastDaysInput);
    const range = resolveLastNDaysRange(days);
    if (!range) {
      Alert.alert(t(`${prefix}_invalid_range_title`), t(`${prefix}_days_invalid_body`));
      return;
    }
    setReportStartYmd(toYmdLocal(range.start));
    setReportEndYmd(toYmdLocal(range.end));
    setSelectedRange(days === 1 ? 'today' : days === 7 ? '7d' : days === 30 ? '30d' : 'custom');
  }

  function onMerchantNoShowOverride(booking: Booking) {
    promptMerchantNoShowOverride({
      title: t('merchant_noshow_override_title'),
      message: t('merchant_noshow_override_body'),
      confirmLabel: t('owner_history_noshow_action'),
      cancelLabel: t('alert_cancel'),
      onConfirm: async () => {
        const updated = await markBookingNoShow(booking.id, booking);
        setRows((prev) =>
          prev.map((row) =>
            row.id === booking.id
              ? {
                  ...row,
                  ...updated,
                  status: 'no_show',
                  lifecycleAutoCompleted: undefined,
                }
              : row,
          ),
        );
      },
    });
  }

  async function onHideHistoryItem(booking: Booking) {
    const previous = rows;
    setMenuBookingId(null);
    setRows((prev) =>
      prev.map((row) => (row.id === booking.id ? { ...row, isHiddenByMerchant: true } : row)),
    );
    const ok = await hideMerchantHistoryItem({
      id: booking.id,
      type: 'booking',
      shopId: shop.id,
    });
    if (!ok) {
      setRows(previous);
      userAlert(t('owner_history_hide_fail'));
    }
  }

  function onClearAllHistory() {
    if (visibleHistoryCount === 0) return;
    showCustomConfirm({
      title: t('owner_history_clear_title'),
      message: t('owner_history_clear_body'),
      confirmLabel: t('owner_history_clear_confirm'),
      cancelLabel: t('alert_cancel'),
      destructive: true,
      onConfirm: async () => {
        const previous = rows;
        setRows((prev) => prev.map((row) => ({ ...row, isHiddenByMerchant: true })));
        const ok = await clearAllShopHistory({ shopId: shop.id, type: 'booking' });
        if (!ok) {
          setRows(previous);
          userAlert(t('owner_history_clear_fail'));
          return;
        }
        await loadHistory();
      },
    });
  }

  async function onGeneratePdf(scope: 'selected' | 'all' = 'selected') {
    if (!reportRange) {
      Alert.alert(t(`${prefix}_invalid_range_title`), t(`${prefix}_invalid_range_body`));
      return;
    }
    const scopedBranchId =
      staff?.role === 'branch_manager'
        ? staff.branchId
        : scope === 'all'
          ? undefined
          : selectedBranchId && selectedBranchId !== 'all'
            ? selectedBranchId
            : undefined;
    if (scope === 'selected' && !scopedBranchId) {
      Alert.alert(t('wash_branch_select_title'), t('wash_report_generate_branch'));
      return;
    }
    const sourceRows =
      scopedBranchId === branchId
        ? rows
        : await listArchivedBookingsForStaff(shop.id, scopedBranchId);
    const scopedInRange = filterBookingsByRange(
      sourceRows.map((row) => ({
        ...row,
        ...normalizeBookingMoney(row, { estimateMissing: false }),
      })),
      reportRange,
    );
    const scopedReportBookings = filterRevenueBookings(scopedInRange);
    const scopedFinancialTotals = scopedReportBookings.reduce(
      (acc, row) => {
        const money = normalizeBookingMoney(row, { estimateMissing: false });
        acc.gross += money.servicePriceEgp;
        acc.fee += money.platformFeeEgp;
        acc.net += money.ownerNetEgp;
        return acc;
      },
      { gross: 0, fee: 0, net: 0 },
    );
    const rangeLabel = formatRangeLabel(reportRange, locale);
    const html = await buildOwnerReportHtmlDeferred({
      shop,
      bookings: scopedInRange,
      range: reportRange,
      rangeLabel,
      generatedAt: new Date(),
      locale,
    });
    const title = t('wash_report_title');
    const body = t(`${prefix}_count`)
      .replace('{count}', String(scopedReportBookings.length))
      .replace('{range}', rangeLabel);
    const shouldPersistReport =
      pushReportNotification || mode === 'reports' || typeof onReportGenerated === 'function';

    setGeneratingPdf(true);
    try {
      if (shouldPersistReport) {
        const savedReport = await insertShopReportHistory({
          shopId: shop.id,
          branchId: scopedBranchId ?? undefined,
          scope: scope === 'all' ? 'all' : 'branch',
          rangeStart: reportRange.start,
          rangeEnd: reportRange.end,
          locale,
          grossEgp: scopedFinancialTotals.gross,
          platformFeeEgp: scopedFinancialTotals.fee,
          netEgp: scopedFinancialTotals.net,
          bookingCount: scopedReportBookings.length,
          title,
          body,
          reportHtml: html,
        });
        if (savedReport) {
          onReportGenerated?.(savedReport);
        }
      }
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        const appRows = scopedInRange.filter((booking) => booking.bookingType !== 'walk_in');
        const walkRows = scopedInRange.filter((booking) => booking.bookingType === 'walk_in');
        const appRevenueEgp = scopedReportBookings
          .filter((booking) => booking.bookingType !== 'walk_in')
          .reduce((sum, row) => sum + normalizeBookingMoney(row, { estimateMissing: false }).servicePriceEgp, 0);
        const walkInRevenueEgp = scopedReportBookings
          .filter((booking) => booking.bookingType === 'walk_in')
          .reduce((sum, row) => sum + normalizeBookingMoney(row, { estimateMissing: false }).servicePriceEgp, 0);
        const cancelledNoShowCount = scopedInRange.filter(
          (booking) => booking.status === 'cancelled' || booking.status === 'no_show',
        ).length;
        const cashRevenueEgp = scopedReportBookings
          .filter((booking) => isCashPaymentMethod(booking.paymentMethod))
          .reduce((sum, row) => sum + normalizeBookingMoney(row, { estimateMissing: false }).servicePriceEgp, 0);
        const onlineRevenueEgp = scopedReportBookings
          .filter((booking) => !isCashPaymentMethod(booking.paymentMethod))
          .reduce((sum, row) => sum + normalizeBookingMoney(row, { estimateMissing: false }).servicePriceEgp, 0);
        openReportPrintFrameWeb({
          shopName: locale === 'ar' ? shop.nameAr : shop.name,
          reportTitle: t(`${prefix}_title`),
          rangeLabel,
          generatedAtText: formatReportGeneratedAt(new Date(), locale),
          grossRevenue: scopedFinancialTotals.gross,
          platformFee: scopedFinancialTotals.fee,
          netEarnings: scopedFinancialTotals.net,
          locale,
          insights: {
            totalBookings: scopedInRange.length,
            revenueBookingCount: scopedReportBookings.length,
            grossRevenue: scopedFinancialTotals.gross,
            appCount: appRows.length,
            walkInCount: walkRows.length,
            appRevenueEgp,
            walkInRevenueEgp,
            cashRevenueEgp,
            onlineRevenueEgp,
            cancelledNoShowCount,
          },
          rows: scopedInRange.map((booking, index) => {
            const sourceLabel = reportBookingSourceLabel(locale, booking.bookingType === 'walk_in');
            const money = normalizeBookingMoney(booking, { estimateMissing: false });
            return {
              bookingId: booking.id || `#${index + 1}`,
              customerName: formatReportCustomerName(booking.customerName),
              dateText: formatBookingDateTime(booking.scheduledAt, locale),
              typeText: sourceLabel,
              revenueEgp: money.servicePriceEgp,
            };
          }),
        });
        return;
      }
      const file = await Print.printToFileAsync({ html });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, {
          mimeType: 'application/pdf',
          dialogTitle: t(`${prefix}_share_pdf`),
        });
      } else {
        Alert.alert(t(`${prefix}_pdf_ready_title`), file.uri);
      }
    } catch {
      Alert.alert(t(`${prefix}_pdf_fail_title`), t(`${prefix}_pdf_fail_body`));
    } finally {
      setGeneratingPdf(false);
    }
  }

  const fieldStyle = [
    styles.field,
    { color: theme.text, borderColor: theme.border, backgroundColor: theme.bgElevated },
  ];
  const selectedBranchLabel =
    branchOptions?.find((option) => option.id === selectedBranchId)?.label ??
    branchOptions?.find((option) => option.id === 'all')?.label ??
    t('wash_report_all_branches_option');

  return (
    <View style={styles.wrap}>
      {menuBookingId ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('alert_cancel')}
          onPress={() => setMenuBookingId(null)}
          style={styles.menuDismissOverlay}
        />
      ) : null}
      <Text style={[styles.lead, { color: theme.textMuted }]}>
        {mode === 'history' ? t('owner_history_scope_note') : t('owner_history_lead')}
      </Text>

      {mode !== 'reports' ? (
        <>
          <View style={[styles.historyFilterBar, isRTL && styles.rowRtl]}>
            <View style={[styles.historyFilterRow, isRTL && styles.rowRtl]}>
              {historyFilterOptions.map((option) => {
                const active = historyFilter === option.id;
                return (
                  <Pressable
                    key={option.id}
                    onPress={() => setHistoryFilter(option.id)}
                    style={[
                      styles.historyFilterChip,
                      {
                        backgroundColor: active ? theme.accent : theme.bgElevated,
                        borderColor: active ? theme.accent : theme.border,
                      },
                    ]}>
                    <Text style={[styles.historyFilterText, { color: active ? theme.onAccent : theme.text }]}>
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Pressable
              onPress={onClearAllHistory}
              disabled={visibleHistoryCount === 0}
              accessibilityRole="button"
              accessibilityLabel={t('owner_history_clear_btn')}
              style={[
                styles.clearHistoryBtn,
                {
                  borderColor: theme.danger,
                  backgroundColor: theme.bgElevated,
                  opacity: visibleHistoryCount === 0 ? 0.45 : 1,
                },
              ]}>
              <FontAwesome name="trash-o" size={14} color={theme.danger} />
              <Text style={[styles.clearHistoryBtnText, { color: theme.danger }]}>
                {t('owner_history_clear_btn')}
              </Text>
            </Pressable>
          </View>
          <View style={[styles.historyDateBar, isRTL && styles.rowRtl]}>
              <View style={styles.historyDatePicker}>
                <BookingDatePicker
                  compact
                  valueYmd={historyDateYmd ?? toYmdLocal(new Date())}
                  onChangeYmd={setHistoryDateYmd}
                  locale={locale}
                  label={t('owner_history_date_filter')}
                  pickHint={t('book_date_pick_hint')}
                  minimumDate={new Date('2020-01-01T00:00:00')}
                  borderColor={theme.border}
                  backgroundColor={theme.bgElevated}
                  textColor={theme.text}
                />
              </View>
              <Pressable
                onPress={() => setHistoryDateYmd(null)}
                disabled={!historyDateYmd}
                accessibilityRole="button"
                accessibilityLabel={historyDateYmd ? t('owner_history_clear_date') : t('owner_history_all_dates')}
                style={[
                  styles.allDatesBtn,
                  {
                    borderColor: historyDateYmd ? theme.accent : theme.border,
                    backgroundColor: historyDateYmd ? theme.accentSoft : theme.bgElevated,
                    opacity: historyDateYmd ? 1 : 0.7,
                  },
                ]}>
                <Text style={[styles.allDatesBtnText, { color: historyDateYmd ? theme.accent : theme.text }]}>
                  {historyDateYmd ? t('owner_history_clear_date') : t('owner_history_all_dates')}
                </Text>
              </Pressable>
            </View>
        </>
      ) : null}

      {mode !== 'history' ? (
        <View style={[styles.reportCard, { borderColor: theme.border, backgroundColor: theme.card }]}>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>{t(`${prefix}_title`)}</Text>
          <View style={[styles.presetRow, isRTL && styles.rowRtl]}>
            {reportQuickPresets.map((preset) => {
              const active = selectedRange === preset.id;
              return (
                <Pressable
                  key={preset.id}
                  onPress={() => applyQuickPreset(preset.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={[
                    styles.presetChip,
                    {
                      borderColor: active ? theme.accent : theme.border,
                      backgroundColor: active ? theme.accent : theme.bgElevated,
                    },
                  ]}>
                  <Text style={[styles.presetChipText, { color: active ? theme.onAccent : theme.accent }]}>
                    {preset.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {branchOptions?.length ? (
            <View>
              <Text style={[styles.inlineTitle, { color: theme.text }]}>{t('wash_branch_select_title')}</Text>
              <Pressable
                onPress={() => setBranchMenuOpen((open) => !open)}
                style={[styles.branchSelectBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}>
                <Text style={[styles.branchSelectValue, { color: theme.text }]}>{selectedBranchLabel}</Text>
                <Text style={{ color: theme.textMuted }}>{branchMenuOpen ? '▲' : '▼'}</Text>
              </Pressable>
              {branchMenuOpen ? (
                <View style={[styles.branchMenuCard, { borderColor: theme.border, backgroundColor: theme.bg }]}>
                  {branchOptions.map((option) => {
                    const selected = option.id === selectedBranchId;
                    return (
                      <Pressable
                        key={option.id}
                        onPress={() => {
                          onSelectBranchId?.(option.id);
                          setBranchMenuOpen(false);
                        }}
                        style={[
                          styles.branchMenuItem,
                          selected ? { backgroundColor: theme.accentSoft, borderColor: theme.accent } : { borderColor: 'transparent' },
                        ]}>
                        <Text style={[styles.branchMenuText, { color: selected ? theme.accent : theme.text }]}>{option.label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
            </View>
          ) : null}
          <View style={styles.dateRow}>
            <BookingDatePicker
              valueYmd={reportStartYmd}
              onChangeYmd={(ymd) => {
                setReportStartYmd(ymd);
                setSelectedRange('custom');
              }}
              locale={locale}
              label={t(`${prefix}_start_date`)}
              pickHint={t('book_date_pick_hint')}
              minimumDate={new Date('2020-01-01T00:00:00')}
              borderColor={theme.border}
              backgroundColor={theme.bgElevated}
              textColor={theme.text}
            />
            <BookingDatePicker
              valueYmd={reportEndYmd}
              onChangeYmd={(ymd) => {
                setReportEndYmd(ymd);
                setSelectedRange('custom');
              }}
              locale={locale}
              label={t(`${prefix}_end_date`)}
              pickHint={t('book_date_pick_hint')}
              minimumDate={new Date('2020-01-01T00:00:00')}
              borderColor={theme.border}
              backgroundColor={theme.bgElevated}
              textColor={theme.text}
            />
          </View>
          <Text style={[styles.inlineTitle, { color: theme.text }]}>{t(`${prefix}_last_n_days`)}</Text>
          <View style={[styles.lastDaysRow, isRTL && styles.rowRtl]}>
            <TextInput
              value={lastDaysInput}
              onChangeText={setLastDaysInput}
              keyboardType="number-pad"
              placeholder={t(`${prefix}_days_placeholder`)}
              placeholderTextColor={theme.textDim}
              style={[
                fieldStyle,
                styles.lastDaysInput,
                selectedRange === 'custom' ? { borderColor: theme.accent } : null,
              ]}
            />
            <Pressable
              onPress={applyLastDaysRange}
              accessibilityRole="button"
              style={[styles.applyBtn, { backgroundColor: theme.accent }]}>
              <Text style={[styles.applyBtnText, { color: theme.onAccent }]}>{t(`${prefix}_apply_days`)}</Text>
            </Pressable>
          </View>
          <Text style={[styles.summary, { color: theme.textMuted }]}>
            {reportRange
              ? t(`${prefix}_count`)
                  .replace('{count}', String(reportBookings.length))
                  .replace('{range}', formatRangeLabel(reportRange, locale))
              : t(`${prefix}_invalid_range_body`)}
          </Text>
          {reportRange ? (
            <Text style={[styles.summary, { color: theme.textMuted }]}>
              {t(`${prefix}_ops_line`)
                .replace('{total}', String(reportOpsSummary.total))
                .replace('{done}', String(reportOpsSummary.done))
                .replace('{cancelled}', String(reportOpsSummary.cancelled))}
            </Text>
          ) : null}
          {reportRange ? (
            <Text style={[styles.moneyLine, { color: theme.text }]}>
              {t(`${prefix}_money_line`)
                .replace('{gross}', formatEgp(financialTotals.gross, locale))
                .replace('{fee}', formatEgp(financialTotals.fee, locale))
                .replace('{net}', formatEgp(financialTotals.net, locale))}
            </Text>
          ) : null}
          {reportRange ? (
            <Text style={[styles.summary, { color: theme.textMuted }]}>{t(`${prefix}_money_hint`)}</Text>
          ) : null}
          {reportOpsSummary.missingPrices > 0 ? (
            <Text style={[styles.summary, { color: theme.danger }]}>
              {t(`${prefix}_missing_prices`).replace('{count}', String(reportOpsSummary.missingPrices))}
            </Text>
          ) : null}
          {canGenerateAllBranches ? (
            <View style={styles.generateRow}>
              <Pressable
                onPress={() => {
                  void onGeneratePdf('selected');
                }}
                disabled={generatingPdf || !reportRange || !canGenerateSelectedBranch}
                style={[
                  styles.secondaryBtn,
                  styles.generateBtnHalf,
                  {
                    borderColor: theme.border,
                    backgroundColor: theme.bgElevated,
                    opacity: generatingPdf || !reportRange || !canGenerateSelectedBranch ? 0.65 : 1,
                  },
                ]}>
                <Text style={[styles.secondaryBtnText, { color: theme.text }]}>{t('wash_report_generate_branch')}</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  void onGeneratePdf('all');
                }}
                disabled={generatingPdf || !reportRange}
                style={[
                  styles.primaryBtn,
                  styles.generateBtnHalf,
                  {
                    backgroundColor: theme.accent,
                    opacity: generatingPdf || !reportRange ? 0.65 : 1,
                  },
                ]}>
                <Text style={[styles.primaryBtnText, { color: theme.onAccent }]}>
                  {generatingPdf
                    ? t(`${prefix}_generating`)
                    : t('wash_report_generate_all_branches')}
                </Text>
              </Pressable>
            </View>
          ) : (
            <Pressable
              onPress={() => {
                void onGeneratePdf('selected');
              }}
              disabled={generatingPdf || !reportRange}
              style={[styles.primaryBtn, { backgroundColor: theme.accent, opacity: generatingPdf || !reportRange ? 0.65 : 1 }]}>
              <Text style={[styles.primaryBtnText, { color: theme.onAccent }]}>
                {generatingPdf
                  ? t(`${prefix}_generating`)
                  : Platform.OS === 'web'
                    ? t(`${prefix}_download_pdf`)
                    : t(`${prefix}_generate_pdf`)}
              </Text>
            </Pressable>
          )}
        </View>
      ) : null}

      {mode === 'reports' ? null : loading ? (
        <ActivityIndicator color={theme.accent} style={{ marginTop: 24 }} />
      ) : historyRows.length === 0 ? (
        <Text style={[styles.empty, { color: theme.textMuted }]}>
          {rows.length === 0
            ? variant === 'shop'
              ? t('shop_booking_history_empty')
              : t('wash_booking_history_empty')
            : t('owner_history_filter_empty')}
        </Text>
      ) : (
        historyRows.map((booking) => {
          const menuOpen = menuBookingId === booking.id;
          const canMarkNoShow = booking.status === 'done';
          return (
            <View
              key={booking.id}
              style={[
                styles.card,
                { borderColor: theme.border, backgroundColor: theme.bgElevated },
                menuOpen ? styles.cardMenuOpen : null,
              ]}>
              <View style={styles.cardTop}>
                <View style={styles.cardMain}>
                  <Text style={[styles.when, { color: theme.text }]}>
                    {formatBookingDateTime(booking.scheduledAt, locale)}
                  </Text>
                  <Text style={[styles.meta, { color: theme.textMuted }]}>
                    {booking.customerName || booking.customerPhone} · {booking.carType}
                  </Text>
                  <View
                    style={[
                      styles.sourceBadge,
                      booking.bookingType === 'walk_in'
                        ? { backgroundColor: theme.accentSoft, borderColor: theme.accent }
                        : { backgroundColor: theme.bg, borderColor: theme.border },
                    ]}>
                    <Text
                      style={[
                        styles.sourceBadgeText,
                        { color: booking.bookingType === 'walk_in' ? theme.accent : theme.text },
                      ]}>
                      {booking.bookingType === 'walk_in' ? t('booking_source_walk_in') : t('booking_source_app')}
                    </Text>
                  </View>
                </View>
                <HistoryCardMenu
                  open={menuOpen}
                  onOpenChange={(open) => setMenuBookingId(open ? booking.id : null)}
                  accessibilityLabel={t('owner_history_menu_a11y')}
                  actions={[
                    ...(canMarkNoShow
                      ? [
                          {
                            id: 'noshow',
                            label: t('owner_history_noshow_action'),
                            destructive: true,
                            icon: 'ban' as const,
                            onPress: () => onMerchantNoShowOverride(booking),
                          },
                        ]
                      : []),
                    {
                      id: 'hide',
                      label: t('owner_history_hide'),
                      icon: 'trash-o' as const,
                      onPress: () => {
                        void onHideHistoryItem(booking);
                      },
                    },
                  ]}
                />
              </View>
              {booking.status === 'cancelled' ? (
                <View
                  style={[
                    styles.statusBadge,
                    { backgroundColor: `${theme.danger}18`, borderColor: theme.danger },
                  ]}>
                  <Text style={[styles.statusBadgeText, { color: theme.danger }]}>
                    {bookingStatusLabel('cancelled', locale)}
                  </Text>
                </View>
              ) : (
                <Text
                  style={[
                    styles.status,
                    {
                      color:
                        booking.status === 'done'
                          ? theme.green
                          : booking.status === 'no_show'
                            ? theme.danger
                            : theme.accent,
                    },
                  ]}>
                  {bookingStatusLabel(booking.status, locale)}
                </Text>
              )}
              {isAutoCompletedBooking(booking) ? (
                <Text style={[styles.autoHint, { color: theme.textMuted }]}>
                  {t('merchant_noshow_override_auto_hint')}
                </Text>
              ) : null}
            </View>
          );
        })
      )}

    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12, position: 'relative', overflow: 'visible', zIndex: 1 },
  menuDismissOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 20,
  },
  lead: { fontSize: 14, lineHeight: 20, marginBottom: 4 },
  historyFilterBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  historyFilterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, flexGrow: 1, flexShrink: 1 },
  rowRtl: { flexDirection: 'row-reverse' },
  historyDateBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'flex-end',
    marginBottom: 4,
  },
  historyDatePicker: { flexGrow: 1, flexShrink: 1, minWidth: 180, maxWidth: '100%' },
  allDatesBtn: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  allDatesBtnText: { fontSize: 13, fontWeight: '800' },
  sourceBadge: {
    alignSelf: 'flex-start',
    marginTop: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  sourceBadgeText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.2 },
  historyFilterChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  historyFilterText: { fontSize: 13, fontWeight: '800' },
  reportCard: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 8 },
  sectionTitle: { fontSize: 17, fontWeight: '800' },
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  presetChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  presetChipText: { fontSize: 12, fontWeight: '800' },
  dateRow: { gap: 8 },
  inlineTitle: { fontSize: 14, fontWeight: '700', marginTop: 4 },
  lastDaysRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  lastDaysInput: { flex: 1 },
  applyBtn: { borderRadius: 9, paddingHorizontal: 16, paddingVertical: 10, alignItems: 'center', justifyContent: 'center' },
  applyBtnText: { fontSize: 13, fontWeight: '700', letterSpacing: 0.4 },
  field: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
  summary: { fontSize: 13, lineHeight: 19 },
  moneyLine: { fontSize: 14, fontWeight: '700' },
  primaryBtn: { borderRadius: 9, paddingVertical: 12, alignItems: 'center', marginTop: 4 },
  primaryBtnText: { fontSize: 15, fontWeight: '600', letterSpacing: 0.5 },
  generateRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  generateBtnHalf: { flex: 1, marginTop: 0 },
  secondaryBtn: { borderWidth: 1, borderRadius: 9, paddingHorizontal: 14, paddingVertical: 10, alignItems: 'center' },
  secondaryBtnText: { fontSize: 13, fontWeight: '600', letterSpacing: 0.5 },
  branchSelectBtn: {
    marginTop: 4,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  branchSelectValue: { fontSize: 14, fontWeight: '700', flex: 1 },
  branchMenuCard: { marginTop: 8, borderWidth: 1, borderRadius: 12, padding: 6, gap: 4 },
  branchMenuItem: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 9 },
  branchMenuText: { fontSize: 13, fontWeight: '700' },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 8, overflow: 'visible', zIndex: 1 },
  cardMenuOpen: { zIndex: 30, elevation: 8 },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, overflow: 'visible', zIndex: 1 },
  cardMain: { flex: 1, minWidth: 0 },
  when: { fontSize: 16, fontWeight: '800', marginBottom: 4 },
  meta: { fontSize: 14, lineHeight: 20 },
  status: { fontSize: 13, fontWeight: '800', marginTop: 6 },
  statusBadge: {
    alignSelf: 'flex-start',
    marginTop: 8,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusBadgeText: { fontSize: 12, fontWeight: '800', letterSpacing: 0.3 },
  autoHint: { fontSize: 12, lineHeight: 18, marginTop: 6 },
  clearHistoryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  clearHistoryBtnText: { fontSize: 13, fontWeight: '600', letterSpacing: 0.5 },
  empty: { textAlign: 'center', fontSize: 14, lineHeight: 20, marginTop: 24 },
});
