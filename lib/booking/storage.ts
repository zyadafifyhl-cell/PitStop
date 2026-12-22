import AsyncStorage from '@react-native-async-storage/async-storage';

import { registerCouponUsageRemote } from '@/lib/booking/couponRepository';
import { formatBookingDateTime } from '@/lib/booking/format';
import { deductMerchantLoyaltyPointsRemote } from '@/lib/booking/merchantLoyaltyRepository';
import { cancelBookingReminders, scheduleBookingReminders } from '@/lib/booking/bookingReminders';
import {
  handleBookingCompleted,
  handleBookingConfirmed,
  notifyCustomerCarReady,
} from '@/lib/booking/bookingLifecycle';
import {
  AUTO_COMPLETE_BUFFER_MINUTES,
  computeExpectedCompletionAt,
  resolveBookingDurationMinutes,
} from '@/lib/booking/bookingServiceLifecycle';
import {
  applyCampaignPrice,
  computePlatformFee,
  type CartLineItem,
  computeBogoCartPrice,
  resolveOfferType,
  PLATFORM_FEE_RATE,
} from '@/lib/booking/offerPricing';
import {
  OfferValidationError,
  countDoneBookingsForCustomerAtShop,
  validateOfferForBooking,
} from '@/lib/booking/offerRepository';
import { checkSlotAvailability, isSlotFullError, SlotFullError } from '@/lib/booking/bayCapacity';
import { SLOT_GRID_MINUTES, snapLocalToSlotGridMs } from '@/lib/booking/bayCapacityConfig';
import {
  normalizeBookingPaymentMethod,
  type BookingPaymentMethod,
} from '@/lib/booking/paymentMethod';
import type { Booking, BookingCompletionType, BookingStatus, BookingType } from '@/lib/booking/types';
import {
  resolveDefaultBranchIdForShop,
  resolveRemoteBranchId,
} from '@/lib/booking/wash/branchRepository';
import {
  notifyMerchantBookingCancelled,
  notifyMerchantBookingCreated,
} from '@/lib/booking/wash/merchantNotifications';
import { emitDataChange } from '@/lib/data/dataChanges';
import { normalizePhoneE164, phoneLookupVariants } from '@/lib/phone';
import { getSupabase } from '@/lib/supabase/client';
import { toTitleCaseLabel, toTitleCaseLabelTrimmed } from '@/lib/text/titleCaseLabel';

const REMOTE_QUERY_TIMEOUT_MS = 6000;

async function withRemoteTimeout<T>(promise: PromiseLike<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), REMOTE_QUERY_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchBookingsForPhoneRemote(phone: string, customerId?: string): Promise<Booking[] | null> {
  const supabase = getSupabase();
  if (!supabase) return null;

  const phoneVariants = phoneLookupVariants(phone);
  let query = supabase.from('bookings').select('*').order('scheduled_at', { ascending: false });
  if (customerId && isUuid(customerId)) {
    query = query.eq('customer_id', customerId);
  } else {
    query = query.in('customer_phone', phoneVariants.length ? phoneVariants : [phone]);
  }
  const response = await withRemoteTimeout(query, null);
  if (!response || response.error || !response.data) return null;
  return (response.data as BookingRow[]).map(mapBookingRow);
}

const CUSTOMER_PHONE_KEY = '@pitstop/bookings/customer-phone';
const CUSTOMER_HIDDEN_HISTORY_PREFIX = '@pitstop/customer-hidden-bookings/';

function customerHiddenHistoryKeys(phone: string, customerId?: string): string[] {
  const keys = phoneLookupVariants(phone).map((value) => `${CUSTOMER_HIDDEN_HISTORY_PREFIX}${value}`);
  if (customerId?.trim()) keys.push(`${CUSTOMER_HIDDEN_HISTORY_PREFIX}${customerId.trim()}`);
  return [...new Set(keys)];
}

async function loadHiddenCustomerBookingIds(phone: string, customerId?: string): Promise<Set<string>> {
  const ids = new Set<string>();
  await Promise.all(
    customerHiddenHistoryKeys(phone, customerId).map(async (key) => {
      try {
        const raw = await AsyncStorage.getItem(key);
        if (!raw) return;
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          for (const id of parsed) {
            if (typeof id === 'string' && id) ids.add(id);
          }
        }
      } catch {
        /* ignore */
      }
    }),
  );
  return ids;
}

async function persistHiddenCustomerBookingIds(
  phone: string,
  customerId: string | undefined,
  ids: string[],
): Promise<void> {
  if (ids.length === 0) return;
  const existing = await loadHiddenCustomerBookingIds(phone, customerId);
  for (const id of ids) existing.add(id);
  const payload = JSON.stringify([...existing]);
  await Promise.all(
    customerHiddenHistoryKeys(phone, customerId).map((key) => AsyncStorage.setItem(key, payload)),
  );
}

/** Grace period after scheduled_at before a confirmed booking is treated as done. */
export const AUTO_DONE_AFTER_MS = 60 * 60 * 1000;

export function isConfirmedPastAutoDoneWindow(scheduledAt: string, now = Date.now()): boolean {
  const scheduledMs = new Date(scheduledAt).getTime();
  if (Number.isNaN(scheduledMs)) return false;
  return now - scheduledMs > AUTO_DONE_AFTER_MS;
}

/** Bookings are completed only by the shop, so the stored status is the effective status. */
export function resolveEffectiveBookingStatus(booking: Booking, _now = Date.now()): BookingStatus {
  return booking.status;
}

export function applyVirtualBookingLifecycle(booking: Booking, now = Date.now()): Booking {
  const effectiveStatus = resolveEffectiveBookingStatus(booking, now);
  if (effectiveStatus === booking.status) {
    return booking.lifecycleAutoCompleted ? { ...booking, lifecycleAutoCompleted: undefined } : booking;
  }
  return {
    ...booking,
    status: effectiveStatus,
    lifecycleAutoCompleted: true,
  };
}

export function applyVirtualBookingLifecycleBatch(bookings: Booking[], now = Date.now()): Booking[] {
  return bookings.map((row) => applyVirtualBookingLifecycle(row, now));
}

export function isAutoCompletedBooking(booking: Booking): boolean {
  return !!booking.lifecycleAutoCompleted;
}

