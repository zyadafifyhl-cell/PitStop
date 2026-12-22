import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { BOXED_OVERLAY } from '@/constants/Theme';
import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';
import { logAndGetSafeErrorMessage } from '@/lib/errors/userError';
import { startPosShift } from '@/lib/posRepository';
import type { PosShift } from '@/lib/posTypes';

type Props = {
  visible: boolean;
  shopId: string;
  onClose: () => void;
  onStarted?: (shift: PosShift) => void;
};

export function StartShiftModal({ visible, shopId, onClose, onStarted }: Props) {
  const theme = useAppTheme();
  const { t, isRTL } = useI18n();
  const [openingFloat, setOpeningFloat] = useState('0');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!visible) return;
    setOpeningFloat('0');
    setError('');
  }, [visible]);

  async function onSubmit() {
    const amount = Number(openingFloat);
    if (!Number.isFinite(amount) || amount < 0) {
      setError(t('pos_shift_float_invalid'));
      return;
    }
    setBusy(true);
    try {
      const shift = await startPosShift(shopId, amount);
      onStarted?.(shift);
      onClose();
    } catch (err) {
      setError(logAndGetSafeErrorMessage(err, t, 'pos.startShift'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.title, { color: theme.text }, isRTL && styles.rtl]}>{t('pos_shift_start_title')}</Text>
          <Text style={[styles.meta, { color: theme.textMuted }, isRTL && styles.rtl]}>{t('pos_shift_opening_float')}</Text>
          <TextInput
            value={openingFloat}
            onChangeText={setOpeningFloat}
            keyboardType="decimal-pad"
            placeholder="0"
            placeholderTextColor={theme.textDim}
            style={[
              styles.input,
              { color: theme.text, borderColor: theme.border, backgroundColor: theme.bgElevated },
              isRTL && styles.rtl,
            ]}
          />
          {error ? <Text style={{ color: theme.danger, marginTop: 8 }}>{error}</Text> : null}
          <Pressable
            onPress={() => {
              void onSubmit();
            }}
            disabled={busy}
            style={[styles.primary, { backgroundColor: theme.accent, opacity: busy ? 0.65 : 1 }]}>
            {busy ? (
              <ActivityIndicator color={theme.onAccent} />
            ) : (
              <Text style={[styles.primaryText, { color: theme.onAccent }]}>{t('pos_shift_start_confirm')}</Text>
            )}
          </Pressable>
          <Pressable onPress={onClose} style={[styles.secondary, { borderColor: theme.border }]}>
            <Text style={[styles.secondaryText, { color: theme.text }]}>{t('alert_cancel')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: BOXED_OVERLAY.backdrop,
  card: { ...BOXED_OVERLAY.card, maxWidth: 440 },
  title: { fontSize: 20, fontWeight: '800', marginBottom: 12 },
  rtl: { textAlign: 'right' },
  meta: { fontSize: 13, fontWeight: '600' },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginTop: 6 },
  primary: { marginTop: 16, borderRadius: 12, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontSize: 15, fontWeight: '800' },
  secondary: { marginTop: 8, borderWidth: 1, borderRadius: 12, minHeight: 42, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { fontSize: 14, fontWeight: '700' },
});
