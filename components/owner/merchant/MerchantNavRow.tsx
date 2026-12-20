import FontAwesome from '@expo/vector-icons/FontAwesome';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { AppThemeTokens } from '@/constants/Theme';
import { useI18n } from '@/context/I18nContext';

type Props = {
  theme: AppThemeTokens;
  label: string;
  subtitle?: string;
  onPress: () => void;
  showDivider?: boolean;
  destructive?: boolean;
  icon?: React.ComponentProps<typeof FontAwesome>['name'];
};

export function MerchantNavRow({
  theme,
  label,
  subtitle,
  onPress,
  showDivider = true,
  destructive = false,
  icon,
}: Props) {
  const { isRTL } = useI18n();
  const chevron = isRTL ? 'chevron-left' : 'chevron-right';
  const labelColor = destructive ? theme.danger : theme.text;
  const subtitleColor = destructive ? theme.danger : theme.textMuted;

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        isRTL && styles.rowRtl,
        showDivider ? { borderBottomColor: theme.border, borderBottomWidth: StyleSheet.hairlineWidth } : null,
        pressed ? styles.pressed : null,
      ]}>
      {icon ? (
        <View style={[styles.iconWrap, { backgroundColor: destructive ? theme.dangerSoft : theme.accentSoft }]}>
          <FontAwesome name={icon} size={13} color={destructive ? theme.danger : theme.accent} />
        </View>
      ) : null}
      <View style={styles.textWrap}>
        <Text style={[styles.label, { color: labelColor }, isRTL && styles.textRtl]}>{label}</Text>
        {subtitle ? (
          <Text style={[styles.subtitle, { color: subtitleColor }, isRTL && styles.textRtl]}>{subtitle}</Text>
        ) : null}
      </View>
      <FontAwesome name={chevron} size={12} color={destructive ? theme.danger : theme.textDim} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 46,
    paddingVertical: 8,
    gap: 10,
  },
  rowRtl: { flexDirection: 'row-reverse' },
  pressed: { opacity: 0.88 },
  iconWrap: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textWrap: { flex: 1 },
  textRtl: { textAlign: 'right' },
  label: { fontSize: 14, fontWeight: '700' },
  subtitle: { fontSize: 12, lineHeight: 16, marginTop: 1 },
});
