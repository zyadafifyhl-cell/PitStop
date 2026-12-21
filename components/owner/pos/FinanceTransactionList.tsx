import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';
import { formatEgp } from '@/lib/booking/reporting';
import type { TranslationKey } from '@/lib/i18n/strings';
import type { FinanceActivityRow, FinanceSaleTender } from '@/lib/posTypes';
import { toTitleCaseLabelTrimmed } from '@/lib/text/titleCaseLabel';

export type TenderFilter = 'all' | 'cash' | 'online';
export type TypeFilter = 'all' | 'income' | 'expenses';

export function FinanceFilterPills<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { id: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const theme = useAppTheme();
  const { isRTL } = useI18n();
  return (
    <View style={[styles.pills, isRTL && styles.rowRtl]}>
      {options.map((option) => {
        const active = value === option.id;
        return (
          <Pressable
            key={option.id}
            onPress={() => onChange(option.id)}
            style={[
              styles.pill,
              {
                backgroundColor: active ? theme.accent : theme.card,
                borderColor: active ? theme.accent : theme.border,
              },
            ]}>
            <Text style={[styles.pillText, { color: active ? theme.onAccent : theme.text }]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function filterFinanceRows(
  rows: FinanceActivityRow[],
  tender: TenderFilter,
  type: TypeFilter,
): FinanceActivityRow[] {
  return rows.filter((row) => {
    const income = row.direction === 'in';
    if (type === 'income' && !income) return false;
    if (type === 'expenses' && income) return false;
    if (!income || tender === 'all') return true;
    const method = row.tender ?? 'cash';
    if (tender === 'cash') return method === 'cash';
    return method !== 'cash';
  });
}

export function FinanceTransactionRow({ row }: { row: FinanceActivityRow }) {
  const theme = useAppTheme();
  const { t, locale, isRTL } = useI18n();
  const income = row.direction === 'in';
  const car = toTitleCaseLabelTrimmed(row.carModel);
  const customer = toTitleCaseLabelTrimmed(row.customerName);
  const service = locale === 'ar' ? row.serviceNameAr || row.serviceName : row.serviceName || row.serviceNameAr;
  const commission = row.category === 'fee';
  const title = income
    ? car || customer || t('pos_finance_cat_sale')
    : commission
      ? car || service || t('pos_finance_cat_fee')
      : expenseTitle(row, t);
  const signed = `${income ? '+' : '−'}${formatEgp(row.amount, locale)}`;

  return (
    <View style={[styles.row, { borderBottomColor: theme.border }]}>
      <View style={[styles.top, isRTL && styles.rowRtl]}>
        <View style={styles.copy}>
          <Text numberOfLines={1} style={[styles.title, { color: theme.text }, isRTL && styles.rtl]}>
            {title}
          </Text>
          {customer ? (
            <Text numberOfLines={1} style={[styles.sub, { color: theme.textMuted }, isRTL && styles.rtl]}>
              {customer}
            </Text>
          ) : null}
        </View>
        <View style={[styles.amountCol, isRTL && styles.amountRtl]}>
          <Text style={[styles.amount, { color: income ? theme.success : theme.danger }]}>{signed}</Text>
          {income ? <PayBadge tender={row.tender ?? 'cash'} /> : null}
        </View>
      </View>
      <View style={[styles.meta, isRTL && styles.rowRtl]}>
        {(income || commission) && service ? (
          <Text numberOfLines={1} style={[styles.sub, { color: theme.textMuted, flexShrink: 1 }]}>
            {service}
          </Text>
        ) : null}
        {income ? (
          <View style={[styles.badge, { backgroundColor: theme.bg, borderColor: theme.border }]}>
            <Text style={[styles.badgeText, { color: theme.textMuted }]}>
              {row.source === 'walk_in' ? t('pos_money_source_walk_in') : t('pos_money_source_app')}
            </Text>
          </View>
        ) : (
          <View style={[styles.badge, { backgroundColor: theme.bg, borderColor: theme.border }]}>
            <Text style={[styles.badgeText, { color: theme.textMuted }]}>
              {commission ? t('pos_finance_cat_fee') : t('pos_money_type_expenses')}
            </Text>
          </View>
        )}
        {row.at ? (
          <Text style={[styles.sub, { color: theme.textDim }]}>
            {new Date(row.at).toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB', {
              day: 'numeric',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
            })}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function PayBadge({ tender }: { tender: FinanceSaleTender }) {
  const theme = useAppTheme();
  const { t } = useI18n();
  const label = tender === 'cash' ? t('pos_money_pay_cash') : t('walk_in_pay_visa_online');
  return (
    <View style={[styles.badge, { backgroundColor: theme.accentSoft, borderColor: theme.chipBorder }]}>
      <Text style={[styles.badgeText, { color: theme.accent }]}>{label}</Text>
    </View>
  );
}

function expenseTitle(row: FinanceActivityRow, t: (key: TranslationKey) => string) {
  if (row.description === 'daily_wage') return t('pos_payroll_type_payroll');
  if (row.description === 'commission') return t('pos_payroll_type_commission');
  if (row.description === 'monthly_salary') return t('pos_payroll_type_monthly_salary');
  if (row.description === 'advance_deduction') return t('pos_payroll_type_advance_deduction');
  if (row.category === 'fee') return t('pos_finance_cat_fee');
  return row.description;
}

const styles = StyleSheet.create({
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  pillText: { fontSize: 12, fontWeight: '800' },
  row: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, gap: 4 },
  top: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start' },
  copy: { flex: 1, minWidth: 0 },
  title: { fontSize: 14, fontWeight: '800' },
  sub: { fontSize: 12, fontWeight: '600' },
  amountCol: { alignItems: 'flex-end', gap: 4 },
  amountRtl: { alignItems: 'flex-start' },
  amount: { fontSize: 14, fontWeight: '800' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  badge: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2 },
  badgeText: { fontSize: 10, fontWeight: '800' },
  rowRtl: { flexDirection: 'row-reverse' },
  rtl: { textAlign: 'right' },
});