/** Revenue reports count only persisted completed washes — never cancelled/no-show or auto-completed placeholders. */
export function countsAsRevenueBooking(booking: Booking): boolean {
  return booking.status === 'done' && !booking.lifecycleAutoCompleted;
}

export function isFinalizedHistoryBooking(booking: Booking): boolean {
  return (
    booking.status === 'done' ||
    booking.status === 'cancelled' ||
    booking.status === 'no_show' ||
    isAutoCompletedBooking(booking)
  );
}

/** Active bookings surface first; finalized history sinks below. */
function bookingDisplayTier(status: BookingStatus): 0 | 1 {
  if (status === 'pending' || status === 'confirmed' || status === 'in_progress') return 0;
  return 1;
}

/**
 * Two-tier display sort:
 * 1) Active (pending/confirmed) above finalized (done/cancelled/no_show)
 * 2) Newest scheduled_at first within each tier
 */
export function sortBookingsByScheduledAtDesc(bookings: Booking[]): Booking[] {
  return [...bookings].sort((a, b) => {
    const tierDiff = bookingDisplayTier(a.status) - bookingDisplayTier(b.status);
    if (tierDiff !== 0) return tierDiff;
    return new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime();
  });
}

async function notifyWashOwnerBooking(
  booking: Booking,
  kind: 'new_booking' | 'cancelled_booking',
  options?: { skipOwnerPush?: boolean },
): Promise<void> {
  if (kind === 'new_booking') {
    await notifyMerchantBookingCreated(booking, options);
    return;
  }
  await notifyMerchantBookingCancelled(booking);
}

function defaultServicePriceEgp(shopType: Booking['shopType']): number {
  if (shopType === 'maintenance') return 650;
  if (shopType === 'wash') return 220;
  if (shopType === 'detailing_studio') return 2500;
  if (shopType === 'winch') return 500;
  return 420;
}

