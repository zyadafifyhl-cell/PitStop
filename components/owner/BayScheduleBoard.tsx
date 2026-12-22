import FontAwesome from '@expo/vector-icons/FontAwesome';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { BookingLifecycleActions } from '@/components/owner/BookingLifecycleActions';
import { OwnerSectionCard } from '@/components/owner/OwnerSectionCard';
import { WalkInSlotModal, type WalkInSlotPayload } from '@/components/owner/WalkInSlotModal';
import { BookingDatePicker } from '@/components/ui/BookingDatePicker';
import { BOXED_OVERLAY } from '@/constants/Theme';
import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';
import { isSlotFullError } from '@/lib/booking/bayCapacity';
import {
  bookingStatusLabel,
  buildScheduledIso,
  formatBookingDateTime,
  resolveBookingServiceLabel,
  slotStartLocalMs,
  toDateYmd,
} from '@/lib/booking/format';
import {
  assignActiveBookingsToBays,
  buildLiveDayBayCells,
  buildLiveDayBayColumns,
  countOccupiedLiveBays,
  type LiveDayBayCell,
} from '@/lib/booking/liveDayBayGrid';
import { promptMerchantNoShowOverride } from '@/lib/booking/merchantBookingOverride';
import {
  findBaySlotLock,
  listSlotLocksForDay,
  lockBaySlot,
  lockedBayIndexesInBlock,
  lockedBaysInBlock,
  unlockBaySlot,
  type SlotLock,
} from '@/lib/booking/slotLocks';
import { buildSlotsForShopDate, type TimeSlotOption } from '@/lib/booking/shopSchedule';
import {
  completeBookingService,
  createWalkInBooking,
  markBookingNoShow,
  startBookingService,
  updateBookingStatus,
} from '@/lib/booking/storage';
import type { Booking, Shop, ShopExtras, ShopService } from '@/lib/booking/types';
import { useDataChanges } from '@/lib/data/dataChanges';
import { createWalkInPosOrder } from '@/lib/posRepository';
import { logAndGetSafeErrorMessage } from '@/lib/errors/userError';
import type { Locale } from '@/lib/i18n/strings';
import { openPhone } from '@/lib/linking/contact';
import { toTitleCaseLabel } from '@/lib/text/titleCaseLabel';
import { userAlert, userConfirm } from '@/lib/ui/userAlert';

const TIME_COL_WIDTH = 62;
const BAY_COL_WIDTH = 148;
const ROW_HEIGHT = 112;
const SLOT_GAP = 8;
const HEADER_HEIGHT = 48;
const SLOT_STRIDE = ROW_HEIGHT + SLOT_GAP;
const NAVY = '#001A45';
const ROYAL = '#00255C';

type Props = {
  shop: Shop;
  extras: ShopExtras | null | undefined;
  bookings: Booking[];
  services: ShopService[];
  branchId?: string;
  onCreated?: (booking: Booking) => void;
  onRescheduleBooking?: (booking: Booking) => void;
  onCancelBooking?: (booking: Booking) => void;
};

function carLabel(booking: Booking): string {
  return toTitleCaseLabel(booking.carType ?? '').trim() || '—';
}

function customerLabel(booking: Booking): string {
  const name = toTitleCaseLabel(booking.customerName ?? '').trim();
  return name || booking.customerPhone?.trim() || '—';
}

