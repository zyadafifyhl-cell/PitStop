import { router, useFocusEffect, type Href } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { OrderListCard } from '@/components/customer/OrderListCard';
import { AutomotiveBackground } from '@/components/ui/AutomotiveBackground';
import { useCustomerAuth } from '@/context/CustomerAuthContext';
import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';
import { addShopReview, getCustomerShopReview } from '@/lib/booking/reviewsStorage';
import { useDataChanges } from '@/lib/data/dataChanges';
import { orderHistoryReviewBody } from '@/lib/booking/reviewConstants';
import { clearCustomerInvoices } from '@/lib/booking/commerceEvents';
import {
  autoCompleteDueBookings,
  clearCustomerBookingHistory,
  listBookingsForPhone,
  sortBookingsByScheduledAtDesc,
} from '@/lib/booking/storage';
import type { Booking } from '@/lib/booking/types';
import { showCustomConfirm } from '@/lib/ui/CustomConfirmProvider';

const ERASE_SUCCESS_MS = 2800;

function formatDisplayPhone(phone: string): string {
  return phone.startsWith('+20') ? `0${phone.slice(3)}` : phone;
}

export default function MyBookingsScreen() {
  const { t, locale, isRTL } = useI18n();
  const theme = useAppTheme();
  const { customer, ready: authReady } = useCustomerAuth();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [ratedShopIds, setRatedShopIds] = useState<Set<string>>(new Set());
  const [shopRatings, setShopRatings] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(true);
  const [ratingShopId, setRatingShopId] = useState<string | null>(null);
  const [erasing, setErasing] = useState(false);
  const [eraseSuccessVisible, setEraseSuccessVisible] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const eraseSuccessTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const eraseSuccessDelay = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    return () => {
      if (eraseSuccessTimer.current) clearTimeout(eraseSuccessTimer.current);
      if (eraseSuccessDelay.current) clearTimeout(eraseSuccessDelay.current);
    };
  }, []);

  function dismissEraseSuccess() {
    if (eraseSuccessDelay.current) {
      clearTimeout(eraseSuccessDelay.current);
      eraseSuccessDelay.current = null;
    }
    if (eraseSuccessTimer.current) {
      clearTimeout(eraseSuccessTimer.current);
      eraseSuccessTimer.current = null;
    }
    setEraseSuccessVisible(false);
  }

  function showEraseSuccess() {
    if (eraseSuccessTimer.current) clearTimeout(eraseSuccessTimer.current);
    setEraseSuccessVisible(true);
    eraseSuccessTimer.current = setTimeout(() => {
      eraseSuccessTimer.current = null;
      setEraseSuccessVisible(false);
    }, ERASE_SUCCESS_MS);
  }

  const refreshBookings = useCallback(async () => {
    if (!customer?.phone) {
      setBookings([]);
      setRatedShopIds(new Set());
      setShopRatings({});
      setBusy(false);
      return;
    }
    await autoCompleteDueBookings();
    const rows = sortBookingsByScheduledAtDesc(await listBookingsForPhone(customer.phone, customer.id));
    setBookings(rows);
    if (customer.id) {
      const shopIds = [...new Set(rows.map((row) => row.shopId))];
      const rated = new Set<string>();
      const ratings: Record<string, number> = {};
      await Promise.all(
        shopIds.map(async (shopId) => {
          const review = await getCustomerShopReview(shopId, customer.id!);
          if (review) {
            rated.add(shopId);
            ratings[shopId] = review.rating;
          }
        }),
      );
      setRatedShopIds(rated);
      setShopRatings(ratings);
    } else {
      setRatedShopIds(new Set());
      setShopRatings({});
    }
    setBusy(false);
  }, [customer?.id, customer?.phone]);

  useDataChanges(['bookings'], () => {
    void refreshBookings();
  });

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        if (!authReady) {
          setBusy(true);
          return;
        }
        setBusy(true);
        try {
          await refreshBookings();
        } catch {
          if (!cancelled) setBookings([]);
        } finally {
          if (!cancelled) setBusy(false);
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [authReady, refreshBookings]),
  );

  function onViewDetails(booking: Booking) {
    router.push(`/booking/${booking.id}` as Href);
  }

  function onBookAgain(booking: Booking) {
    router.push(`/book/${booking.shopId}`);
  }

  async function onRate(booking: Booking, rating: number) {
    if (!customer?.id || rating < 1) return;
    setRatingShopId(booking.shopId);
    try {
      await addShopReview({
        shopId: booking.shopId,
        customerId: customer.id,
        customerName: customer.name?.trim() || t('shop_review_anonymous'),
        rating,
        body: orderHistoryReviewBody(locale),
        branchId: booking.branchId,
      });
      setRatedShopIds((prev) => new Set(prev).add(booking.shopId));
      setShopRatings((prev) => ({ ...prev, [booking.shopId]: rating }));
      Alert.alert(t('shop_review_success_title'), t('order_rating_saved'));
    } catch (error) {
      if (error instanceof Error && error.message === 'shop_review_already_exists') {
        const existing = await getCustomerShopReview(booking.shopId, customer.id);
        if (existing) {
          setRatedShopIds((prev) => new Set(prev).add(booking.shopId));
          setShopRatings((prev) => ({ ...prev, [booking.shopId]: existing.rating }));
        }
        Alert.alert(t('shop_review_success_title'), t('shop_review_already_rated'));
      } else {
        Alert.alert(t('shop_review_submit_fail_title'), t('shop_review_submit_fail_body'));
      }
    } finally {
      setRatingShopId(null);
    }
  }

  function onEraseHistoryPress() {
    if (!customer?.phone || erasing) return;
    showCustomConfirm({
      title: t('bookings_erase_history_title'),
      message: t('bookings_erase_history_body'),
      confirmLabel: t('bookings_erase_history_confirm'),
      cancelLabel: t('alert_cancel'),
      destructive: true,
      onConfirm: confirmEraseHistory,
    });
  }

  async function confirmEraseHistory() {
    if (!customer?.phone) return;
    setErasing(true);
    try {
      await clearCustomerBookingHistory({ phone: customer.phone, customerId: customer.id });
      await clearCustomerInvoices({ customerId: customer.id, customerPhone: customer.phone });
      setBookings([]);
      await refreshBookings();
      // Show the toast only after the confirm overlay has closed, so the
      // confirm tap cannot fall through and dismiss it immediately.
      if (eraseSuccessDelay.current) clearTimeout(eraseSuccessDelay.current);
      eraseSuccessDelay.current = setTimeout(() => {
        eraseSuccessDelay.current = null;
        showEraseSuccess();
      }, 280);
    } catch {
      throw new Error(t('bookings_erase_history_fail'));
    } finally {
      setErasing(false);
    }
  }

  return (
    <View style={[styles.screen, { backgroundColor: theme.bg }]}>
      <AutomotiveBackground theme={theme} />
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        {customer ? (
          <View style={[styles.pageHeader, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.profileName, { color: theme.text }]}>{customer.name}</Text>
            {customer.phone ? (
              <Text style={[styles.profilePhone, { color: theme.textMuted }]}>
                {formatDisplayPhone(customer.phone)}
              </Text>
            ) : null}
            <Text style={[styles.pageLead, { color: theme.textMuted }]}>{t('bookings_lead_customer')}</Text>
          </View>
        ) : null}

        {busy ? (
          <ActivityIndicator style={{ marginTop: 24 }} color={theme.accent} />
        ) : bookings.length === 0 ? (
          <Text style={[styles.empty, { color: theme.textMuted }]}>{t('bookings_empty')}</Text>
        ) : (
          bookings.map((item) => (
            <OrderListCard
              key={item.id}
              booking={item}
              locale={locale}
              theme={theme}
              t={t}
              alreadyRated={ratedShopIds.has(item.shopId)}
              savedRating={shopRatings[item.shopId]}
              ratingBusy={ratingShopId === item.shopId}
              nowMs={nowMs}
              onViewDetails={() => onViewDetails(item)}
              onBookAgain={() => onBookAgain(item)}
              onRate={(rating) => onRate(item, rating)}
            />
          ))
        )}

        {customer?.phone && bookings.length > 0 && !busy ? (
          <Pressable
            onPress={onEraseHistoryPress}
            style={[styles.eraseBtn, { borderColor: theme.danger, opacity: erasing ? 0.6 : 1 }]}>
            <Text style={[styles.eraseBtnText, { color: theme.danger }]}>
              {erasing ? t('book_saving') : t('bookings_erase_history')}
            </Text>
          </Pressable>
        ) : null}
      </ScrollView>

      {eraseSuccessVisible ? (
        <View pointerEvents="box-none" style={styles.toastWrap}>
          <Pressable
            onPress={dismissEraseSuccess}
            accessibilityRole="button"
            accessibilityLabel={t('booking_progress_done')}
            style={[styles.toast, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.toastText, { color: theme.text }, isRTL && styles.textRtl]}>
              {t('bookings_erase_history_success')}
            </Text>
            <Text style={[styles.toastDone, { color: theme.accent }]}>{t('booking_progress_done')}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  scroll: { flex: 1 },
  content: { width: '100%', maxWidth: 1024, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 48 },
  pageHeader: {
    borderWidth: 1,
    borderRadius: 24,
    padding: 16,
    marginBottom: 14,
    gap: 4,
  },
  profileName: { fontSize: 20, fontWeight: '700' },
  profilePhone: { fontSize: 16, fontWeight: '700' },
  pageLead: { fontSize: 15, lineHeight: 22, fontWeight: '600', marginTop: 4 },
  empty: { textAlign: 'center', marginTop: 24, fontSize: 16, fontWeight: '700' },
  eraseBtn: {
    marginTop: 24,
    alignSelf: 'center',
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  eraseBtnText: { fontSize: 15, fontWeight: '600', letterSpacing: 0.5 },
  toastWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 88,
    zIndex: 20,
    elevation: 20,
    alignItems: 'center',
  },
  toast: {
    width: '100%',
    maxWidth: 440,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  toastText: { flex: 1, fontSize: 14, fontWeight: '700', lineHeight: 20 },
  toastDone: { fontSize: 14, fontWeight: '800' },
  textRtl: { textAlign: 'right' },
});
