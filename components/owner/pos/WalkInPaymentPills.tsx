import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';

export type WalkInPayChoice = 'cash' | 'online';

export function WalkInPaymentPills({
  value,
  onChange,
  cashLabel,
  onlineLabel,
}: {
  value: WalkInPayChoice;
  onChange: (value: WalkInPayChoice) => void;
  cashLabel?: string;
  onlineLabel?: string;
}) {
  const theme = useAppTheme();
  const { t, isRTL } = useI18n();
  const options: { id: WalkInPayChoice; label: string }[] = [
    { id: 'cash', label: cashLabel ?? t('pos_money_pay_cash') },
    { id: 'online', label: onlineLabel ?? t('walk_in_pay_visa_online') },
  ];

  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, { color: theme.textMuted }, isRTL && styles.rtl]}>{t('order_payment_method')}</Text>
      <View style={[styles.row, isRTL && styles.rowRtl]}>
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
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8, marginTop: 8 },
  label: { fontSize: 12, fontWeight: '800' },
  row: { flexDirection: 'row', gap: 8 },
  rowRtl: { flexDirection: 'row-reverse' },
  pill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  pillText: { fontSize: 13, fontWeight: '800' },
  rtl: { textAlign: 'right' },
});