export function BayScheduleBoard({
  shop,
  extras,
  bookings,
  services,
  branchId,
  onCreated,
  onRescheduleBooking,
  onCancelBooking,
}: Props) {
  const theme = useAppTheme();
  const { t, tp, locale, isRTL } = useI18n();
  const [dateYmd, setDateYmd] = useState(toDateYmd(new Date()));
  const [walkInTime, setWalkInTime] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [locks, setLocks] = useState<SlotLock[]>([]);
  const [lockBusyKey, setLockBusyKey] = useState<string | null>(null);
  const [selectedBookingId, setSelectedBookingId] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const loadLocks = useCallback(async () => {
    setLocks(await listSlotLocksForDay(branchId, dateYmd));
  }, [branchId, dateYmd]);

  useEffect(() => {
    void loadLocks();
  }, [loadLocks]);

  useDataChanges(['bookings'], () => {
    void loadLocks();
  });

  const slots = useMemo(
    () =>
      buildSlotsForShopDate({
        extras,
        dateYmd,
        bookings,
        now: new Date(),
        branchId,
        includePast: true,
        locks,
        applyLocks: false,
      }),
    [extras, dateYmd, bookings, branchId, locks],
  );

  const totalBays = slots[0]?.totalBays ?? extras?.totalBays ?? 3;
  const assignment = useMemo(
    () => assignActiveBookingsToBays({ bookings, totalBays, branchId }),
    [bookings, totalBays, branchId],
  );

  const selectedBooking = selectedBookingId
    ? bookings.find((booking) => booking.id === selectedBookingId) ?? null
    : null;

  async function onToggleBayLock(slot: TimeSlotOption, bayIndex: number) {
    if (!branchId || lockBusyKey) return;
    const slotStartIso = buildScheduledIso(dateYmd, slot.time);
    const slotStartMs = slotStartLocalMs(dateYmd, slot.time);
    if (!slotStartIso || slotStartMs == null) return;
    const busyKey = `${slot.time}:${bayIndex}`;
    setLockBusyKey(busyKey);
    try {
      const locked = !!findBaySlotLock(locks, slotStartMs, bayIndex, slot.totalBays);
      if (locked) {
        await unlockBaySlot({
          shopId: shop.id,
          branchId,
          slotStartIso,
          slotStartMs,
          bayIndex,
          totalBays: slot.totalBays,
          locks,
        });
      } else {
        await lockBaySlot({ shopId: shop.id, branchId, slotStartIso, bayIndex });
      }
      await loadLocks();
    } catch (error) {
      userAlert(t('bay_lock_fail'), logAndGetSafeErrorMessage(error, t, 'bay.lock'));
    } finally {
      setLockBusyKey(null);
    }
  }

  async function onSubmitWalkIn(payload: WalkInSlotPayload) {
    if (!walkInTime || !branchId) return;
    const slotMs = slotStartLocalMs(dateYmd, walkInTime);
    if (slotMs == null) return;
    const scheduledAt = new Date(slotMs).toISOString();
    setBusy(true);
    try {
      const booking = await createWalkInBooking({
        shopId: shop.id,
        shopType: shop.type,
        branchId,
        carType: payload.carType,
        customerName: payload.customerName,
        serviceId: payload.serviceId,
        serviceName: payload.serviceName,
        serviceNameAr: payload.serviceNameAr,
        servicePriceEgp: payload.servicePriceEgp,
        serviceDurationMinutes: payload.serviceDurationMinutes,
        scheduledAt,
        initialStatus: 'confirmed',
        paymentMethod: payload.paymentMethod === 'online' ? 'instapay' : 'cash',
      });
      if (payload.serviceId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payload.serviceId)) {
        try {
          await createWalkInPosOrder({
            shopId: shop.id,
            serviceId: payload.serviceId,
            price: payload.servicePriceEgp,
            carType: payload.carType,
            fullName: payload.customerName,
            bookingId: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(booking.id)
              ? booking.id
              : undefined,
            paymentMethod: payload.paymentMethod === 'online' ? 'instapay' : 'cash',
          });
        } catch (posError) {
          console.warn('createWalkInPosOrder', posError);
        }
      }
      setWalkInTime(null);
      userAlert(t('bay_walk_in_ok'), '');
      onCreated?.(booking);
    } catch (error) {
      if (isSlotFullError(error)) {
        userAlert(t('bay_walk_in_full'), t('book_slot_full_error'));
        return;
      }
      userAlert(t('book_submit_fail_title'), logAndGetSafeErrorMessage(error, t, 'bay.walkIn'));
    } finally {
      setBusy(false);
    }
  }

  async function refreshAfterAction(booking?: Booking | null) {
    if (booking) onCreated?.(booking);
  }

  async function onStartSelected() {
    if (!selectedBooking) return;
    setActionBusy(true);
    try {
      const updated = await startBookingService(selectedBooking);
      await refreshAfterAction(updated);
    } catch (error) {
      userAlert(t('book_submit_fail_title'), logAndGetSafeErrorMessage(error, t, 'bay.start'));
    } finally {
      setActionBusy(false);
    }
  }

  async function onCompleteSelected() {
    if (!selectedBooking) return;
    setActionBusy(true);
    try {
      const updated = await completeBookingService(selectedBooking, 'manual');
      await refreshAfterAction(updated);
    } catch (error) {
      userAlert(t('book_submit_fail_title'), logAndGetSafeErrorMessage(error, t, 'bay.complete'));
    } finally {
      setActionBusy(false);
    }
  }

  function onNoShowSelected() {
    if (!selectedBooking) return;
    promptMerchantNoShowOverride({
      title: t('merchant_noshow_override_title'),
      message: t('merchant_noshow_override_body'),
      confirmLabel: t('owner_history_noshow_action'),
      cancelLabel: t('alert_cancel'),
      onConfirm: async () => {
        setActionBusy(true);
        try {
          const updated = await markBookingNoShow(selectedBooking.id, selectedBooking);
          await refreshAfterAction(updated);
        } catch (error) {
          userAlert(t('book_submit_fail_title'), logAndGetSafeErrorMessage(error, t, 'bay.noShow'));
        } finally {
          setActionBusy(false);
        }
      },
    });
  }

  function onCancelSelected() {
    if (!selectedBooking) return;
    if (onCancelBooking) {
      setSelectedBookingId(null);
      onCancelBooking(selectedBooking);
      return;
    }
    void userConfirm(t('owner_cancel_booking_title'), t('owner_cancel_booking_body'), {
      confirmLabel: t('owner_cancel_booking_confirm'),
      cancelLabel: t('owner_cancel_booking_keep'),
    }).then(async (ok) => {
      if (!ok || !selectedBooking) return;
      setActionBusy(true);
      try {
        const updated = await updateBookingStatus(selectedBooking.id, 'cancelled', selectedBooking);
        setSelectedBookingId(null);
        await refreshAfterAction(updated);
      } catch (error) {
        userAlert(t('book_submit_fail_title'), logAndGetSafeErrorMessage(error, t, 'bay.cancel'));
      } finally {
        setActionBusy(false);
      }
    });
  }

  function onRescheduleSelected() {
    if (!selectedBooking || !onRescheduleBooking) return;
    const booking = selectedBooking;
    setSelectedBookingId(null);
    onRescheduleBooking(booking);
  }

  async function onCallSelected() {
    if (!selectedBooking?.customerPhone) return;
    try {
      await openPhone(selectedBooking.customerPhone);
    } catch (error) {
      userAlert(t('book_submit_fail_title'), logAndGetSafeErrorMessage(error, t, 'bay.call'));
    }
  }

  const nowMs = Date.now();

  return (
    <OwnerSectionCard theme={theme} title={t('bay_schedule_title')} subtitle={t('bay_schedule_lead')} icon="calendar">
      <BookingDatePicker
        compact
        valueYmd={dateYmd}
        onChangeYmd={setDateYmd}
        locale={locale}
        label={t('book_date_label')}
        pickHint={t('book_date_pick_hint')}
        borderColor={theme.border}
        backgroundColor={theme.bgElevated}
        textColor={theme.text}
      />

      {slots.length === 0 ? (
        <Text style={[styles.empty, { color: theme.textMuted }]}>{t('bay_schedule_empty')}</Text>
      ) : (
        <ScrollView style={styles.boardScroll} nestedScrollEnabled showsVerticalScrollIndicator>
          <View style={[styles.boardRow, isRTL && styles.rowRtl]}>
            <View
              style={[
                styles.timeCol,
                { backgroundColor: theme.card, borderColor: theme.border },
                isRTL ? styles.timeColRtl : styles.timeColLtr,
              ]}>
              <View style={[styles.timeHeader, { height: HEADER_HEIGHT }]}>
                <Text style={[styles.timeHeaderText, { color: theme.textMuted }]}>{t('bay_time_header')}</Text>
              </View>
              <View style={styles.slotStack}>
              {slots.map((slot) => {
                const slotMs = slotStartLocalMs(dateYmd, slot.time) ?? 0;
                const lockedIndexes = lockedBayIndexesInBlock(locks, slotMs, slot.totalBays);
                const cells = buildLiveDayBayCells({
                  bookings,
                  dateYmd,
                  timeHm: slot.time,
                  totalBays: slot.totalBays,
                  lockedBays: lockedIndexes.size,
                  lockedBayIndexes: lockedIndexes,
                  branchId,
                  assignment,
                });
                const occupied = countOccupiedLiveBays(cells) + cells.filter((cell) => cell.kind === 'locked').length;
                const isCurrent = nowMs >= slotMs && nowMs < slotMs + 30 * 60_000;
                return (
                  <View key={slot.time} style={[styles.timeCell, { height: ROW_HEIGHT }]}>
                    <Text
                      style={[
                        styles.timeText,
                        { color: isCurrent ? ROYAL : slot.isPast ? theme.textDim : theme.text },
                      ]}>
                      {slot.time}
                    </Text>
                    <Text style={[styles.timeCount, { color: theme.textMuted }]}>
                      {occupied}/{slot.totalBays}
                    </Text>
                  </View>
                );
              })}
              </View>
            </View>

            <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false} style={styles.bayScroll}>
              <View>
                <View style={[styles.bayHeaderRow, isRTL && styles.rowRtl, { height: HEADER_HEIGHT }]}>
                  {Array.from({ length: totalBays }, (_, index) => {
                    const occupiedSlots = slots.reduce((count, slot) => {
                      const slotMs = slotStartLocalMs(dateYmd, slot.time) ?? 0;
                      const cells = buildLiveDayBayCells({
                        bookings,
                        dateYmd,
                        timeHm: slot.time,
                        totalBays: slot.totalBays,
                        lockedBays: lockedBaysInBlock(locks, slotMs, slot.totalBays),
                        lockedBayIndexes: lockedBayIndexesInBlock(locks, slotMs, slot.totalBays),
                        branchId,
                        assignment,
                      });
                      const cell = cells[index];
                      return count + (cell?.kind === 'booking' && cell.booking.status !== 'done' ? 1 : 0);
                    }, 0);
                    return (
                      <View key={`bay-h-${index}`} style={[styles.bayHeader, { width: BAY_COL_WIDTH }]}>
                        <Text style={[styles.bayHeaderTitle, { color: theme.text }]}>
                          {tp('bay_column', { n: String(index + 1) })}
                        </Text>
                        <Text style={[styles.bayHeaderCount, { color: theme.textMuted }]}>
                          {occupiedSlots}/{slots.length}
                        </Text>
                      </View>
                    );
                  })}
                </View>

                <View style={[styles.bayColumns, isRTL && styles.rowRtl]}>
                  {buildLiveDayBayColumns({
                    bookings,
                    slots,
                    dateYmd,
                    totalBays,
                    branchId,
                    assignment,
                    lockedBaysAt: (slotIndex) => {
                      const slot = slots[slotIndex];
                      const slotMs = slotStartLocalMs(dateYmd, slot.time) ?? 0;
                      return lockedBaysInBlock(locks, slotMs, slot.totalBays);
                    },
                    lockedBayIndexesAt: (slotIndex) => {
                      const slot = slots[slotIndex];
                      const slotMs = slotStartLocalMs(dateYmd, slot.time) ?? 0;
                      return lockedBayIndexesInBlock(locks, slotMs, slot.totalBays);
                    },
                  }).map((placements, bayIndex) => (
                    <View
                      key={`bay-col-${bayIndex}`}
                      style={[
                        styles.bayColumn,
                        {
                          width: BAY_COL_WIDTH,
                          height: slots.length * ROW_HEIGHT + Math.max(0, slots.length - 1) * SLOT_GAP,
                        },
                      ]}
                      accessibilityLabel={t('bay_slot_cars')}>
                      {placements.map((placement) => {
                        if (placement.kind === 'booking') {
                          return (
                            <View
                              key={placement.booking.id}
                              style={[
                                styles.spanWrap,
                                {
                                  top: placement.startIndex * SLOT_STRIDE,
                                  height:
                                    placement.span * ROW_HEIGHT + Math.max(0, placement.span - 1) * SLOT_GAP,
                                },
                              ]}>
                              <BayCell
                                cell={{ kind: 'booking', booking: placement.booking }}
                                isRTL={isRTL}
                                canWalkIn={false}
                                locale={locale}
                                walkInLabel={t('booking_source_walk_in')}
                                appLabel={t('booking_source_app')}
                                emptyLabel={t('bay_empty_slot')}
                                lockedLabel={t('bay_locked_slot')}
                                muted={theme.textMuted}
                                dim={theme.textDim}
                                text={theme.text}
                                card={theme.card}
                                bg={theme.bg}
                                hover={theme.cardHover}
                                fill
                                onPressBooking={(booking) => setSelectedBookingId(booking.id)}
                                onPressEmpty={() => undefined}
                              />
                            </View>
                          );
                        }
                        const slot = slots[placement.slotIndex];
                        const slotMs = slotStartLocalMs(dateYmd, slot.time) ?? 0;
                        const cells = buildLiveDayBayCells({
                          bookings,
                          dateYmd,
                          timeHm: slot.time,
                          totalBays: slot.totalBays,
                          lockedBays: lockedBaysInBlock(locks, slotMs, slot.totalBays),
                          lockedBayIndexes: lockedBayIndexesInBlock(locks, slotMs, slot.totalBays),
                          branchId,
                          assignment,
                        });
                        const remaining =
                          slot.totalBays -
                          countOccupiedLiveBays(cells) -
                          cells.filter((cell) => cell.kind === 'locked').length;
                        const canWalkIn = !slot.isPast && remaining > 0 && !!branchId;
                        const bayLocked = placement.kind === 'locked';
                        const canToggleLock = !!branchId && (!slot.isPast || bayLocked);
                        const lockBusy = lockBusyKey === `${slot.time}:${bayIndex}`;
                        return (
                          <View
                            key={`${placement.kind}-${placement.slotIndex}`}
                            style={[styles.spanWrap, { top: placement.slotIndex * SLOT_STRIDE, height: ROW_HEIGHT }]}>
                            <BayCell
                              cell={placement.kind === 'locked' ? { kind: 'locked' } : { kind: 'empty' }}
                              isRTL={isRTL}
                              canWalkIn={canWalkIn}
                              canToggleLock={canToggleLock}
                              lockBusy={lockBusy}
                              lockLabel={bayLocked ? t('bay_unlock') : t('bay_lock')}
                              locale={locale}
                              walkInLabel={t('booking_source_walk_in')}
                              appLabel={t('booking_source_app')}
                              emptyLabel={t('bay_empty_slot')}
                              lockedLabel={t('bay_locked_slot')}
                              muted={theme.textMuted}
                              dim={theme.textDim}
                              text={theme.text}
                              card={theme.card}
                              bg={theme.bg}
                              hover={theme.cardHover}
                              fill
                              onPressBooking={(booking) => setSelectedBookingId(booking.id)}
                              onPressEmpty={() => {
                                if (canWalkIn) setWalkInTime(slot.time);
                              }}
                              onToggleLock={() => {
                                void onToggleBayLock(slot, bayIndex);
                              }}
                            />
                          </View>
                        );
                      })}
                    </View>
                  ))}
                </View>
              </View>
            </ScrollView>
          </View>
        </ScrollView>
      )}

      <WalkInSlotModal
        visible={!!walkInTime}
        slotTime={walkInTime ?? ''}
        dateYmd={dateYmd}
        services={services}
        busy={busy}
        onClose={() => setWalkInTime(null)}
        onSubmit={onSubmitWalkIn}
      />

      <Modal
        visible={!!selectedBooking}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedBookingId(null)}>
        <View style={BOXED_OVERLAY.backdrop}>
          <View style={[BOXED_OVERLAY.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
            {selectedBooking ? (
              <>
                <Text style={[styles.modalTitle, { color: theme.text }]}>{t('bay_booking_details')}</Text>
                <Text style={[styles.modalCar, { color: theme.text }]}>{carLabel(selectedBooking)}</Text>
                <Text style={[styles.modalMeta, { color: theme.text }]}>{customerLabel(selectedBooking)}</Text>
                <Text style={[styles.modalMeta, { color: theme.textMuted }]}>
                  {resolveBookingServiceLabel(selectedBooking, locale)}
                </Text>
                <Text style={[styles.modalMeta, { color: theme.textMuted }]}>
                  {formatBookingDateTime(selectedBooking.scheduledAt, locale)}
                </Text>
                <Text style={[styles.modalMeta, { color: theme.textMuted }]}>
                  {selectedBooking.bookingType === 'walk_in' ? t('booking_source_walk_in') : t('booking_source_app')}
                  {' · '}
                  {bookingStatusLabel(selectedBooking.status, locale)}
                </Text>
                {selectedBooking.customerPhone ? (
                  <Text style={[styles.modalMeta, { color: theme.textMuted }]}>
                    {t('book_phone_label')}: {selectedBooking.customerPhone}
                  </Text>
                ) : null}

                <BookingLifecycleActions
                  booking={selectedBooking}
                  showActions
                  busy={actionBusy}
                  onMarkArrived={() => void onStartSelected()}
                  onComplete={() => void onCompleteSelected()}
                  onNoShow={onNoShowSelected}
                />

                <View style={[styles.modalActions, isRTL && styles.rowRtl]}>
                  {selectedBooking.customerPhone ? (
                    <Pressable
                      onPress={() => void onCallSelected()}
                      style={[styles.modalBtn, { borderColor: ROYAL, backgroundColor: theme.card }]}>
                      <Text style={[styles.modalBtnText, { color: ROYAL }]}>{t('owner_action_call')}</Text>
                    </Pressable>
                  ) : null}
                  {onRescheduleBooking &&
                  (selectedBooking.status === 'confirmed' ||
                    selectedBooking.status === 'pending' ||
                    selectedBooking.status === 'in_progress') ? (
                    <Pressable
                      onPress={onRescheduleSelected}
                      style={[styles.modalBtn, { borderColor: ROYAL, backgroundColor: theme.card }]}>
                      <Text style={[styles.modalBtnText, { color: ROYAL }]}>{t('owner_action_reschedule')}</Text>
                    </Pressable>
                  ) : null}
                  {selectedBooking.status === 'confirmed' ||
                  selectedBooking.status === 'pending' ||
                  selectedBooking.status === 'in_progress' ? (
                    <Pressable
                      onPress={onCancelSelected}
                      style={[styles.modalBtn, { borderColor: theme.danger, backgroundColor: theme.card }]}>
                      <Text style={[styles.modalBtnText, { color: theme.danger }]}>{t('owner_action_cancel_booking')}</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={() => setSelectedBookingId(null)}
                    style={[styles.modalBtn, { backgroundColor: ROYAL, borderColor: ROYAL }]}>
                    <Text style={[styles.modalBtnText, { color: theme.onAccent }]}>{t('bay_booking_close')}</Text>
                  </Pressable>
                </View>
              </>
            ) : null}
          </View>
        </View>
      </Modal>
    </OwnerSectionCard>
  );
}

function BayLockButton({
  locked,
  isRTL,
  busy,
  label,
  onPress,
}: {
  locked: boolean;
  isRTL: boolean;
  busy?: boolean;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={[
        styles.bayLockBtn,
        isRTL ? styles.bayLockBtnRtl : styles.bayLockBtnLtr,
        busy && { opacity: 0.45 },
      ]}>
      <FontAwesome name="lock" size={10} color={locked ? ROYAL : 'rgba(0, 37, 92, 0.45)'} />
    </Pressable>
  );
}

function BayCell({
  cell,
  isRTL,
  canWalkIn,
  canToggleLock,
  lockBusy,
  lockLabel,
  locale,
  walkInLabel,
  appLabel,
  emptyLabel,
  lockedLabel,
  muted,
  dim,
  text,
  card,
  bg,
  hover,
  fill,
  onPressBooking,
  onPressEmpty,
  onToggleLock,
}: {
  cell: LiveDayBayCell;
  isRTL: boolean;
  canWalkIn: boolean;
  canToggleLock?: boolean;
  lockBusy?: boolean;
  lockLabel?: string;
  locale: Locale;
  walkInLabel: string;
  appLabel: string;
  emptyLabel: string;
  lockedLabel: string;
  muted: string;
  dim: string;
  text: string;
  card: string;
  bg: string;
  hover: string;
  fill?: boolean;
  onPressBooking: (booking: Booking) => void;
  onPressEmpty: () => void;
  onToggleLock?: () => void;
}) {
  const sizeStyle = fill ? styles.bayCellFill : { width: BAY_COL_WIDTH };
  if (cell.kind === 'booking') {
    const booking = cell.booking;
    const inProgress = booking.status === 'in_progress';
    const done = booking.status === 'done';
    const walkIn = booking.bookingType === 'walk_in';
    const titleColor = inProgress ? '#FFFFFF' : done ? muted : text;
    const subColor = inProgress ? 'rgba(255,255,255,0.78)' : done ? dim : muted;
    return (
      <Pressable
        onPress={() => onPressBooking(booking)}
        accessibilityRole="button"
        style={[
          styles.bayCell,
          sizeStyle,
          inProgress
            ? { backgroundColor: NAVY }
            : done
              ? { backgroundColor: hover, opacity: 0.72 }
              : {
                  backgroundColor: card,
                  borderColor: ROYAL,
                  borderWidth: 1,
                  ...(isRTL ? { borderRightWidth: 3 } : { borderLeftWidth: 3 }),
                },
        ]}>
        <View style={[styles.cardTitleRow, isRTL && styles.rowRtl]}>
          {!inProgress && !done ? <View style={styles.statusDot} /> : null}
          <Text style={[styles.cardTitle, { color: titleColor }]} numberOfLines={1}>
            {carLabel(booking)}
          </Text>
        </View>
        <Text style={[styles.cardCustomer, { color: subColor }]} numberOfLines={1}>
          {customerLabel(booking)}
        </Text>
        <Text style={[styles.cardService, { color: subColor }]} numberOfLines={1}>
          {resolveBookingServiceLabel(booking, locale)}
        </Text>
        <View
          style={[
            styles.sourcePill,
            inProgress
              ? { backgroundColor: 'rgba(255,255,255,0.14)' }
              : { backgroundColor: done ? 'transparent' : 'rgba(0, 37, 92, 0.08)' },
          ]}>
          <Text style={[styles.sourcePillText, { color: inProgress ? '#FFFFFF' : done ? dim : ROYAL }]}>
            {walkIn ? walkInLabel : appLabel}
          </Text>
        </View>
      </Pressable>
    );
  }

  if (cell.kind === 'locked') {
    return (
      <View style={[styles.bayCell, styles.lockedCell, sizeStyle, { backgroundColor: hover }]}>
        {canToggleLock && onToggleLock ? (
          <BayLockButton
            locked
            isRTL={isRTL}
            busy={lockBusy}
            label={lockLabel ?? lockedLabel}
            onPress={onToggleLock}
          />
        ) : null}
        <FontAwesome name="lock" size={12} color={ROYAL} />
        <Text style={[styles.lockedText, { color: muted }]}>{lockedLabel}</Text>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.bayCell,
        styles.emptyCell,
        sizeStyle,
        { backgroundColor: bg, opacity: canWalkIn ? 1 : 0.55 },
      ]}>
      <Pressable
        onPress={onPressEmpty}
        disabled={!canWalkIn}
        accessibilityRole="button"
        accessibilityLabel={emptyLabel}
        style={styles.emptyHit}>
        <Text style={[styles.plusIcon, { color: dim }]}>+</Text>
      </Pressable>
      {canToggleLock && onToggleLock ? (
        <BayLockButton
          locked={false}
          isRTL={isRTL}
          busy={lockBusy}
          label={lockLabel ?? emptyLabel}
          onPress={onToggleLock}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { marginTop: 8, fontSize: 13, fontWeight: '600' },
  boardScroll: { maxHeight: 520, marginTop: 12 },
  boardRow: { flexDirection: 'row', alignItems: 'flex-start' },
  rowRtl: { flexDirection: 'row-reverse' },
  timeCol: {
    width: TIME_COL_WIDTH,
    zIndex: 2,
  },
  timeColLtr: { borderRightWidth: 1, paddingRight: 6, marginRight: 8 },
  timeColRtl: { borderLeftWidth: 1, paddingLeft: 6, marginLeft: 8 },
  slotStack: { gap: SLOT_GAP },
  timeHeader: { justifyContent: 'center', paddingHorizontal: 4 },
  timeHeaderText: { fontSize: 11, fontWeight: '700' },
  timeCell: {
    justifyContent: 'center',
    paddingHorizontal: 4,
    gap: 2,
  },
  timeText: { fontSize: 13, fontWeight: '800' },
  timeCount: { fontSize: 10, fontWeight: '700' },
  bayLockBtn: {
    position: 'absolute',
    top: 6,
    zIndex: 2,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.92)',
    borderWidth: 1,
    borderColor: 'rgba(0, 37, 92, 0.16)',
  },
  bayLockBtnLtr: { right: 6 },
  bayLockBtnRtl: { left: 6 },
  bayScroll: { flex: 1 },
  bayHeaderRow: { flexDirection: 'row', alignItems: 'flex-end', paddingBottom: 8, gap: 8 },
  bayHeader: { paddingHorizontal: 4 },
  bayHeaderTitle: { fontSize: 13, fontWeight: '800' },
  bayHeaderCount: { fontSize: 11, fontWeight: '700', marginTop: 2 },
  bayRow: { flexDirection: 'row', alignItems: 'stretch', gap: 8 },
  bayColumns: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  bayColumn: { position: 'relative' },
  spanWrap: { position: 'absolute', left: 0, right: 0 },
  bayCellFill: { width: '100%', height: '100%' },
  bayCell: {
    height: ROW_HEIGHT,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 8,
    justifyContent: 'center',
    gap: 3,
    position: 'relative',
  },
  emptyCell: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(0, 37, 92, 0.18)',
    alignItems: 'center',
  },
  emptyHit: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plusIcon: { fontSize: 22, fontWeight: '400', lineHeight: 24 },
  lockedCell: {
    borderWidth: 1,
    borderColor: 'rgba(0, 37, 92, 0.16)',
    alignItems: 'center',
    gap: 4,
    opacity: 0.88,
  },
  lockedText: { fontSize: 10, fontWeight: '700' },
  cardTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: ROYAL },
  cardTitle: { flex: 1, fontSize: 15, fontWeight: '800' },
  cardCustomer: { fontSize: 12, fontWeight: '700' },
  cardService: { fontSize: 11, fontWeight: '600' },
  sourcePill: {
    alignSelf: 'flex-start',
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  sourcePillText: { fontSize: 10, fontWeight: '800' },
  modalTitle: { fontSize: 16, fontWeight: '800', marginBottom: 8 },
  modalCar: { fontSize: 18, fontWeight: '800' },
  modalMeta: { fontSize: 13, fontWeight: '600', marginTop: 4 },
  modalActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 16 },
  modalBtn: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  modalBtnText: { fontSize: 13, fontWeight: '800' },
});