function isUuid(value: string | undefined): value is string {
  return !!value && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

type BookingRow = {
  id: string;
  shop_id: string;
  branch_id?: string | null;
  shop_type: Booking['shopType'];
  customer_id?: string | null;
  customer_phone?: string | null;
  customer_name?: string | null;
  car_type: string;
  car_color: string | null;
  car_plate?: string | null;
  service_id?: string | null;
  service_name?: string | null;
  service_name_ar?: string | null;
  service_price_egp: number | string | null;
  platform_fee_egp: number | string | null;
  original_price_egp?: number | string | null;
  points_redeemed?: number | null;
  discount_applied_egp?: number | string | null;
  final_amount_paid_egp?: number | string | null;
  penalty_fee?: number | string | null;
  penalty_paid?: boolean | null;
  collected_penalty_egp?: number | string | null;
  dispute_status?: Booking['disputeStatus'] | null;
  dispute_reason?: string | null;
  dispute_resolved_at?: string | null;
  dispute_resolved_by?: string | null;
  no_show_marked_at?: string | null;
  offer_id?: string | null;
  customer_notes?: string | null;
  owner_rejection_note?: string | null;
  booking_type?: BookingType | null;
  scheduled_at: string;
  started_at?: string | null;
  expected_completion_at?: string | null;
  completed_at?: string | null;
  completion_type?: BookingCompletionType | null;
  service_duration_minutes?: number | null;
  delay_minutes?: number | null;
  delay_reason?: string | null;
  delayed_at?: string | null;
  car_dropped_off?: boolean | null;
  status: BookingStatus;
  created_at: string;
  is_hidden_by_merchant?: boolean | null;
  is_hidden_by_customer?: boolean | null;
  payment_method?: string | null;
};

export type CreateBookingOptions = {
  bookingType?: BookingType;
  initialStatus?: BookingStatus;
  /** Skip owner push notification (walk-in POS). */
  skipOwnerPush?: boolean;
  /** Applied coupon id to lock usage after booking creation. */
  appliedCouponId?: string;
  /** Auth user id for coupon usage logging. */
  couponUsageUserId?: string;
  /** Per-merchant loyalty redemption at checkout. */
  loyaltyCheckout?: {
    originalPriceEgp: number;
    pointsRedeemed: number;
    discountAppliedEgp: number;
    finalAmountPaidEgp: number;
  };
  /** Cart lines for same-cart BOGO re-validation on submit. */
  cartLineItems?: CartLineItem[];
  /** Pre-loyalty services subtotal before campaign discount. */
  rawServicesTotalEgp?: number;
};

export type WalkInBookingInput = {
  shopId: string;
  shopType?: Booking['shopType'];
  branchId: string;
  carType: string;
  customerPhone?: string;
  customerName?: string;
  customerId?: string;
  skipPhoneLookup?: boolean;
  serviceId?: string;
  serviceName: string;
  serviceNameAr?: string;
  servicePriceEgp: number;
  serviceDurationMinutes?: number;
  customerNotes?: string;
  initialStatus?: BookingStatus;
  scheduledAt?: string;
  carPlate?: string;
  paymentMethod?: BookingPaymentMethod;
};

function mapBookingRow(row: BookingRow): Booking {
  return {
    id: row.id,
    shopId: row.shop_id,
    branchId: row.branch_id ?? undefined,
    shopType: row.shop_type,
    customerId: row.customer_id ?? undefined,
    customerPhone: row.customer_phone ?? '',
    customerName: row.customer_name ? toTitleCaseLabel(row.customer_name) : undefined,
    carType: toTitleCaseLabel(row.car_type),
    carColor: row.car_color ?? '',
    carPlate: row.car_plate ?? undefined,
    serviceId: row.service_id ?? undefined,
    serviceName: row.service_name ?? undefined,
    serviceNameAr: row.service_name_ar ?? undefined,
    servicePriceEgp: Number(row.service_price_egp ?? 0),
    platformFeeEgp: Number(row.platform_fee_egp ?? 0),
    originalPriceEgp: row.original_price_egp != null ? Number(row.original_price_egp) : undefined,
    pointsRedeemed: row.points_redeemed ?? undefined,
    discountAppliedEgp:
      row.discount_applied_egp != null ? Number(row.discount_applied_egp) : undefined,
    finalAmountPaidEgp:
      row.final_amount_paid_egp != null ? Number(row.final_amount_paid_egp) : undefined,
    penaltyFee: Number(row.penalty_fee ?? 0),
    penaltyPaid: Boolean(row.penalty_paid),
    collectedPenaltyEgp: Number(row.collected_penalty_egp ?? 0),
    disputeStatus: row.dispute_status ?? 'none',
    disputeReason: row.dispute_reason ?? undefined,
    disputeResolvedAt: row.dispute_resolved_at ?? undefined,
    disputeResolvedBy: row.dispute_resolved_by ?? undefined,
    noShowMarkedAt: row.no_show_marked_at ?? undefined,
    offerId: row.offer_id ?? undefined,
    customerNotes: row.customer_notes ?? undefined,
    ownerRejectionNote: row.owner_rejection_note ?? undefined,
    bookingType: row.booking_type ?? 'app',
    scheduledAt: row.scheduled_at,
    startedAt: row.started_at ?? undefined,
    expectedCompletionAt: row.expected_completion_at ?? undefined,
    completedAt: row.completed_at ?? undefined,
    completionType: row.completion_type ?? undefined,
    serviceDurationMinutes: row.service_duration_minutes ?? undefined,
    delayMinutes: row.delay_minutes ?? undefined,
    delayReason: row.delay_reason ?? undefined,
    delayedAt: row.delayed_at ?? undefined,
    carDroppedOff: Boolean(row.car_dropped_off),
    status: row.status,
    createdAt: row.created_at,
    isHiddenByMerchant: Boolean(row.is_hidden_by_merchant),
    isHiddenByCustomer: Boolean(row.is_hidden_by_customer),
    paymentMethod: normalizeBookingPaymentMethod(row.payment_method),
  };
}

async function resolveBranchIdForRemote(shopId: string, branchId: string): Promise<string | undefined> {
  if (isUuid(branchId)) return branchId;
  const resolved = await resolveRemoteBranchId(shopId, branchId);
  return resolved ?? undefined;
}

export async function resolveCustomerIdByPhoneRemote(phone?: string): Promise<string | undefined> {
  const trimmed = phone?.trim();
  if (!trimmed) return undefined;

  const supabase = getSupabase();
  if (!supabase) return undefined;

  const normalized = normalizePhoneE164(trimmed) ?? trimmed;
  const { data, error } = await supabase.rpc('resolve_customer_id_by_phone', { p_phone: normalized });
  if (error || !data) return undefined;
  return isUuid(String(data)) ? String(data) : undefined;
}

function isMissingPaymentMethodColumn(error: { message?: string; code?: string } | null): boolean {
  const message = String(error?.message ?? '').toLowerCase();
  return (
    error?.code === '42703' ||
    error?.code === 'PGRST204' ||
    (message.includes('payment_method') && (message.includes('does not exist') || message.includes('schema cache')))
  );
}

function buildBookingInsertRow(
  input: Omit<Booking, 'id' | 'status' | 'createdAt'>,
  params: {
    servicePriceEgp: number;
    platformFeeEgp: number;
    status: BookingStatus;
    bookingType: BookingType;
    branchId?: string;
    loyaltyCheckout?: CreateBookingOptions['loyaltyCheckout'];
  },
): Record<string, unknown> {
  const row: Record<string, unknown> = {
    shop_id: input.shopId,
    branch_id: params.branchId ?? null,
    shop_type: input.shopType,
    customer_id: isUuid(input.customerId) ? input.customerId : null,
    customer_phone: input.customerPhone?.trim() || null,
    customer_name: input.customerName ? toTitleCaseLabelTrimmed(input.customerName) || null : null,
    car_type: toTitleCaseLabelTrimmed(input.carType) || input.carType,
    car_color: input.carColor || '',
    car_plate: input.carPlate?.trim() || null,
    service_id: isUuid(input.serviceId) ? input.serviceId : null,
    service_name: input.serviceName ?? null,
    service_name_ar: input.serviceNameAr ?? null,
    service_price_egp: params.servicePriceEgp,
    platform_fee_egp: params.platformFeeEgp,
    customer_notes: input.customerNotes ?? null,
    booking_type: params.bookingType,
    scheduled_at: input.scheduledAt,
    status: params.status,
    payment_method: normalizeBookingPaymentMethod(input.paymentMethod),
  };
  row.service_duration_minutes = Math.max(
    5,
    Math.round(
      input.serviceDurationMinutes && input.serviceDurationMinutes > 0
        ? input.serviceDurationMinutes
        : SLOT_GRID_MINUTES,
    ),
  );
  if (params.status === 'in_progress') {
    const startedAt = new Date().toISOString();
    const duration = resolveBookingDurationMinutes(input);
    row.started_at = startedAt;
    row.expected_completion_at = computeExpectedCompletionAt(startedAt, duration, AUTO_COMPLETE_BUFFER_MINUTES);
    row.service_duration_minutes = duration;
  }
  if (isUuid(input.offerId)) {
    row.offer_id = input.offerId;
  }
  if (params.loyaltyCheckout) {
    row.original_price_egp = params.loyaltyCheckout.originalPriceEgp;
    row.points_redeemed = params.loyaltyCheckout.pointsRedeemed;
    row.discount_applied_egp = params.loyaltyCheckout.discountAppliedEgp;
    row.final_amount_paid_egp = params.loyaltyCheckout.finalAmountPaidEgp;
  } else {
    row.original_price_egp = params.servicePriceEgp;
    row.final_amount_paid_egp = params.servicePriceEgp;
  }
  return row;
}

export async function listBookingsForShop(shopId: string): Promise<Booking[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('bookings')
    .select('*')
    .eq('shop_id', shopId)
    .order('scheduled_at', { ascending: false });
  if (error || !data) {
    if (error) console.warn('listBookingsForShop:', error.message);
    return [];
  }
  return sortBookingsByScheduledAtDesc(
    applyVirtualBookingLifecycleBatch((data as BookingRow[]).map(mapBookingRow)),
  );
}

export async function listBookingsForPhone(phone: string, customerId?: string): Promise<Booking[]> {
  const remoteRows = await fetchBookingsForPhoneRemote(phone, customerId);
  const hiddenIds = await loadHiddenCustomerBookingIds(phone, customerId);
  return sortBookingsByScheduledAtDesc(
    (remoteRows ?? []).filter((row) => !row.isHiddenByCustomer && !hiddenIds.has(row.id)),
  );
}

const HOME_NEXT_BOOKING_STATUSES = new Set<BookingStatus>(['pending', 'confirmed']);

/** True when a booking should appear in the Home "My next booking" card. */
export function isHomeNextUpcomingBooking(booking: Booking, now = Date.now()): boolean {
  const effective = applyVirtualBookingLifecycle(booking, now);
  if (!HOME_NEXT_BOOKING_STATUSES.has(effective.status)) return false;
  const scheduledMs = new Date(effective.scheduledAt).getTime();
  if (Number.isNaN(scheduledMs)) return false;
  return scheduledMs >= now;
}

/** Closest upcoming pending/confirmed booking from an in-memory list. */
export function pickNextUpcomingBooking(bookings: Booking[], now = Date.now()): Booking | null {
  return (
    bookings
      .filter((row) => isHomeNextUpcomingBooking(row, now))
      .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))[0] ?? null
  );
}

