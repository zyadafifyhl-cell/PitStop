import FontAwesome from '@expo/vector-icons/FontAwesome';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';
import { toTitleCaseLabelTrimmed } from '@/lib/text/titleCaseLabel';

type Props = {
  name: string;
  subtitle?: string;
  extra?: React.ReactNode;
  onEdit?: () => void;
  editLabel?: string;
};

function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0]?.[0] ?? '';
  const second = parts.length > 1 ? parts[1]?.[0] ?? '' : parts[0]?.[1] ?? '';
  return `${first}${second}`.toUpperCase();
}

export function CompactProfileCard({ name, subtitle, extra, onEdit, editLabel }: Props) {
  const theme = useAppTheme();
  const { isRTL } = useI18n();
  const displayName = toTitleCaseLabelTrimmed(name) || name;

  return (
    <View
      style={[
        styles.card,
        isRTL && styles.cardRtl,
        { backgroundColor: theme.card, borderColor: theme.border },
      ]}>
      <View style={[styles.avatar, { backgroundColor: theme.accent }]}>
        <Text style={[styles.avatarText, { color: theme.onAccent }]}>{initialsFromName(displayName)}</Text>
      </View>
      <View style={styles.meta}>
        <Text style={[styles.name, { color: theme.text }, isRTL && styles.textRtl]} numberOfLines={1}>
          {displayName}
        </Text>
        {subtitle ? (
          <Text style={[styles.subtitle, { color: theme.textMuted }, isRTL && styles.textRtl]} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
        {extra}
      </View>
      {onEdit ? (
        <Pressable
          onPress={onEdit}
          accessibilityRole="button"
          accessibilityLabel={editLabel}
          style={({ pressed, hovered }) => [
            styles.editBtn,
            {
              backgroundColor: pressed || hovered ? theme.accentSoft : theme.bgElevated,
              borderColor: theme.border,
            },
          ]}>
          <FontAwesome name="pencil" size={13} color={theme.accent} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  cardRtl: { flexDirection: 'row-reverse' },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 15, fontWeight: '800' },
  meta: { flex: 1, minWidth: 0, gap: 2 },
  name: { fontSize: 16, fontWeight: '800' },
  subtitle: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  textRtl: { textAlign: 'right' },
  editBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
