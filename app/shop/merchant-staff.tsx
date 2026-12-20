import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { MerchantSettingsCard } from '@/components/owner/merchant/MerchantSettingsCard';
import { BranchEmployeesSection } from '@/components/owner/wash/BranchEmployeesSection';
import { useI18n } from '@/context/I18nContext';
import { useShopAuth } from '@/context/ShopAuthContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';
import { listBranchEmployeesRemote } from '@/lib/booking/wash/branchRepository';
import {
  getActiveWashBranch,
  getWashBranchState,
  setActiveWashBranch,
  type WashBranchContext,
} from '@/lib/booking/wash/washBranchStorage';
import type { WashBranch } from '@/lib/booking/wash/types';
import type { DbBranchEmployee } from '@/lib/supabase/database.types';

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function branchLabel(branch: WashBranch, locale: 'en' | 'ar'): string {
  return locale === 'ar' ? branch.nameAr || branch.name : branch.name;
}

export default function MerchantStaffScreen() {
  const theme = useAppTheme();
  const { t, locale } = useI18n();
  const { ready, shop, shopStaff, isOwner } = useShopAuth();

  const branchCtx = useMemo<WashBranchContext | undefined>(
    () => (shopStaff ? { staff: shopStaff } : undefined),
    [shopStaff],
  );

  const [loading, setLoading] = useState(true);
  const [branches, setBranches] = useState<WashBranch[]>([]);
  const [activeBranchId, setActiveBranchId] = useState<string | null>(null);
  const [employees, setEmployees] = useState<DbBranchEmployee[]>([]);

  const activeBranch = branches.find((b) => b.id === activeBranchId) ?? branches[0] ?? null;

  const loadStaff = useCallback(async () => {
    if (!shop || !isOwner) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const state = await getWashBranchState(shop, branchCtx);
      setBranches(state.branches);
      const branch = await getActiveWashBranch(shop, branchCtx);
      setActiveBranchId(branch.id);
      if (!isUuid(branch.id)) {
        setEmployees([]);
        return;
      }
      const employeeRows = await listBranchEmployeesRemote(branch.id);
      setEmployees(employeeRows);
    } finally {
      setLoading(false);
    }
  }, [shop, branchCtx, isOwner]);

  useFocusEffect(
    useCallback(() => {
      if (!ready) return;
      if (!isOwner) {
        router.replace('/shop/merchant-settings');
        return;
      }
      void loadStaff();
    }, [ready, isOwner, loadStaff]),
  );

  useEffect(() => {
    if (!shop || !activeBranchId || !isUuid(activeBranchId)) return;
    let cancelled = false;
    (async () => {
      const employeeRows = await listBranchEmployeesRemote(activeBranchId);
      if (cancelled) return;
      setEmployees(employeeRows);
    })();
    return () => {
      cancelled = true;
    };
  }, [shop, activeBranchId]);

  async function onSelectBranch(branchId: string) {
    if (!shop) return;
    setActiveBranchId(branchId);
    await setActiveWashBranch(shop, branchId, branchCtx);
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
      <MerchantSettingsCard theme={theme} title={t('merchant_staff_branches_title')} subtitle={t('merchant_staff_branches_lead')}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.branchRow}>
          {branches.map((branch) => {
            const active = branch.id === activeBranchId;
            return (
              <Pressable
                key={branch.id}
                onPress={() => void onSelectBranch(branch.id)}
                style={[
                  styles.branchChip,
                  {
                    backgroundColor: active ? theme.accent : theme.bgElevated,
                    borderColor: active ? theme.accent : theme.border,
                  },
                ]}>
                <Text style={{ color: active ? theme.onAccent : theme.text, fontWeight: '800', fontSize: 12 }}>
                  {branchLabel(branch, locale)}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </MerchantSettingsCard>

      {activeBranch && isUuid(activeBranch.id) ? (
        <BranchEmployeesSection
          shopId={shop.id}
          branchId={activeBranch.id}
          employees={employees}
          loading={loading}
          onEmployeesChange={setEmployees}
        />
      ) : loading ? (
        <ActivityIndicator color={theme.accent} />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { width: '100%', maxWidth: 1024, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 48 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  branchRow: { gap: 8, paddingVertical: 4 },
  branchChip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
});