/** Fetch the single closest upcoming booking for the Home card from Supabase. */
export async function fetchNextUpcomingBookingForPhone(
  phone: string,
  now = Date.now(),
  customerId?: string,
): Promise<Booking | null> {
  const nowIso = new Date(now).toISOString();
  const supabase = getSupabase();

  if (supabase) {
    const phoneVariants = phoneLookupVariants(phone);
    let query = supabase
      .from('bookings')
      .select('*')
      .in('status', ['pending', 'confirmed'])
      .gte('scheduled_at', nowIso)
      .order('scheduled_at', { ascending: true })
      .limit(1);
    if (customerId && isUuid(customerId)) {
      query = query.eq('customer_id', customerId);
    } else {
      query = query.in('customer_phone', phoneVariants.length ? phoneVariants : [phone]);
    }
    const response = await withRemoteTimeout(query, null);

    if (response && !response.error && response.data?.length) {
      const candidate = applyVirtualBookingLifecycle(mapBookingRow(response.data[0] as BookingRow), now);
      if (isHomeNextUpcomingBooking(candidate, now)) return candidate;
    }
  }

  return null;
}

export async function getBookingForCustomer(
  bookingId: string,
  phone: string,
  customerId?: string,
): Promise<Booking | null> {
  const supabase = getSupabase();
  if (supabase && isUuid(bookingId)) {
    let { data, error } = await supabase
      .from('bookings')
      .select('*, payment_method')
      .eq('id', bookingId)
      .maybeSingle();
    if (error && isMissingPaymentMethodColumn(error)) {
      ({ data, error } = await supabase.from('bookings').select('*').eq('id', bookingId).maybeSingle());
    }
    if (!error && data) {
      const booking = applyVirtualBookingLifecycle(mapBookingRow(data as BookingRow));
      const phoneMatches = phoneLookupVariants(phone).includes(booking.customerPhone);
      const customerMatches = !!customerId && booking.customerId === customerId;
      if (customerMatches || phoneMatches || !booking.customerPhone) return booking;
    }
  }
  const rows = await fetchBookingsForPhoneRemote(phone, customerId);
  return (rows ?? []).find((row) => row.id === bookingId) ?? null;
}

