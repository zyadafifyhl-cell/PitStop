import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { HourTimePicker } from '@/components/owner/HourTimePicker';
import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';
import {
  applyHoursToOpenDays,
  isCloseAfterOpen,
  normalizeWeeklyHoursRows,
  shortDayLabel,
  WEEK_EDITOR_DAY_ORDER,
} from '@/lib/booking/halfHourTimes';
import { dayName } from '@/lib/booking/shopSchedule';
import type { ShopDayHours } from '@/lib/booking/types';

type Props = {
  hours: ShopDayHours[];
  onChange: (hours: ShopDayHours[]) => void;
  showBreaks?: boolean;
};

export function WeeklyHoursEditor({ hours, onChange, showBreaks = false }: Props) {
  const theme = useAppTheme();
  const { t, locale, isRTL } = useI18n();
  const rows = useMemo(() => normalizeWeeklyHoursRows(hours), [hours]);
  const [selectedDay, setSelectedDay] = useState<ShopDayHours['day']>(6);
  const row = rows.find((item) => item.day === selectedDay) ?? { day: selectedDay, closed: true };
  const open = !row.closed;
  const invalid = open && !!row.openTime && !!row.closeTime && !isCloseAfterOpen(row.openTime, row.closeTime);
  const lang = locale === 'ar' ? 'ar' : 'en';

  function patchDay(day: ShopDayHours['day'], patch: Partial<ShopDayHours>) {
    onChange(rows.map((item) => (item.day === day ? { ...item, ...patch } : item)));
  }

  function applySelectedDay() {
    if (!open) return;
    onChange(applyHoursToOpenDays(rows, selectedDay));
  }

  return (
    <View style={styles.wrap}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[styles.pillRow, isRTL && styles.rowRtl]}>
        {WEEK_EDITOR_DAY_ORDER.map((day) => {
          const dayRow = rows.find((item) => item.day === day);
          const selected = selectedDay === day;
          const closed = !!dayRow?.closed;
          return (
            <Pressable
              key={day}
              onPress={() => setSelectedDay(day)}
              style={[
                styles.dayPill,
                {
                  backgroundColor: selected ? theme.accent : theme.bgElevated,
                  borderColor: selected ? theme.accent : theme.border,
                },
              ]}>
              <Text style={[styles.dayPillText, { color: selected ? theme.onAccent : closed ? theme.textMuted : theme.text }]}>
                {shortDayLabel(day, lang)}
              </Text>
              {closed ? (
                <View
                  style={[
                    styles.closedDot,
                    { backgroundColor: selected ? theme.onAccent : theme.textDim },
                  ]}
                />
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={[styles.dayCard, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}>
        <View style={[styles.dayHeader, isRTL && styles.rowRtl]}>
          <Text style={[styles.dayName, { color: theme.text }]}>{dayName(selectedDay, lang)}</Text>
          <View style={[styles.toggleWrap, isRTL && styles.rowRtl]}>
            <Text style={[styles.toggleLabel, { color: open ? theme.accent : theme.textMuted }]}>
              {open ? t('wash_hours_open') : t('wash_hours_closed')}
            </Text>
            <Switch
              value={open}
              onValueChange={(nextOpen) =>
                patchDay(selectedDay, {
                  closed: !nextOpen,
                  openTime: row.openTime ?? '09:00',
                  closeTime: row.closeTime ?? '23:00',
                })
              }
              trackColor={{ false: theme.border, true: theme.accentSoft }}
              thumbColor={open ? theme.accent : theme.textDim}
            />
          </View>
        </View>

        {open ? (
          <>
            <View style={[styles.timeRow, isRTL && styles.rowRtl]}>
              <HourTimePicker
                label={t('wash_hours_from')}
                value={row.openTime ?? '09:00'}
                onChange={(openTime) => patchDay(selectedDay, { openTime })}
              />
              <HourTimePicker
                label={t('wash_hours_to')}
                value={row.closeTime ?? '23:00'}
                onChange={(closeTime) => patchDay(selectedDay, { closeTime })}
              />
            </View>
            {showBreaks ? (
              <View style={[styles.timeRow, isRTL && styles.rowRtl]}>
                <HourTimePicker
                  label={t('wash_hours_break_start')}
                  value={row.breakStartTime ?? '13:00'}
                  onChange={(breakStartTime) => patchDay(selectedDay, { breakStartTime })}
                />
                <HourTimePicker
                  label={t('wash_hours_break_end')}
                  value={row.breakEndTime ?? '14:00'}
                  onChange={(breakEndTime) => patchDay(selectedDay, { breakEndTime })}
                />
              </View>
            ) : null}
            {invalid ? (
              <Text style={[styles.warning, { color: theme.danger }, isRTL && styles.textRtl]}>
                {t('wash_hours_close_after_open')}
              </Text>
            ) : row.closeTime === '00:00' ? (
              <Text style={[styles.warning, { color: theme.textMuted }, isRTL && styles.textRtl]}>
                {t('wash_hours_midnight_hint')}
              </Text>
            ) : null}
          </>
        ) : (
          <Text style={[styles.closedHint, { color: theme.textMuted }, isRTL && styles.textRtl]}>
            {t('wash_hours_closed_day_hint')}
          </Text>
        )}

        <Pressable
          onPress={applySelectedDay}
          disabled={!open}
          style={[
            styles.applyBtn,
            {
              borderColor: theme.accent,
              backgroundColor: theme.accentSoft,
              opacity: open ? 1 : 0.5,
            },
          ]}>
          <Text style={[styles.applyBtnText, { color: theme.accent }]}>{t('wash_hours_apply_all')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  pillRow: { gap: 8, paddingBottom: 2 },
  dayPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minWidth: 52,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  dayPillText: { fontSize: 12, fontWeight: '800' },
  closedDot: { width: 5, height: 5, borderRadius: 999 },
  dayCard: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 10 },
  dayHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  dayName: { fontSize: 15, fontWeight: '800' },
  toggleWrap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  toggleLabel: { fontSize: 12, fontWeight: '800' },
  timeRow: { flexDirection: 'row', gap: 10 },
  warning: { fontSize: 12, fontWeight: '700', lineHeight: 18 },
  closedHint: { fontSize: 12, fontWeight: '600', lineHeight: 18 },
  applyBtn: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 9, alignItems: 'center' },
  applyBtnText: { fontSize: 12, fontWeight: '800' },
  rowRtl: { flexDirection: 'row-reverse' },
  textRtl: { textAlign: 'right' },
});
