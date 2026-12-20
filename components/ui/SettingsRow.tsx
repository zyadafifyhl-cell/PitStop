import FontAwesome from '@expo/vector-icons/FontAwesome';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';

type Props = {
  icon: React.ComponentProps<typeof FontAwesome>['name'];
  label: string;
  hint?: string;
  onPress: () => void;
  accent?: string;
};

export function SettingsRow({ icon, label, hint, onPress, accent }: Props) {
  const theme = useAppTheme();
  const { isRTL } = useI18n();
  const resolvedAccent = accent ?? theme.accent;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, { borderBottomColor: theme.border }, pressed && styles.pressed]}>
      <View style={styles.sideSlot}>
        <View style={[styles.iconWrap, { backgroundColor: resolvedAccent === theme.accent ? theme.accentSoft : `${resolvedAccent}18` }]}>
          <FontAwesome name={icon} size={14} color={resolvedAccent} />
        </View>
      </View>
      <View style={styles.textWrap}>
        <Text style={[styles.label, { color: theme.text }, isRTL && styles.textRtl]}>{label}</Text>
        {hint ? <Text style={[styles.hint, { color: theme.textMuted }, isRTL && styles.textRtl]}>{hint}</Text> : null}
      </View>
      <View style={styles.sideSlot}>
        <FontAwesome name={isRTL ? 'chevron-left' : 'chevron-right'} size={12} color={theme.textDim} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingVertical: 8,
    paddingHorizontal: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pressed: { opacity: 0.85 },
  sideSlot: {
    width: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconWrap: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textWrap: { flex: 1 },
  textRtl: { textAlign: 'right' },
  label: { fontSize: 14, fontWeight: '700' },
  hint: { fontSize: 12, marginTop: 1 },
});