export async function createBooking(
  input: Omit<Booking, 'id' | 'status' | 'createdAt'>,
  options?: CreateBookingOptions,
): Promise<Booking> {
  const bookingType = options?.bookingType ?? input.bookingType ?? 'app';
  const initialStatus =
    bookingType === 'app' ? 'confirmed' : (options?.initialStatus ?? 'confirmed');
  let branchId = input.branchId ? await resolveBranchIdForRemote(input.shopId, input.branchId) : undefined;
  if (!branchId) {
    branchId = (await resolveDefaultBranchIdForShop(input.shopId)) ?? undefined;
  }
  if (!branchId) {
    throw new Error('Branch is required to reserve a bay');
  }
  if (bookingType === 'app' && !isUuid(input.customerId)) {
    throw new Error('Customer account is required');
  }
  const baseServicePriceEgp = Math.max(
    0,
    Math.round(
      (options?.rawServicesTotalEgp ??
        input.servicePriceEgp ??
        defaultServicePriceEgp(input.shopType)) *
        100,
    ) / 100,
  );
  let servicePriceEgp = baseServicePriceEgp;
  let resolvedOfferId = input.offerId;
  let offerDropped = false;

  if (input.offerId) {
    try {
      const offer = await validateOfferForBooking(input.shopId, input.offerId);
      const offerType = resolveOfferType(offer);
      if (offerType === 'bogo' && options?.cartLineItems?.length) {
        servicePriceEgp = computeBogoCartPrice(options.cartLineItems, offer).discountedEgp;
      } else if (offerType === 'buy_x_get_y') {
        const doneCount = await countDoneBookingsForCustomerAtShop({
          shopId: input.shopId,
          customerId: input.customerId,
          customerPhone: input.customerPhone,
        });
        servicePriceEgp = applyCampaignPrice(baseServicePriceEgp, offer, doneCount);
      } else {
        servicePriceEgp = applyCampaignPrice(baseServicePriceEgp, offer, 0);
      }
      resolvedOfferId = offer.id;
    } catch (error) {
      if (!(error instanceof OfferValidationError)) throw error;
      // The screen can still be holding a copy of an offer that is inactive
      // or hidden. Book the visit at the normal price instead of failing.
      offerDropped = true;
      resolvedOfferId = undefined;
      servicePriceEgp = baseServicePriceEgp;
    }
  }

  const loyaltyDiscountEgp = Math.min(
    options?.loyaltyCheckout?.discountAppliedEgp ?? 0,
    offerDropped ? baseServicePriceEgp : Number.POSITIVE_INFINITY,
  );
  const loyaltyCheckout = offerDropped
    ? options?.loyaltyCheckout
      ? {
          originalPriceEgp: baseServicePriceEgp,
          pointsRedeemed: options.loyaltyCheckout.pointsRedeemed,
          discountAppliedEgp: loyaltyDiscountEgp,
          finalAmountPaidEgp: Math.max(
            0,
            Math.round((baseServicePriceEgp - loyaltyDiscountEgp) * 100) / 100,
          ),
        }
      : undefined
    : options?.loyaltyCheckout;
  const chargedEgp = loyaltyCheckout?.finalAmountPaidEgp ?? servicePriceEgp;

  const platformFeeEgp =
    bookingType === 'walk_in' ? 0 : computePlatformFee(chargedEgp, PLATFORM_FEE_RATE);
  const booking: Booking = {
    ...input,
    customerName: toTitleCaseLabelTrimmed(input.customerName) || undefined,
    carType: toTitleCaseLabelTrimmed(input.carType) || input.carType,
    offerId: resolvedOfferId,
    branchId: branchId ?? input.branchId,
    bookingType,
    servicePriceEgp: chargedEgp,
    platformFeeEgp,
    originalPriceEgp: loyaltyCheckout?.originalPriceEgp ?? servicePriceEgp,
    pointsRedeemed: loyaltyCheckout?.pointsRedeemed ?? 0,
    discountAppliedEgp: loyaltyCheckout?.discountAppliedEgp ?? 0,
    finalAmountPaidEgp: chargedEgp,
    id: '',
    status: initialStatus,
    createdAt: new Date().toISOString(),
  };

  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase is not configured');
  if (initialStatus !== 'cancelled' && initialStatus !== 'done' && initialStatus !== 'no_show') {
    const availability = await checkSlotAvailability(
      branchId,
      input.scheduledAt,
      input.serviceDurationMinutes && input.serviceDurationMinutes > 0
        ? input.serviceDurationMinutes
        : SLOT_GRID_MINUTES,
    );
    if (!availability.is_available) {
      throw new SlotFullError();
    }
  }
  const requestedPaymentMethod = normalizeBookingPaymentMethod(input.paymentMethod);
  const insertRow = buildBookingInsertRow(
    { ...input, offerId: resolvedOfferId, paymentMethod: requestedPaymentMethod },
    {
      servicePriceEgp: booking.servicePriceEgp ?? servicePriceEgp,
      platformFeeEgp,
      status: initialStatus,
      bookingType,
      branchId,
      loyaltyCheckout,
    },
  );
  insertRow.payment_method = requestedPaymentMethod;
  let { data, error } = await supabase.from('bookings').insert(insertRow).select('*').single();
  if (error && isMissingPaymentMethodColumn(error)) {
    const { payment_method: _paymentMethod, ...withoutMethod } = insertRow;
    ({ data, error } = await supabase.from('bookings').insert(withoutMethod).select('*').single());
  }
  if (error || !data) {
    if (isSlotFullError(error)) throw new SlotFullError();
    throw new Error(error?.message ?? 'Booking could not be saved');
  }

  if (normalizeBookingPaymentMethod((data as BookingRow).payment_method) !== requestedPaymentMethod) {
    const patched = await supabase
      .from('bookings')
      .update({ payment_method: requestedPaymentMethod })
      .eq('id', (data as BookingRow).id)
      .select('*')
      .single();
    if (!patched.error && patched.data) {
      data = patched.data;
    }
  }

  const created = mapBookingRow(data as BookingRow);
  if (options?.appliedCouponId && options?.couponUsageUserId) {
    const usageSaved = await registerCouponUsageRemote({
      couponId: options.appliedCouponId,
      userId: options.couponUsageUserId,
      bookingId: created.id,
    });
    if (!usageSaved) {
      await supabase.from('bookings').delete().eq('id', created.id);
      throw new Error('Coupon usage log failed');
    }
  }
  if (
    loyaltyCheckout &&
    loyaltyCheckout.pointsRedeemed > 0 &&
    isUuid(created.id) &&
    isUuid(input.customerId)
  ) {
    try {
      await deductMerchantLoyaltyPointsRemote({
        userId: input.customerId,
        shopId: created.shopId,
        bookingId: created.id,
        pointsToRedeem: loyaltyCheckout.pointsRedeemed,
        discountEgp: loyaltyCheckout.discountAppliedEgp,
      });
    } catch (loyaltyError) {
      console.warn('Merchant loyalty deduction failed (non-blocking):', loyaltyError);
    }
  }
  await notifyWashOwnerBooking(created, 'new_booking', options);
  if (created.status === 'confirmed' && created.bookingType !== 'walk_in') {
    await handleBookingConfirmed({ booking: created });
    await scheduleBookingReminders({
      bookingId: created.id,
      shopId: created.shopId,
      customerId: created.customerId,
      customerPhone: created.customerPhone,
      scheduledAt: created.scheduledAt,
    }).catch(() => undefined);
  }
  if (isUuid(created.customerId) && created.customerId === input.customerId) {
    try {
      const attached = await attachOutstandingPenaltyToBooking(created.id);
      if (attached > 0) {
        emitDataChange('bookings', 'finance');
        return {
          ...created,
          collectedPenaltyEgp: attached,
          finalAmountPaidEgp: (created.finalAmountPaidEgp ?? created.servicePriceEgp ?? 0) + attached,
        };
      }
    } catch (error) {
      console.warn('Penalty attach on booking create failed (non-blocking):', error);
    }
  }
  emitDataChange('bookings', 'finance');
  return created;
}

export async function attachOutstandingPenaltyToBooking(bookingId: string): Promise<number> {
  const supabase = getSupabase();
  if (!supabase || !isUuid(bookingId)) return 0;
  const { data, error } = await supabase.rpc('attach_outstanding_penalty_to_booking', {
    p_booking_id: bookingId,
  });
  if (error) throw new Error(error.message);
  const payload = (data ?? {}) as Record<string, number | string | boolean | null>;
  return Number(payload.paid_amount ?? 0);
}

export async function createWalkInBooking(input: WalkInBookingInput): Promise<Booking> {
  const carType = toTitleCaseLabelTrimmed(input.carType);
  if (!carType) {
    throw new Error('Car type is required');
  }
  if (!input.serviceName.trim()) {
    throw new Error('Service is required');
  }

  const phoneRaw = input.customerPhone?.trim();
  const customerPhone = phoneRaw ? normalizePhoneE164(phoneRaw) ?? phoneRaw : undefined;
  const customerId =
    input.customerId ??
    (input.skipPhoneLookup ? undefined : customerPhone ? await resolveCustomerIdByPhoneRemote(customerPhone) : undefined);

  return createBooking(
    {
      shopId: input.shopId,
      shopType: input.shopType ?? 'wash',
      branchId: input.branchId,
      customerId,
      customerPhone: customerPhone ?? '',
      customerName: toTitleCaseLabelTrimmed(input.customerName) || undefined,
      carType,
      carColor: '',
      scheduledAt: new Date(
        snapLocalToSlotGridMs(new Date(input.scheduledAt?.trim() || Date.now()).getTime()),
      ).toISOString(),
      serviceId: input.serviceId,
      serviceName: input.serviceName,
      serviceNameAr: input.serviceNameAr,
      serviceDurationMinutes:
        input.serviceDurationMinutes && input.serviceDurationMinutes > 0
          ? Math.round(input.serviceDurationMinutes)
          : SLOT_GRID_MINUTES,
      servicePriceEgp: input.servicePriceEgp,
      customerNotes: input.customerNotes?.trim() || undefined,
      bookingType: 'walk_in',
      paymentMethod: input.paymentMethod,
    },
    {
      bookingType: 'walk_in',
      initialStatus: input.initialStatus ?? 'confirmed',
      skipOwnerPush: true,
    },
  );
}

