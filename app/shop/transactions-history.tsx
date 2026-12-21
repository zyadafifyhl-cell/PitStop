import { router } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';

import {
  FinanceFilterPills,
  FinanceTransactionRow,
  filterFinanceRows,
  type TenderFilter,
  type TypeFilter,
} from '@/components/owner/pos/FinanceTransactionList';
import { BookingDatePicker } from '@/components/ui/BookingDatePicker';
import { useI18n } from '@/context/I18nContext';
import { useShopAuth } from '@/context/ShopAuthContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';
import { registerScrollTarget } from '@/lib/navigation/scrollAppToTop';
import { dateFromYmd, toDateYmd } from '@/lib/booking/format';
import { useDataChanges } from '@/lib/data/dataChanges';
import {
  fetchFinanceActivity,
  monthTimeframeDate,
  rangeForAnalyticsTimeframe,
  recentMonthTimeframes,
} from '@/lib/posRepository';
import type { FinanceActivityRow, ShopAnalyticsTimeframe } from '@/lib/posTypes';

type TimeMode = 'day' | 'month' | 'range';

function startOfDay(ymd: string): Date {
  return dateFromYmd(ymd) ?? new Date();
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

export default function TransactionsHistoryScreen() {
  const theme = useAppTheme();
  const { t, locale, isRTL } = useI18n();
  const { shop } = useShopAuth();
  const todayYmd = toDateYmd(new Date());
  const yesterdayYmd = toDateYmd(addDays(new Date(), -1));
  const [mode, setMode] = useState<TimeMode>('day');
  const [dayYmd, setDayYmd] = useState(todayYmd);
  const [month, setMonth] = useState<ShopAnalyticsTimeframe>(
    `month:${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`,
  );
  const [fromYmd, setFromYmd] = useState(todayYmd);
  const [toYmd, setToYmd] = useState(todayYmd);
  const [allTime, setAllTime] = useState(false);
  const [tender, setTender] = useState<TenderFilter>('all');
  const [type, setType] = useState<TypeFilter>('all');
  const [rows, setRows] = useState<FinanceActivityRow[]>([]);
  const [loading, setLoading] = useState(false);
  const months = useMemo(() => recentMonthTimeframes(12), []);
  const scrollRef = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    return registerScrollTarget({
      scrollTo: (options) => scrollRef.current?.scrollTo(options),
    });
  }, []);

  const range = useMemo(() => {
    if (mode === 'day') {
      const from = startOfDay(dayYmd);
      return { from, to: addDays(from, 1) };
    }
    if (mode === 'month') return rangeForAnalyticsTimeframe(month);
    if (allTime) return { from: new Date(2020, 0, 1), to: addDays(new Date(), 1) };
    const from = startOfDay(fromYmd);
    const toStart = startOfDay(toYmd);
    const end = from <= toStart ? toStart : from;
    const start = from <= toStart ? from : toStart;
    return { from: start, to: addDays(end, 1) };
  }, [allTime, dayYmd, fromYmd, mode, month, toYmd]);

  async function reload() {
    if (!shop?.id) {
      setRows([]);
      return;
    }
    setLoading(true);
    try {
      setRows(await fetchFinanceActivity(shop.id, range.from.toISOString(), range.to.toISOString()));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, [shop?.id, range.from, range.to]);

  useDataChanges(['finance', 'bookings'], () => {
    void reload();
  });

  const visible = useMemo(() => filterFinanceRows(rows, tender, type), [rows, tender, type]);
  const webDir = Platform.OS === 'web' ? ({ dir: isRTL ? 'rtl' : 'ltr' } as object) : null;
  const historyMin = new Date(2020, 0, 1);

  if (!shop) {
    return (
      <View style={[styles.center, { backgroundColor: theme.bg }]}>
        <Text style={{ color: theme.text }}>{t('book_shop_not_found')}</Text>
      </View>
    );
  }

  return (
    <ScrollView
      ref={scrollRef}
      style={[styles.screen, { backgroundColor: theme.bg }]}
      contentContainerStyle={styles.content}
      {...webDir}>
      <Pressable onPress={() => router.back()} style={styles.backBtn}>
        <Text style={[styles.backText, { color: theme.accent }, isRTL && styles.rtl]}>{t('wash_notif_back')}</Text>
      </Pressable>
      <Text style={[styles.title, { color: theme.text }, isRTL && styles.rtl]}>{t('pos_money_history')}</Text>

      <FinanceFilterPills
        value={mode}
        onChange={(next) => {
          setMode(next);
          if (next !== 'range') setAllTime(false);
        }}
        options={[
          { id: 'day', label: t('pos_money_filter_day') },
          { id: 'month', label: t('pos_money_filter_month') },
          { id: 'range', label: t('pos_money_filter_range') },
        ]}
      />

      {mode === 'day' ? (
        <View style={styles.block}>
          <FinanceFilterPills
            value={dayYmd === todayYmd ? 'today' : dayYmd === yesterdayYmd ? 'yesterday' : 'picked'}
            onChange={(next) => {
              if (next === 'today') setDayYmd(todayYmd);
              if (next === 'yesterday') setDayYmd(yesterdayYmd);
            }}
            options={[
              { id: 'today', label: t('pos_finance_today') },
              { id: 'yesterday', label: t('pos_money_yesterday') },
              { id: 'picked', label: t('pos_money_pick_day') },
            ]}
          />
          <BookingDatePicker
            valueYmd={dayYmd}
            onChangeYmd={setDayYmd}
            locale={locale}
            label={t('pos_money_pick_day')}
            pickHint={t('pos_money_pick_day')}
            minimumDate={historyMin}
            compact
          />
        </View>
      ) : null}

      {mode === 'month' ? (
        <View style={[styles.monthWrap, isRTL && styles.rowRtl]}>
          {months.map((item) => {
            const active = month === item;
            const date = monthTimeframeDate(item);
            const label = date
              ? new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-US', { month: 'short', year: 'numeric' }).format(date)
              : item;
            return (
              <Pressable
                key={item}
                onPress={() => setMonth(item)}
                style={[
                  styles.monthPill,
                  {
                    backgroundColor: active ? theme.accent : theme.card,
                    borderColor: active ? theme.accent : theme.border,
                  },
                ]}>
                <Text style={{ color: active ? theme.onAccent : theme.text, fontWeight: '800', fontSize: 12 }}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {mode === 'range' ? (
        <View style={styles.block}>
          <FinanceFilterPills
            value={allTime ? 'all' : 'custom'}
            onChange={(next) => setAllTime(next === 'all')}
            options={[
              { id: 'all', label: t('pos_money_filter_all') },
              { id: 'custom', label: t('pos_money_custom_range') },
            ]}
          />
          {!allTime ? (
            <View style={[styles.rangeRow, isRTL && styles.rowRtl]}>
              <View style={styles.rangeField}>
                <BookingDatePicker
                  valueYmd={fromYmd}
                  onChangeYmd={setFromYmd}
                  locale={locale}
                  label={t('pos_money_from')}
                  pickHint={t('pos_money_from')}
                  minimumDate={historyMin}
                  compact
                />
              </View>
              <View style={styles.rangeField}>
                <BookingDatePicker
                  valueYmd={toYmd}
                  onChangeYmd={setToYmd}
                  locale={locale}
                  label={t('pos_money_to')}
                  pickHint={t('pos_money_to')}
                  minimumDate={historyMin}
                  compact
                />
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      <FinanceFilterPills
        value={tender}
        onChange={setTender}
        options={[
          { id: 'all', label: t('pos_money_filter_all') },
          { id: 'cash', label: t('pos_money_cash') },
          { id: 'online', label: t('walk_in_pay_visa_online') },
        ]}
      />
      <FinanceFilterPills
        value={type}
        onChange={setType}
        options={[
          { id: 'all', label: t('pos_money_filter_all') },
          { id: 'income', label: t('pos_money_type_income') },
          { id: 'expenses', label: t('pos_money_type_expenses') },
        ]}
      />

      <View style={[styles.list, { backgroundColor: theme.card, borderColor: theme.border }]}>
        {loading ? <ActivityIndicator color={theme.accent} /> : null}
        {!loading && visible.length === 0 ? (
          <Text style={[styles.empty, { color: theme.textMuted }, isRTL && styles.rtl]}>{t('pos_finance_tx_empty')}</Text>
        ) : null}
        {visible.map((row) => (
          <FinanceTransactionRow key={row.id} row={row} />
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { width: '100%', maxWidth: 960, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 32, gap: 12 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  backBtn: { paddingVertical: 4, alignSelf: 'flex-start' },
  backText: { fontSize: 14, fontWeight: '700' },
  title: { fontSize: 24, fontWeight: '800' },
  block: { gap: 10 },
  monthWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  monthPill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  rangeRow: { flexDirection: 'row', gap: 10 },
  rangeField: { flex: 1, minWidth: 0 },
  list: { borderWidth: 1, borderRadius: 14, padding: 14 },
  empty: { fontSize: 13, fontWeight: '600' },
  rowRtl: { flexDirection: 'row-reverse' },
  rtl: { textAlign: 'right' },
});
