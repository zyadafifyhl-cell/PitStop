import FontAwesome from '@expo/vector-icons/FontAwesome';
import { router, useFocusEffect, type Href } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';

import { CompactProfileCard } from '@/components/account/CompactProfileCard';
import { PrivacySettingsModal } from '@/components/settings/PrivacySettingsModal';
import { SettingsRow } from '@/components/ui/SettingsRow';
import { SettingsToggleRow } from '@/components/ui/SettingsToggleRow';
import { BOXED_OVERLAY } from '@/constants/Theme';
import { SUPPORT } from '@/constants/support';
import { useCustomerAuth } from '@/context/CustomerAuthContext';
import { useI18n } from '@/context/I18nContext';
import { useAppTheme, useThemePreference } from '@/context/ThemePreferenceContext';
import { useAppSignOut } from '@/lib/auth/useAppSignOut';
import { registerScrollTarget } from '@/lib/navigation/scrollAppToTop';
import { formatEgp } from '@/lib/booking/reporting';
import { getMyPenaltyBalance } from '@/lib/booking/storage';
import {
  openSupportEmail,
  openSupportPhone,
  openSupportWhatsApp,
} from '@/lib/linking/contact';
import { showCustomConfirm } from '@/lib/ui/CustomConfirmProvider';

export default function SettingsScreen() {
  const { t, tp, locale, setLocale, isRTL } = useI18n();
  const theme = useAppTheme();
  const { preference, setPreference } = useThemePreference();
  const { customer, isGuest, resetPassword, verifyPassword, updateProfile, deleteAccount } = useCustomerAuth();
  const { signOut, busy: signingOut } = useAppSignOut();
  const [privacyVisible, setPrivacyVisible] = React.useState(false);
  const [termsVisible, setTermsVisible] = React.useState(false);
  const [penaltyOwed, setPenaltyOwed] = useState(0);

  useFocusEffect(
    useCallback(() => {
      if (!customer?.id || isGuest) {
        setPenaltyOwed(0);
        return;
      }
      let cancelled = false;
      void getMyPenaltyBalance()
        .then((balance) => {
          if (!cancelled) setPenaltyOwed(balance.outstandingBalance);
        })
        .catch(() => {
          if (!cancelled) setPenaltyOwed(0);
        });
      return () => {
        cancelled = true;
      };
    }, [customer?.id, isGuest]),
  );

  const scrollRef = useRef<ScrollViewInstance>(null);
  useEffect(() => {
    return registerScrollTarget({
      scrollTo: (options) => scrollRef.current?.scrollTo(options),
    });
  }, []);

  async function safeOpen(fn: () => Promise<void>) {
    try {
      await fn();
    } catch {
      Alert.alert(t('settings_link_fail_title'), t('settings_link_fail_body'));
    }
  }

  function onSignOut() {
    if (signingOut) return;
    showCustomConfirm({
      title: t('settings_sign_out_confirm_title'),
      message: t('settings_sign_out_confirm_body'),
      confirmLabel: t('home_sign_out'),
      cancelLabel: t('alert_cancel'),
      destructive: true,
      onConfirm: async () => {
        await signOut();
      },
    });
  }

  const profileSubtitle = customer
    ? [customer.phone.replace('+20', '0'), customer.email].filter(Boolean).join(' · ')
    : '';

  return (
    <ScrollView ref={scrollRef} style={[styles.screen, { backgroundColor: theme.bg }]} contentContainerStyle={styles.content}>
      {customer && !isGuest ? (
        <CompactProfileCard
          name={customer.name}
          subtitle={profileSubtitle}
          editLabel={t('settings_edit_profile')}
          onEdit={() => setPrivacyVisible(true)}
          extra={
            <>
              {penaltyOwed > 0 ? (
                <Text style={[styles.penaltyOwed, { color: theme.danger }, isRTL && styles.textRtl]}>
                  {tp('settings_penalty_balance', { amount: formatEgp(penaltyOwed, locale) })}
                </Text>
              ) : null}
              <Pressable
                onPress={() => router.push('/points-marketplace' as Href)}
                style={({ pressed }) => [styles.loyaltyRow, isRTL && styles.rowRtl, { opacity: pressed ? 0.85 : 1 }]}>
                <FontAwesome name="star" size={11} color={theme.textDim} />
                <Text style={[styles.loyaltyLabel, { color: theme.textMuted }]}>{t('settings_profile_points_inline')}</Text>
                <Text style={[styles.loyaltyLink, { color: theme.accent }]}>{t('loyalty_marketplace_link')}</Text>
              </Pressable>
            </>
          }
        />
      ) : null}

      {!isGuest ? (
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.groupLabel, { color: theme.textMuted }, isRTL && styles.textRtl]}>
            {t('settings_account_section')}
          </Text>
          <SettingsRow
            icon="key"
            label={t('privacy_settings_title')}
            hint={t('privacy_settings_lead')}
            accent={theme.accent}
            onPress={() => setPrivacyVisible(true)}
          />
          {customer ? (
            <SettingsRow
              icon="car"
              label={t('settings_vehicle_management')}
              hint={t('settings_vehicles_manage_hint')}
              accent={theme.accent}
              onPress={() => router.push('/settings/vehicles' as Href)}
            />
          ) : null}
        </View>
      ) : null}

      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Text style={[styles.groupLabel, { color: theme.textMuted }, isRTL && styles.textRtl]}>
          {t('settings_preferences_section')}
        </Text>
        <SettingsRow
          icon="file-text-o"
          label={t('settings_terms')}
          accent={theme.accent}
          onPress={() => setTermsVisible(true)}
        />
        <SettingsToggleRow
          icon="language"
          label={t('lang_heading')}
          value={locale}
          accent={theme.accent}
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
          accent={theme.accent}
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
          {t('settings_support_section')}
        </Text>
        <SettingsRow
          icon="phone"
          label={t('settings_call_support')}
          hint={SUPPORT.phoneDisplay}
          accent={theme.accent}
          onPress={() => safeOpen(() => openSupportPhone())}
        />
        <SettingsRow
          icon="comment"
          label={t('settings_whatsapp_support')}
          hint={SUPPORT.phoneDisplay}
          accent={theme.accent}
          onPress={() => safeOpen(() => openSupportWhatsApp(t('settings_whatsapp_prefill')))}
        />
        <SettingsRow
          icon="envelope"
          label={t('settings_email_support')}
          hint={SUPPORT.email}
          onPress={() => safeOpen(() => openSupportEmail(t('settings_email_subject'), t('settings_email_body')))}
        />
      </View>

      {isGuest ? (
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <SettingsRow
            icon="sign-in"
            label={t('guest_gate_sign_in')}
            hint={t('guest_settings_sign_in_hint')}
            accent={theme.accent}
            onPress={() => router.replace({ pathname: '/welcome', params: { focus: 'login' } })}
          />
        </View>
      ) : (
        <Pressable
          onPress={onSignOut}
          disabled={signingOut}
          style={({ pressed }) => [styles.signOutBtn, { opacity: signingOut || pressed ? 0.7 : 1 }]}>
          <Text style={[styles.signOutText, { color: theme.textMuted }]}>{t('home_sign_out')}</Text>
        </Pressable>
      )}

      <Modal visible={termsVisible} transparent animationType="fade" onRequestClose={() => setTermsVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.modalTitle, { color: theme.text }]}>{t('settings_terms')}</Text>
            <ScrollView style={styles.termsScroll}>
              <Text style={[styles.termsBody, { color: theme.textMuted }]}>
                {locale === 'ar'
                  ? 'باستخدام PitStop EG، فإنك توافق على استخدام التطبيق لحجز الخدمات والتواصل مع المحلات. البيانات التجريبية محفوظة محلياً على جهازك. قد تتغير الشروط مع التحديثات المستقبلية.'
                  : 'By using PitStop EG, you agree to use the app for booking services and communicating with shops. Demo data is stored locally on your device. Terms may change with future updates.'}
              </Text>
            </ScrollView>
            <Pressable onPress={() => setTermsVisible(false)} style={[styles.modalCloseBtn, { borderColor: theme.border }]}>
              <Text style={[styles.modalCloseText, { color: theme.textMuted }]}>{t('welcome_ok')}</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <PrivacySettingsModal
        visible={privacyVisible}
        customer={customer}
        onClose={() => setPrivacyVisible(false)}
        verifyPassword={verifyPassword}
        updateProfile={updateProfile}
        deleteAccount={deleteAccount}
        resetPassword={resetPassword}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { width: '100%', maxWidth: 1024, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 12, paddingBottom: 32 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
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
    marginTop: 2,
  },
  penaltyOwed: { fontSize: 12, marginTop: 4, fontWeight: '700' },
  loyaltyRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  rowRtl: { flexDirection: 'row-reverse' },
  loyaltyLabel: { fontSize: 12, fontWeight: '600', flexShrink: 1 },
  loyaltyLink: { fontSize: 12, fontWeight: '800' },
  textRtl: { textAlign: 'right' },
  termsScroll: { maxHeight: 260, marginBottom: 8 },
  termsBody: { fontSize: 14, lineHeight: 22 },
  signOutBtn: { marginTop: 8, paddingVertical: 12, alignItems: 'center' },
  signOutText: { fontSize: 14, fontWeight: '700' },
  modalBackdrop: BOXED_OVERLAY.backdrop,
  modalCard: BOXED_OVERLAY.card,
  modalTitle: { fontSize: 20, fontWeight: '800', marginBottom: 6 },
  modalCloseBtn: {
    marginTop: 14,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  modalCloseText: { fontSize: 14, fontWeight: '700' },
});