export async function updateBookingStatus(
  bookingId: string,
  status: BookingStatus,
  fallback?: Booking,
  patch?: Partial<
    Pick<
      Booking,
      | 'ownerRejectionNote'
      | 'startedAt'
      | 'expectedCompletionAt'
      | 'completedAt'
      | 'completionType'
      | 'serviceDurationMinutes'
    >
  >,
): Promise<Booking | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const previousStatus = fallback?.status ?? (
    await supabase.from('bookings').select('status').eq('id', bookingId).maybeSingle()
  ).data?.status as BookingStatus | undefined;
  const updatePatch: Record<string, unknown> = { status };
  if (patch?.ownerRejectionNote !== undefined) updatePatch.owner_rejection_note = patch.ownerRejectionNote;
  if (status === 'in_progress' && previousStatus !== 'in_progress') {
    const startedAt = patch?.startedAt ?? new Date().toISOString();
    const duration = resolveBookingDurationMinutes({
      serviceDurationMinutes: patch?.serviceDurationMinutes ?? fallback?.serviceDurationMinutes,
    });
    updatePatch.started_at = startedAt;
    updatePatch.expected_completion_at =
      patch?.expectedCompletionAt ?? computeExpectedCompletionAt(startedAt, duration);
    updatePatch.service_duration_minutes = duration;
  }
  if (status === 'done' && previousStatus !== 'done') {
    updatePatch.completed_at = patch?.completedAt ?? new Date().toISOString();
    updatePatch.completion_type = patch?.completionType ?? 'manual';
  }
  if (patch?.startedAt) updatePatch.started_at = patch.startedAt;
  if (patch?.expectedCompletionAt) updatePatch.expected_completion_at = patch.expectedCompletionAt;
  if (patch?.completedAt) updatePatch.completed_at = patch.completedAt;
  if (patch?.completionType) updatePatch.completion_type = patch.completionType;
  if (patch?.serviceDurationMinutes != null) {
    updatePatch.service_duration_minutes = patch.serviceDurationMinutes;
  }
  let { data, error } = await supabase
    .from('bookings')
    .update(updatePatch)
    .eq('id', bookingId)
    .select('*')
    .maybeSingle();
  if (error && String(error.message ?? '').includes('completed_at')) {
    const { completed_at: _completedAt, completion_type: _completionType, ...withoutCompletedAt } = updatePatch;
    const retry = await supabase
      .from('bookings')
      .update(withoutCompletedAt)
      .eq('id', bookingId)
      .select('*')
      .maybeSingle();
    data = retry.data;
    error = retry.error;
  }
  if (error || !data) return null;
  const updated = mapBookingRow(data as BookingRow);
  emitDataChange('bookings', 'finance');

  if (updated && status === 'cancelled' && previousStatus !== 'cancelled') {
    await notifyWashOwnerBooking(updated, 'cancelled_booking');
  }

  if (updated && status === 'confirmed' && previousStatus !== 'confirmed') {
    await handleBookingConfirmed({ booking: updated, previousStatus });
  }

  if (updated && status === 'done' && previousStatus !== 'done') {
    await afterBookingCompleted(updated, previousStatus);
    await notifyCustomerCarReady(updated);
  }

  return updated;
}

export async function rescheduleBooking(booking: Booking, scheduledAt: string): Promise<Booking | null> {
  const supabase = getSupabase();
  if (!supabase || !isUuid(booking.id)) return null;
  const { data, error } = await supabase
    .from('bookings')
    .update({ scheduled_at: scheduledAt })
    .eq('id', booking.id)
    .select('*')
    .maybeSingle();
  if (error || !data) {
    if (isSlotFullError(error)) throw new SlotFullError();
    return null;
  }
  const updated = mapBookingRow(data as BookingRow);
  emitDataChange('bookings');
  await scheduleBookingReminders({
    bookingId: updated.id,
    shopId: updated.shopId,
    customerId: updated.customerId,
    customerPhone: updated.customerPhone,
    scheduledAt: updated.scheduledAt,
  }).catch(() => undefined);
  return updated;
}

async function afterBookingCompleted(updated: Booking, previousStatus?: BookingStatus): Promise<void> {
  await handleBookingCompleted(updated, previousStatus);
  await cancelBookingReminders(updated.id).catch(() => undefined);
  if (!updated.customerId) return;
  try {
    await applyPenaltyPayment(updated.customerId, 0, updated.id);
  } catch (error) {
    console.warn('Penalty cash settlement failed (non-blocking):', error);
  }
}

function bookingFromRpcPayload(raw: unknown): Booking | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as BookingRow;
  if (!row.id || !row.shop_id || !row.status) return null;
  return mapBookingRow(row);
}

export async function startBookingService(booking: Booking): Promise<Booking | null> {
  const supabase = getSupabase();
  if (supabase && isUuid(booking.id)) {
    const { data, error } = await supabase.rpc('start_booking_service', { p_booking_id: booking.id });
    if (!error) {
      const mapped = bookingFromRpcPayload(data);
      if (mapped) {
        emitDataChange('bookings', 'finance');
        return mapped;
      }
    } else {
      console.warn('startBookingService:', error.message);
    }
  }
  return updateBookingStatus(booking.id, 'in_progress', booking);
}

