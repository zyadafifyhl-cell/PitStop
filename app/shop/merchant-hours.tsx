import { useFocusEffect } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { MerchantSettingsCard } from '@/components/owner/merchant/MerchantSettingsCard';
import { WeeklyHoursEditor } from '@/components/owner/WeeklyHoursEditor';
import { useI18n } from '@/context/I18nContext';
import { useShopAuth } from '@/context/ShopAuthContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';
import { normalizeWeeklyHoursRows, weeklyHoursAreValid } from '@/lib/booking/halfHourTimes';
import type { ShopDayHours } from '@/lib/booking/types';
import { defaultWeeklyHours } from '@/lib/booking/shopSchedule';
import {
  getActiveWashBranch,
  saveWashBranchWeeklyHours,
  type WashBranchContext,
} from '@/lib/booking/wash/washBranchStorage';

export default function MerchantHoursScreen() {
  const theme = useAppTheme();
  const { t } = useI18n();
  const { ready, shop, shopStaff } = useShopAuth();

  const branchCtx = useMemo<WashBranchContext | undefined>(
    () => (shopStaff ? { staff: shopStaff } : undefined),
    [shopStaff],
  );

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [weeklyHours, setWeeklyHours] = useState<ShopDayHours[]>(defaultWeeklyHours());

  const loadHours = useCallback(async () => {
    if (!shop) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const branch = await getActiveWashBranch(shop, branchCtx);
      setWeeklyHours(normalizeWeeklyHoursRows(branch.weeklyHours?.length ? branch.weeklyHours : defaultWeeklyHours()));
    } finally {
      setLoading(false);
    }
  }, [shop, branchCtx]);

  useFocusEffect(
    useCallback(() => {
      void loadHours();
    }, [loadHours]),
  );

  async function onSave() {
    if (!shop) return;
    const nextHours = normalizeWeeklyHoursRows(weeklyHours);
    if (!weeklyHoursAreValid(nextHours)) {
      Alert.alert(t('wash_hours_invalid_title'), t('wash_hours_invalid_body'));
      return;
    }
    setSaving(true);
    try {
      await saveWashBranchWeeklyHours(shop, nextHours, branchCtx);
      setWeeklyHours(nextHours);
      Alert.alert(t('wash_hours_saved_title'), t('wash_hours_saved_body'));
    } catch {
      Alert.alert(t('merchant_hours_fail_title'), t('merchant_hours_fail_body'));
    } finally {
      setSaving(false);
    }
  }

  if (!ready || !shop) {
    return (
      <View style={[styles.center, { backgroundColor: theme.bg }]}>
        <ActivityIndicator color={theme.accent} />
      </View>
    );
  }

  return (
    <ScrollView style={[styles.screen, { backgroundColor: theme.bg }]} contentContainerStyle={styles.content}>
      <MerchantSettingsCard theme={theme} title={t('merchant_hours_title')} subtitle={t('merchant_hours_lead')}>
        {loading ? (
          <ActivityIndicator color={theme.accent} style={{ marginTop: 16 }} />
        ) : (
          <WeeklyHoursEditor hours={weeklyHours} onChange={setWeeklyHours} showBreaks />
        )}

        <Pressable
          onPress={() => void onSave()}
          disabled={saving || loading}
          style={[styles.primaryBtn, { backgroundColor: theme.accent, opacity: saving || loading ? 0.65 : 1 }]}>
          <Text style={[styles.primaryBtnText, { color: theme.onAccent }]}>
            {saving ? t('merchant_hours_saving') : t('wash_hours_save')}
          </Text>
        </Pressable>
      </MerchantSettingsCard>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { width: '100%', maxWidth: 1024, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 48 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  primaryBtn: { borderRadius: 9, paddingVertical: 13, alignItems: 'center', marginTop: 14 },
  primaryBtnText: { fontSize: 15, fontWeight: '600', letterSpacing: 0.5 },
});
