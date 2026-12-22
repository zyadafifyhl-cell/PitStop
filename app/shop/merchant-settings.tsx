import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Linking from 'expo-linking';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { CompactProfileCard } from '@/components/account/CompactProfileCard';
import { MerchantNavRow } from '@/components/owner/merchant/MerchantNavRow';
import { SettingsToggleRow } from '@/components/ui/SettingsToggleRow';
import { useI18n } from '@/context/I18nContext';
import { useShopAuth } from '@/context/ShopAuthContext';
import { useAppTheme, useThemePreference } from '@/context/ThemePreferenceContext';
import { useAppSignOut } from '@/lib/auth/useAppSignOut';
import { getActiveWashBranch, getWashBranchState, type WashBranchContext } from '@/lib/booking/wash/washBranchStorage';
import { showCustomConfirm } from '@/lib/ui/CustomConfirmProvider';

export default function MerchantSettingsScreen() {
  const theme = useAppTheme();
  const { preference, setPreference } = useThemePreference();
  const { t, isRTL, locale, setLocale } = useI18n();
  const { ready, shop, shopStaff, staff } = useShopAuth();
  const { signOut, busy: signingOut } = useAppSignOut();

  const branchCtx = useMemo<WashBranchContext | undefined>(
    () => (shopStaff ? { staff: shopStaff } : undefined),
    [shopStaff],
  );

  const [loading, setLoading] = useState(true);
  const [branchName, setBranchName] = useState('');

  const displayName =
    staff?.fullName?.trim() ||
    shopStaff?.fullName?.trim() ||
    shop?.name ||
    '—';
  const displayEmail = shopStaff?.email ?? staff?.email ?? shop?.ownerEmail ?? '—';
  const roleLabel =
    staff?.role === 'owner' || staff?.role === 'branch_manager'
      ? t('wash_role_owner')
      : t('merchant_settings_role_unknown');
  const loadBranch = useCallback(async () => {
    if (!shop) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      await getWashBranchState(shop, branchCtx);
      const branch = await getActiveWashBranch(shop, branchCtx);
      setBranchName(branch.profileName || branch.name);
    } finally {
      setLoading(false);
    }
  }, [shop, branchCtx]);

  useFocusEffect(
    useCallback(() => {
      void loadBranch();
    }, [loadBranch]),
  );

  async function clearLocalPitstopCache() {
    try {
      const keys = await AsyncStorage.getAllKeys();
      const pitstopKeys = keys.filter((key) => key.startsWith('@pitstop/'));
      if (pitstopKeys.length) {
        await AsyncStorage.multiRemove(pitstopKeys);
      }
      if (typeof window !== 'undefined') {
        sessionStorage.clear();
      }
    } catch {
      // Best-effort cache wipe; sign-out still proceeds.
    }
  }

  function onSignOutPress() {
    if (signingOut) return;
    showCustomConfirm({
      title: t('merchant_settings_sign_out_confirm_title'),
      message: t('merchant_settings_sign_out_confirm_body'),
      confirmLabel: t('merchant_settings_sign_out'),
      cancelLabel: t('alert_cancel'),
      destructive: true,
      onConfirm: async () => {
        await clearLocalPitstopCache();
        await signOut({ welcomeFocus: 'owner' });
      },
    });
  }

  function onOpenSupport() {
    Alert.alert(t('merchant_settings_support_contact_row'), t('merchant_settings_support_contact_subtitle'), [
      { text: t('alert_cancel'), style: 'cancel' },
      {
        text: t('merchant_settings_support_email_action'),
        onPress: () => {
          void Linking.openURL('mailto:Pitstopeg26@gmail.com');
        },
      },
      {
        text: t('merchant_settings_support_call_action'),
        onPress: () => {
          void Linking.openURL('tel:01033332022');
        },
      },
    ]);
  }

  if (!ready) {
    return (
      <View style={[styles.center, { backgroundColor: theme.bg }]}>
        <ActivityIndicator color={theme.accent} />
      </View>
    );
  }

  if (!shop) {
    return (
      <View style={[styles.center, { backgroundColor: theme.bg }]}>
        <Text style={[styles.empty, { color: theme.textMuted }]}>{t('merchant_settings_login_required')}</Text>
        <Pressable onPress={() => router.replace('/shop')} style={[styles.primaryBtn, { backgroundColor: theme.accent }]}>
          <Text style={[styles.primaryBtnText, { color: theme.onAccent }]}>{t('shop_login_btn')}</Text>
        </Pressable>
      </View>
    );
  }

  const subtitle = [displayEmail, roleLabel, loading ? null : branchName ? `${t('wash_branch_label')}: ${branchName}` : null]
    .filter(Boolean)
    .join(' · ');

  return (
    <ScrollView style={[styles.screen, { backgroundColor: theme.bg }]} contentContainerStyle={styles.content}>
      <CompactProfileCard name={displayName} subtitle={subtitle} />

      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Text style={[styles.groupLabel, { color: theme.textMuted }, isRTL && styles.textRtl]}>
          {t('merchant_settings_security_title')}
        </Text>
        <MerchantNavRow
          theme={theme}
          icon="lock"
          label={t('merchant_settings_change_password')}
          subtitle={t('merchant_settings_change_password_subtitle')}
          onPress={() => router.push('/shop/merchant-password')}
          showDivider={false}
        />
      </View>

      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Text style={[styles.groupLabel, { color: theme.textMuted }, isRTL && styles.textRtl]}>
          {t('merchant_settings_preferences_title')}
        </Text>
        <SettingsToggleRow
          icon="language"
          label={t('merchant_settings_language_row')}
          value={locale}
          options={[
            { id: 'en', label: t('settings_lang_en_short') },
            { id: 'ar', label: t('settings_lang_ar_short') },
          ]}
          onChange={(next) => {
            void setLocale(next);
          }}
        />
        <SettingsToggleRow
          icon="adjust"
          label={t('settings_theme_title')}
          value={preference}
          options={[
            { id: 'light', label: t('settings_theme_light_short'), icon: 'sun-o' },
            { id: 'dark', label: t('settings_theme_dark_short'), icon: 'moon-o' },
          ]}
          onChange={(next) => {
            void setPreference(next);
          }}
        />
      </View>

      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Text style={[styles.groupLabel, { color: theme.textMuted }, isRTL && styles.textRtl]}>
          {t('merchant_settings_support_legal_title')}
        </Text>
        <MerchantNavRow
          theme={theme}
          icon="file-text-o"
          label={t('merchant_settings_terms_row')}
          subtitle={t('merchant_settings_terms_subtitle')}
          onPress={() => router.push('/shop/merchant-terms')}
        />
        <MerchantNavRow
          theme={theme}
          icon="shield"
          label={t('merchant_settings_privacy_row')}
          subtitle={t('merchant_settings_privacy_subtitle')}
          onPress={() => router.push('/shop/merchant-privacy')}
        />
        <MerchantNavRow
          theme={theme}
          icon="life-ring"
          label={t('merchant_settings_support_contact_row')}
          subtitle={t('merchant_settings_support_contact_subtitle')}
          onPress={onOpenSupport}
          showDivider={false}
        />
      </View>

      <Pressable
        onPress={onSignOutPress}
        disabled={signingOut}
        style={({ pressed }) => [styles.signOutBtn, { opacity: signingOut || pressed ? 0.7 : 1 }]}>
        <Text style={[styles.signOutText, { color: theme.textMuted }]}>{t('merchant_settings_sign_out')}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { width: '100%', maxWidth: 1024, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 12, paddingBottom: 32 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  empty: { textAlign: 'center', fontSize: 14, lineHeight: 20, marginBottom: 16 },
  primaryBtn: { borderRadius: 9, paddingHorizontal: 20, paddingVertical: 12 },
  primaryBtnText: { fontSize: 15, fontWeight: '600', letterSpacing: 0.5 },
  card: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 2,
    marginBottom: 10,
  },
  groupLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  textRtl: { textAlign: 'right' },
  signOutBtn: { marginTop: 8, paddingVertical: 12, alignItems: 'center' },
  signOutText: { fontSize: 14, fontWeight: '700' },
});