export async function completeBookingService(
  booking: Booking,
  completionType: BookingCompletionType = 'manual',
): Promise<Booking | null> {
  const supabase = getSupabase();
  const previousStatus = booking.status;
  if (supabase && isUuid(booking.id)) {
    const { data, error } = await supabase.rpc('complete_booking_service', {
      p_booking_id: booking.id,
      p_completion_type: completionType,
    });
    if (!error) {
      const mapped = bookingFromRpcPayload(data);
      if (mapped) {
        if (mapped.status === 'done' && previousStatus !== 'done') {
          await afterBookingCompleted(mapped, previousStatus);
        }
        emitDataChange('bookings', 'finance');
        return mapped;
      }
    } else {
      console.warn('completeBookingService:', error.message);
    }
  }
  return updateBookingStatus(booking.id, 'done', booking, { completionType });
}

/** Washes are completed only when the shop presses Complete Wash, so nothing is due. */
export async function autoCompleteDueBookings(): Promise<number> {
  return 0;
}

export const DELAY_MINUTE_OPTIONS = [15, 30, 45, 60] as const;
export const DELAY_REASON_KEYS = ['traffic', 'detailing', 'previous_car'] as const;
export type DelayReasonKey = (typeof DELAY_REASON_KEYS)[number];

/** Pushes a booking back and tells the customer in-app and by push. */
export async function delayBookingService(
  booking: Booking,
  delayMinutes: number,
  reason?: DelayReasonKey,
): Promise<Booking | null> {
  const supabase = getSupabase();
  if (!supabase || !isUuid(booking.id)) return null;
  const { data, error } = await supabase.rpc('delay_booking_service', {
    p_booking_id: booking.id,
    p_delay_minutes: delayMinutes,
    p_reason: reason ?? null,
  });
  if (error) throw new Error(error.message);
  const mapped = bookingFromRpcPayload(data);
  if (mapped) emitDataChange('bookings');
  return mapped;
}

export async function setBookingCarDroppedOff(booking: Booking, dropped: boolean): Promise<Booking | null> {
  const supabase = getSupabase();
  if (!supabase || !isUuid(booking.id)) return null;
  const { data, error } = await supabase.rpc('set_booking_car_dropped_off', {
    p_booking_id: booking.id,
    p_dropped: dropped,
  });
  if (error) throw new Error(error.message);
  const mapped = bookingFromRpcPayload(data);
  if (mapped) emitDataChange('bookings');
  return mapped;
}

export const LATE_CANCEL_WINDOW_HOURS = 4;
export const LATE_CANCEL_PENALTY_EGP = 20;
export const NO_SHOW_PENALTY_EGP = 20;

export type PenaltyBalance = {
  outstandingBalance: number;
  pendingDisputes: number;
  collectibleBalance: number;
};

export async function getMyPenaltyBalance(): Promise<PenaltyBalance> {
  const supabase = getSupabase();
  if (!supabase) return { outstandingBalance: 0, pendingDisputes: 0, collectibleBalance: 0 };
  const { data, error } = await supabase.rpc('get_my_penalty_balance');
  if (error) throw new Error(error.message);
  const payload = (data ?? {}) as Record<string, number | string | null>;
  return {
    outstandingBalance: Number(payload.outstanding_balance ?? 0),
    pendingDisputes: Number(payload.pending_disputes ?? 0),
    collectibleBalance: Number(payload.collectible_balance ?? 0),
  };
}

function isOutstandingPenaltyBooking(booking: Booking): boolean {
  return (booking.penaltyFee ?? 0) > 0 && !booking.penaltyPaid && booking.disputeStatus !== 'waived';
}

function penaltyBookingRank(booking: Booking): number {
  if (booking.disputeStatus === 'none') return 0;
  if (booking.disputeStatus === 'pending') return 1;
  return 2;
}

function penaltyBookingTimestamp(booking: Booking): string {
  return booking.noShowMarkedAt || booking.scheduledAt || booking.createdAt;
}

/** Newest unpaid no-show first; prefer bookings the customer can still dispute. */
export function pickPrimaryOutstandingPenaltyBooking(bookings: Booking[]): Booking | null {
  return (
    bookings
      .filter(isOutstandingPenaltyBooking)
      .sort((a, b) => {
        const rankDiff = penaltyBookingRank(a) - penaltyBookingRank(b);
        if (rankDiff !== 0) return rankDiff;
        return penaltyBookingTimestamp(b).localeCompare(penaltyBookingTimestamp(a));
      })[0] ?? null
  );
}

export async function listOutstandingPenaltyBookingsForPhone(
  phone: string,
  customerId?: string,
): Promise<Booking[]> {
  const supabase = getSupabase();
  if (supabase) {
    const phoneVariants = phoneLookupVariants(phone);
    let query = supabase
      .from('bookings')
      .select('*')
      .gt('penalty_fee', 0)
      .eq('penalty_paid', false)
      .neq('dispute_status', 'waived')
      .order('no_show_marked_at', { ascending: false, nullsFirst: false })
      .order('scheduled_at', { ascending: false });
    if (customerId && isUuid(customerId)) {
      query = query.eq('customer_id', customerId);
    } else {
      query = query.in('customer_phone', phoneVariants.length ? phoneVariants : [phone]);
    }
    const { data, error } = await query;
    if (!error && data) {
      return (data as BookingRow[]).map(mapBookingRow).filter(isOutstandingPenaltyBooking);
    }
  }

  const rows = await listBookingsForPhone(phone, customerId);
  return rows.filter(isOutstandingPenaltyBooking);
}

export async function markBookingNoShow(
  bookingId: string,
  fallback?: Booking,
): Promise<Booking | null> {
  const supabase = getSupabase();
  if (!supabase || !isUuid(bookingId)) return null;
  const { error } = await supabase.rpc('mark_booking_no_show', {
    p_booking_id: bookingId,
    p_penalty_amount: NO_SHOW_PENALTY_EGP,
  });
  if (error) {
    const message = error.message ?? '';
    if (message.includes('no registered customer')) {
      throw new Error('This booking has no customer account, so the fee cannot be applied.');
    }
    throw new Error(message || 'Could not mark this booking as a no-show.');
  }
  const { data, error: fetchError } = await supabase
    .from('bookings')
    .select('*')
    .eq('id', bookingId)
    .maybeSingle();
  if (fetchError) throw new Error(fetchError.message);
  const mapped = data ? mapBookingRow(data as BookingRow) : fallback ? {
    ...fallback,
    status: 'no_show' as const,
    penaltyFee: NO_SHOW_PENALTY_EGP,
    penaltyPaid: false,
    disputeStatus: 'none' as const,
  } : null;
  if (mapped) emitDataChange('bookings', 'finance');
  return mapped;
}

