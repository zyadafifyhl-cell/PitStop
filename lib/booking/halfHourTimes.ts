import { normalizeTimeHm } from '@/lib/booking/format';
import { defaultWeeklyHours } from '@/lib/booking/shopSchedule';
import type { ShopDayHours, ShopExtras } from '@/lib/booking/types';

export const WEEK_EDITOR_DAY_ORDER: ShopDayHours['day'][] = [6, 0, 1, 2, 3, 4, 5];

export const HOUR_TIMES: string[] = Array.from({ length: 24 }, (_, hours) => `${String(hours).padStart(2, '0')}:00`);

export const HALF_HOUR_TIMES = HOUR_TIMES;

export function hmToMinutes(hm: string): number | null {
  const normalized = normalizeTimeHm(hm);
  if (!normalized) return null;
  const [hours, minutes] = normalized.split(':').map(Number);
  return hours * 60 + minutes;
}

export function minutesToHm(total: number): string {
  const wrapped = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  const hours = Math.floor(wrapped / 60);
  const minutes = wrapped % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function snapToHour(raw: string | undefined, fallback: string): string {
  const minutes = hmToMinutes(raw ?? '');
  if (minutes == null) return fallback;
  const snapped = Math.round(minutes / 60) * 60;
  return minutesToHm(snapped === 24 * 60 ? 0 : snapped);
}

export function snapToHalfHour(raw: string | undefined, fallback: string): string {
  return snapToHour(raw, fallback);
}

export function formatHourLabel(hm: string, locale: 'en' | 'ar'): string {
  const minutes = hmToMinutes(hm);
  if (minutes == null) return hm;
  const hours24 = Math.floor(minutes / 60);
  const suffix = hours24 >= 12 ? (locale === 'ar' ? 'م' : 'PM') : locale === 'ar' ? 'ص' : 'AM';
  const hour12 = hours24 % 12 || 12;
  return `${hour12}:00 ${suffix}`;
}

export function formatHalfHourLabel(hm: string, locale: 'en' | 'ar'): string {
  return formatHourLabel(hm, locale);
}

/** Closing is after opening. `00:00` / 12:00 AM counts as end of day. */
export function isCloseAfterOpen(openTime: string, closeTime: string): boolean {
  const open = hmToMinutes(openTime);
  const close = hmToMinutes(closeTime);
  if (open == null || close == null) return false;
  const closeMinutes = close === 0 ? 24 * 60 : close;
  return closeMinutes > open;
}

export function normalizeWeeklyHoursRows(rows: ShopDayHours[] | undefined): ShopDayHours[] {
  const source = rows?.length ? rows : defaultWeeklyHours();
  return WEEK_EDITOR_DAY_ORDER.map((day) => {
    const existing = source.find((row) => row.day === day) ?? defaultWeeklyHours().find((row) => row.day === day);
    const fallback = defaultWeeklyHours().find((row) => row.day === day)!;
    return {
      day,
      closed: !!existing?.closed,
      openTime: snapToHour(existing?.openTime, fallback.openTime ?? '09:00'),
      closeTime: snapToHour(existing?.closeTime, fallback.closeTime ?? '23:00'),
      breakStartTime: existing?.breakStartTime ? snapToHour(existing.breakStartTime, existing.breakStartTime) : undefined,
      breakEndTime: existing?.breakEndTime ? snapToHour(existing.breakEndTime, existing.breakEndTime) : undefined,
    };
  }).sort((a, b) => a.day - b.day);
}

export function weeklyHoursFromExtras(extras: ShopExtras | null | undefined): ShopDayHours[] {
  if (extras?.weeklyHours?.length) return normalizeWeeklyHoursRows(extras.weeklyHours);
  const open = snapToHour(extras?.workOpenTime, '09:00');
  const close = snapToHour(extras?.workCloseTime, '23:00');
  if (extras?.workOpenTime && extras?.workCloseTime) {
    return defaultWeeklyHours().map((row) => ({
      ...row,
      openTime: open,
      closeTime: close,
    }));
  }
  return normalizeWeeklyHoursRows(defaultWeeklyHours());
}

export function firstOpenDayHours(rows: ShopDayHours[]): ShopDayHours | undefined {
  for (const day of WEEK_EDITOR_DAY_ORDER) {
    const row = rows.find((item) => item.day === day);
    if (row && !row.closed) return row;
  }
  return undefined;
}

export function representativeShopHours(rows: ShopDayHours[]): { openTime: string; closeTime: string } {
  const first = firstOpenDayHours(rows);
  return {
    openTime: first?.openTime ?? '09:00',
    closeTime: first?.closeTime ?? '23:00',
  };
}

export function applyHoursToOpenDays(rows: ShopDayHours[], sourceDay: ShopDayHours['day']): ShopDayHours[] {
  const source = rows.find((row) => row.day === sourceDay);
  if (!source || source.closed || !source.openTime || !source.closeTime) return rows;
  return rows.map((row) =>
    row.closed
      ? row
      : {
          ...row,
          openTime: source.openTime,
          closeTime: source.closeTime,
        },
  );
}

export function weeklyHoursAreValid(rows: ShopDayHours[]): boolean {
  const openDays = rows.filter((row) => !row.closed);
  if (!openDays.length) return false;
  return openDays.every((row) => !!row.openTime && !!row.closeTime && isCloseAfterOpen(row.openTime, row.closeTime));
}

export function shortDayLabel(day: ShopDayHours['day'], locale: 'en' | 'ar'): string {
  const en = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const ar = ['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
  return locale === 'ar' ? ar[day] : en[day];
}
