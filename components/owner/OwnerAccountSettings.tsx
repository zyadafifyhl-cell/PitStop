import { router } from 'expo-router';
import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Linking from 'expo-linking';
import { Alert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { MerchantNavRow } from '@/components/owner/merchant/MerchantNavRow';
import { SettingsToggleRow } from '@/components/ui/SettingsToggleRow';
import { OwnerShopAreaCard } from '@/components/owner/OwnerShopAreaCard';
import { useI18n } from '@/context/I18nContext';
import { useAppTheme, useThemePreference } from '@/context/ThemePreferenceContext';
import { useAppSignOut } from '@/lib/auth/useAppSignOut';

type ExtraRow = {
  label: string;
  subtitle?: string;
  onPress: () => void;
};

type Props = {
  extraPreferenceRows?: ExtraRow[];
};

export function OwnerAccountSettings({ extraPreferenceRows = [] }: Props) {
  const theme = useAppTheme();
  const { t, locale, setLocale, isRTL } = useI18n();
  const { preference, setPreference } = useThemePreference();
  const { signOut, busy: signingOut } = useAppSignOut();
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
    const doSignOut = async () => {
      await clearLocalPitstopCache();
      await signOut({ welcomeFocus: 'owner' });
    };
    if (Platform.OS === 'web') {
      void doSignOut();
      return;
    }
    Alert.alert(t('merchant_settings_sign_out_confirm_title'), t('merchant_settings_sign_out_confirm_body'), [
      { text: t('alert_cancel'), style: 'cancel' },
      {
        text: t('merchant_settings_sign_out'),
        style: 'destructive',
        onPress: () => {
          void doSignOut();
        },
      },
    ]);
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

  return (
    <>
      <OwnerShopAreaCard />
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
        {extraPreferenceRows.map((row, index) => (
          <MerchantNavRow
            key={row.label}
            theme={theme}
            icon="bell-o"
            label={row.label}
            subtitle={row.subtitle}
            onPress={row.onPress}
            showDivider={index < extraPreferenceRows.length - 1}
          />
        ))}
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
    </>
  );
}

const styles = StyleSheet.create({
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
  signOutBtn: { marginTop: 6, marginBottom: 8, paddingVertical: 12, alignItems: 'center' },
  signOutText: { fontSize: 14, fontWeight: '700' },
});
