import React from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { BOXED_OVERLAY } from '@/constants/Theme';
import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';

export type ShopProfileField = {
  key: string;
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  keyboardType?: 'default' | 'email-address' | 'phone-pad';
  autoCapitalize?: 'none' | 'sentences' | 'words';
  multiline?: boolean;
};

type Props = {
  visible: boolean;
  title: string;
  fields: ShopProfileField[];
  extra?: React.ReactNode;
  saveLabel: string;
  onSave: () => void;
  onClose: () => void;
};

export function ShopProfileEditModal({
  visible,
  title,
  fields,
  extra,
  saveLabel,
  onSave,
  onClose,
}: Props) {
  const theme = useAppTheme();
  const { t, isRTL } = useI18n();

  const fieldStyle = [
    styles.input,
    {
      color: theme.text,
      borderColor: theme.border,
      backgroundColor: theme.bgElevated,
      textAlign: (isRTL ? 'right' : 'left') as 'right' | 'left',
      writingDirection: (isRTL ? 'rtl' : 'ltr') as 'rtl' | 'ltr',
    },
  ];

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.title, { color: theme.text }, isRTL && styles.textRtl]}>{title}</Text>
          <ScrollView contentContainerStyle={styles.formScroll} keyboardShouldPersistTaps="handled">
            {fields.map((field) => (
              <View key={field.key} style={styles.field}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }, isRTL && styles.textRtl]}>
                  {field.label}
                </Text>
                <TextInput
                  value={field.value}
                  onChangeText={field.onChangeText}
                  placeholder={field.placeholder ?? field.label}
                  placeholderTextColor={theme.textDim}
                  keyboardType={field.keyboardType}
                  autoCapitalize={field.autoCapitalize ?? 'sentences'}
                  autoComplete="off"
                  importantForAutofill="no"
                  multiline={field.multiline}
                  style={[fieldStyle, field.multiline ? styles.noteInput : null]}
                />
              </View>
            ))}
            {extra}
          </ScrollView>
          <Pressable
            onPress={onSave}
            style={({ pressed, hovered }) => [
              styles.primaryBtn,
              { backgroundColor: pressed || hovered ? theme.accentHover : theme.accent },
            ]}>
            <Text style={[styles.primaryBtnText, { color: theme.onAccent }]}>{saveLabel}</Text>
          </Pressable>
          <Pressable onPress={onClose} style={[styles.secondaryBtn, { borderColor: theme.border }]}>
            <Text style={[styles.secondaryBtnText, { color: theme.text }]}>{t('alert_cancel')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: BOXED_OVERLAY.backdrop,
  card: {
    ...BOXED_OVERLAY.card,
    maxWidth: 480,
    maxHeight: '88%',
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 16,
  },
  title: { fontSize: 18, fontWeight: '900', marginBottom: 12 },
  formScroll: { gap: 10, paddingBottom: 8 },
  field: { gap: 4 },
  fieldLabel: { fontSize: 12, fontWeight: '800' },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 14,
  },
  noteInput: { minHeight: 72, textAlignVertical: 'top' },
  textRtl: { textAlign: 'right' },
  primaryBtn: {
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 8,
  },
  primaryBtnText: { fontSize: 14, fontWeight: '800' },
  secondaryBtn: {
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  secondaryBtnText: { fontSize: 13, fontWeight: '700' },
});