export async function submitPenaltyDispute(bookingId: string, reason: string): Promise<void> {
  const supabase = getSupabase();
  if (!supabase || !isUuid(bookingId)) throw new Error('Invalid booking');
  const { error } = await supabase.rpc('submit_penalty_dispute', {
    p_booking_id: bookingId,
    p_reason: reason.trim(),
  });
  if (error) throw new Error(error.message);
  emitDataChange('bookings', 'admin');
}

export async function applyPenaltyPayment(
  userId: string,
  paidAmount: number,
  collectionBookingId: string,
): Promise<number> {
  const supabase = getSupabase();
  if (!supabase || !isUuid(userId) || !isUuid(collectionBookingId)) return 0;
  const { data, error } = await supabase.rpc('apply_penalty_payment', {
    p_user_id: userId,
    p_paid_amount: paidAmount,
    p_collection_booking_id: collectionBookingId,
  });
  if (error) throw new Error(error.message);
  return Number((data as { paid_amount?: number | string } | null)?.paid_amount ?? 0);
}

/** Preview whether cancel_customer_service_booking would charge the 20 EGP fee. */
export function wouldApplyLateCancelPenalty(booking: Booking, nowMs = Date.now()): boolean {
  if (booking.status !== 'confirmed' && booking.status !== 'in_progress') return false;
  if (booking.shopType !== 'wash' && booking.shopType !== 'detailing_studio' && booking.shopType !== 'maintenance') return false;
  const scheduledMs = new Date(booking.scheduledAt).getTime();
  if (Number.isNaN(scheduledMs)) return false;
  return (scheduledMs - nowMs) / 3_600_000 < LATE_CANCEL_WINDOW_HOURS;
}

export type CancelCustomerServiceBookingResult = {
  booking: Booking;
  penaltyApplied: number;
  hoursBefore: number;
  /** Account total after this cancel. Null when the server did not return one. */
  outstandingBalance: number | null;
};

/**
 * Customer cancel for wash/maintenance bookings via SECURITY DEFINER RPC.
 * Applies the 4-hour / 20 EGP late-cancellation rule atomically in Postgres.
 */
export async function cancelCustomerServiceBooking(
  bookingId: string,
  fallback?: Booking,
): Promise<CancelCustomerServiceBookingResult | null> {
  const supabase = getSupabase();
  if (!supabase || !isUuid(bookingId)) return null;

  const { data, error } = await supabase.rpc('cancel_customer_service_booking', {
    p_booking_id: bookingId,
  });
  if (error) {
    console.warn('cancelCustomerServiceBooking:', error.message);
    return null;
  }

  const payload = (data ?? {}) as {
    success?: boolean;
    penalty_applied?: number | string;
    hours_before?: number | string;
    outstanding_balance?: number | string;
  };
  const penaltyApplied = Number(payload.penalty_applied ?? 0);
  const hoursBefore = Number(payload.hours_before ?? 0);
  const outstandingBalance =
    payload.outstanding_balance == null || payload.outstanding_balance === ''
      ? null
      : Number(payload.outstanding_balance);

  const { data: row, error: fetchError } = await supabase
    .from('bookings')
    .select('*')
    .eq('id', bookingId)
    .maybeSingle();

  let updated: Booking | null = null;
  if (!fetchError && row) {
    updated = mapBookingRow(row as BookingRow);
  } else if (fallback) {
    updated = { ...fallback, status: 'cancelled' };
  }
  if (!updated) return null;

  if (fallback?.status !== 'cancelled') {
    await notifyWashOwnerBooking(updated, 'cancelled_booking');
  }

  emitDataChange('bookings', 'finance');
  return { booking: updated, penaltyApplied, hoursBefore, outstandingBalance };
}

export async function deleteBookingForShop(shopId: string, bookingId: string): Promise<boolean> {
  const supabase = getSupabase();
  if (!supabase || !isUuid(bookingId)) return false;
  const { error } = await supabase.from('bookings').delete().eq('id', bookingId).eq('shop_id', shopId);
  if (!error) emitDataChange('bookings', 'finance');
  return !error;
}

export async function clearShopBookingHistory(shopId: string): Promise<number> {
  const supabase = getSupabase();
  if (!supabase) return 0;
  const { data, error } = await supabase.from('bookings').delete().eq('shop_id', shopId).select('id');
  const removed = error ? 0 : (data?.length ?? 0);
  if (removed > 0) emitDataChange('bookings', 'finance');
  return removed;
}

export async function getSavedCustomerPhone(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(CUSTOMER_PHONE_KEY);
  } catch {
    return null;
  }
}

export async function saveCustomerPhone(phone: string): Promise<void> {
  await AsyncStorage.setItem(CUSTOMER_PHONE_KEY, phone);
}

export async function clearCustomerBookingHistory(input: {
  phone: string;
  customerId?: string;
}): Promise<void> {
  const rows = ((await fetchBookingsForPhoneRemote(input.phone, input.customerId)) ?? []).map((row) =>
    applyVirtualBookingLifecycle(row),
  );
  const historyCutoff = Date.now() - 60 * 60 * 1000;
  const historyIds = rows
    .filter((row) => {
      if (isFinalizedHistoryBooking(row) || row.status === 'suspended_by_shop') return true;
      if (row.status === 'pending' || row.status === 'confirmed' || row.status === 'in_progress') {
        return new Date(row.scheduledAt).getTime() < historyCutoff;
      }
      return false;
    })
    .map((row) => row.id);

  await persistHiddenCustomerBookingIds(input.phone, input.customerId, historyIds);
  emitDataChange('bookings');

  const supabase = getSupabase();
  if (!supabase) return;

  const phones = phoneLookupVariants(input.phone);
  const { error } = await supabase.rpc('clear_customer_booking_history', { p_phones: phones });
  if (!error) return;

  console.warn('clear_customer_booking_history rpc:', error.message);

  if (input.customerId && isUuid(input.customerId)) {
    const { error: updateError } = await supabase
      .from('bookings')
      .update({ is_hidden_by_customer: true })
      .eq('customer_id', input.customerId)
      .in('status', ['done', 'cancelled', 'no_show', 'suspended_by_shop']);
    if (updateError) {
      console.warn('Failed to hide customer bookings:', updateError.message);
    }
  }
}
