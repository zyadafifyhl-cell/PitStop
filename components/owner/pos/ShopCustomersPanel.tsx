import FontAwesome from '@expo/vector-icons/FontAwesome';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { OwnerSectionCard } from '@/components/owner/OwnerSectionCard';
import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';
import { listShopCustomers } from '@/lib/posRepository';
import type { ShopPosCustomer } from '@/lib/posTypes';

type Props = {
  shopId: string;
  refreshKey?: number;
};

export function ShopCustomersPanel({ shopId, refreshKey }: Props) {
  const theme = useAppTheme();
  const { t, locale, isRTL } = useI18n();
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<ShopPosCustomer[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await listShopCustomers(shopId, query));
    } finally {
      setLoading(false);
    }
  }, [shopId, query]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 180);
    return () => clearTimeout(timer);
  }, [load, refreshKey]);

  return (
    <OwnerSectionCard
      theme={theme}
      title={t('pos_crm_title')}
      headerExtra={
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('pos_crm_search')}
          placeholderTextColor={theme.textDim}
          style={[
            styles.input,
            {
              color: theme.text,
              borderColor: theme.border,
              backgroundColor: theme.bgElevated,
              textAlign: isRTL ? 'right' : 'left',
            },
          ]}
        />
      }>
      {loading ? <ActivityIndicator color={theme.accent} style={{ marginVertical: 10 }} /> : null}
      {rows.length === 0 && !loading ? (
        <Text style={[styles.meta, { color: theme.textMuted }]}>{t('pos_crm_empty')}</Text>
      ) : (
        <ScrollView style={styles.listScroll} nestedScrollEnabled showsVerticalScrollIndicator>
          {rows.map((customer) => (
            <View key={customer.id} style={[styles.row, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}>
              <Text style={[styles.name, { color: theme.text }]}>{customer.fullName || customer.phone}</Text>
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                {customer.phone}
                {customer.carType &&
                !['sedan', 'suv', 'truck', 'hatchback', 'coupe', 'van', 'other'].includes(customer.carType)
                  ? ` · ${customer.carType}`
                  : ''}
              </Text>
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                {t('pos_crm_visits').replace('{count}', String(customer.totalVisits))}
                {customer.lastVisitAt
                  ? ` · ${new Date(customer.lastVisitAt).toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-GB')}`
                  : ''}
              </Text>
            </View>
          ))}
        </ScrollView>
      )}
      <Pressable
        onPress={() => void load()}
        disabled={loading}
        accessibilityRole="button"
        accessibilityLabel={t('pos_crm_refresh')}
        style={({ pressed, hovered }) => [
          styles.refresh,
          isRTL && styles.refreshRtl,
          {
            backgroundColor: pressed || hovered ? theme.accentHover : theme.accent,
            opacity: loading ? 0.7 : 1,
          },
        ]}>
        {loading ? (
          <ActivityIndicator color={theme.onAccent} size="small" />
        ) : (
          <FontAwesome name="refresh" size={13} color={theme.onAccent} />
        )}
        <Text style={[styles.refreshText, { color: theme.onAccent }]}>{t('pos_crm_refresh')}</Text>
      </Pressable>
    </OwnerSectionCard>
  );
}

const styles = StyleSheet.create({
  input: {
    width: '100%',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 12,
  },
  listScroll: { maxHeight: 220, marginTop: 8 },
  row: { borderWidth: 1, borderRadius: 12, padding: 10, marginBottom: 6 },
  name: { fontSize: 15, fontWeight: '800' },
  meta: { fontSize: 12, fontWeight: '600', marginTop: 2 },
  refresh: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 10,
    paddingVertical: 10,
    marginTop: 8,
  },
  refreshRtl: { flexDirection: 'row-reverse' },
  refreshText: { fontSize: 13, fontWeight: '800' },
});
