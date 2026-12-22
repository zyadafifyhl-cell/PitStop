import FontAwesome from '@expo/vector-icons/FontAwesome';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';

export type SettingsToggleOption<T extends string> = {
  id: T;
  label: string;
  icon?: React.ComponentProps<typeof FontAwesome>['name'];
};

type Props<T extends string> = {
  icon: React.ComponentProps<typeof FontAwesome>['name'];
  label: string;
  value: T;
  options: SettingsToggleOption<T>[];
  onChange: (value: T) => void;
  accent?: string;
};

const ACTIVE_NAVY = '#0d2040';

export function SettingsToggleRow<T extends string>({
  icon,
  label,
  value,
  options,
  onChange,
  accent,
}: Props<T>) {
  const theme = useAppTheme();
  const { isRTL } = useI18n();
  const resolvedAccent = accent ?? theme.accent;

  return (
    <View style={[styles.row, { borderBottomColor: theme.border }]}>
      <View style={styles.sideSlot}>
        <View
          style={[
            styles.iconWrap,
            { backgroundColor: resolvedAccent === theme.accent ? theme.accentSoft : `${resolvedAccent}18` },
          ]}>
          <FontAwesome name={icon} size={14} color={resolvedAccent} />
        </View>
      </View>
      <Text style={[styles.label, { color: theme.text }, isRTL && styles.textRtl]}>{label}</Text>
      <View style={[styles.segment, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}>
        {options.map((option) => {
          const active = option.id === value;
          return (
            <Pressable
              key={option.id}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={option.label}
              onPress={() => {
                if (!active) onChange(option.id);
              }}
              style={[
                styles.option,
                active
                  ? { backgroundColor: ACTIVE_NAVY }
                  : { backgroundColor: 'transparent' },
              ]}>
              {option.icon ? (
                <FontAwesome name={option.icon} size={11} color={active ? '#FFFFFF' : theme.textMuted} />
              ) : null}
              <Text style={[styles.optionText, { color: active ? '#FFFFFF' : theme.textMuted }]}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 52,
    paddingVertical: 8,
    paddingHorizontal: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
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
  label: { flex: 1, fontSize: 14, fontWeight: '700' },
  textRtl: { textAlign: 'right' },
  segment: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 999,
    padding: 2,
    gap: 2,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minHeight: 30,
  },
  optionText: { fontSize: 12, fontWeight: '800' },
});
