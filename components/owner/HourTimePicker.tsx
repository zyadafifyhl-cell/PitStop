import React, { useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { BOXED_OVERLAY } from '@/constants/Theme';
import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';
import { formatHourLabel, HOUR_TIMES, snapToHour } from '@/lib/booking/halfHourTimes';

type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
};

const AM_HOURS = HOUR_TIMES.slice(0, 12);
const PM_HOURS = HOUR_TIMES.slice(12);

export function HourTimePicker({ label, value, onChange }: Props) {
  const theme = useAppTheme();
  const { locale, isRTL, t } = useI18n();
  const [open, setOpen] = useState(false);
  const selected = snapToHour(value, '09:00');
  const display = formatHourLabel(selected, locale === 'ar' ? 'ar' : 'en');
  const groups = useMemo(
    () => [
      { key: 'am', title: t('wash_hours_am'), times: AM_HOURS },
      { key: 'pm', title: t('wash_hours_pm'), times: PM_HOURS },
    ],
    [t],
  );

  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, { color: theme.textMuted }, isRTL && styles.textRtl]}>{label}</Text>
      <Pressable
        onPress={() => setOpen(true)}
        style={[styles.trigger, { borderColor: theme.border, backgroundColor: theme.card }, isRTL && styles.rowRtl]}>
        <Text style={[styles.triggerText, { color: theme.text }]}>{display}</Text>
        <Text style={{ color: theme.accent, fontWeight: '800' }}>▾</Text>
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={BOXED_OVERLAY.backdrop} onPress={() => setOpen(false)}>
          <Pressable
            style={[BOXED_OVERLAY.card, styles.sheet, { backgroundColor: theme.card, borderColor: theme.border }]}
            onPress={() => undefined}>
            <Text style={[styles.sheetTitle, { color: theme.text }, isRTL && styles.textRtl]}>{label}</Text>
            {groups.map((group) => (
              <View key={group.key} style={styles.group}>
                <Text style={[styles.groupTitle, { color: theme.textMuted }, isRTL && styles.textRtl]}>{group.title}</Text>
                <View style={[styles.grid, isRTL && styles.rowRtl]}>
                  {group.times.map((time) => {
                    const active = time === selected;
                    return (
                      <Pressable
                        key={time}
                        onPress={() => {
                          onChange(time);
                          setOpen(false);
                        }}
                        style={[
                          styles.pill,
                          {
                            backgroundColor: active ? theme.accent : theme.bgElevated,
                            borderColor: active ? theme.accent : theme.border,
                          },
                        ]}>
                        <Text style={[styles.pillText, { color: active ? theme.onAccent : theme.text }]}>
                          {formatHourLabel(time, locale === 'ar' ? 'ar' : 'en')}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ))}
            <Pressable onPress={() => setOpen(false)} style={[styles.closeBtn, { borderColor: theme.border }]}>
              <Text style={{ color: theme.accent, fontWeight: '800' }}>{t('bay_booking_close')}</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, minWidth: 120 },
  label: { fontSize: 12, fontWeight: '800', marginBottom: 6 },
  trigger: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  triggerText: { fontSize: 15, fontWeight: '800' },
  sheet: { padding: 16 },
  sheetTitle: { fontSize: 16, fontWeight: '800', marginBottom: 12 },
  group: { marginBottom: 12 },
  groupTitle: { fontSize: 12, fontWeight: '800', marginBottom: 8, letterSpacing: 0.4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: {
    width: '23%',
    minWidth: 72,
    flexGrow: 1,
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 9,
    alignItems: 'center',
  },
  pillText: { fontSize: 12, fontWeight: '800' },
  closeBtn: { borderWidth: 1, borderRadius: 12, paddingVertical: 11, alignItems: 'center', marginTop: 4 },
  rowRtl: { flexDirection: 'row-reverse' },
  textRtl: { textAlign: 'right' },
});
