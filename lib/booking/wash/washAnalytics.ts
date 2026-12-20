import { normalizeBookingMoney } from '@/lib/booking/reporting';
import { listShopReviews } from '@/lib/booking/reviewsStorage';
import type { Booking, ShopService } from '@/lib/booking/types';
import type { WashAnalyticsSnapshot } from '@/lib/booking/wash/types';

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function endOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
}

export function selectTodayShopBookings(bookings: Booking[], branchId?: string, now = new Date()): Booking[] {
  const todayStart = startOfDay(now).getTime();
  const todayEnd = endOfDay(now).getTime();
  return bookings
    .filter((booking) => {
      if (branchId && booking.branchId !== branchId) return false;
      if (booking.status === 'cancelled') return false;
      const time = new Date(booking.scheduledAt).getTime();
      return time >= todayStart && time <= todayEnd;
    })
    .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime());
}

/** App appointments the owner should still see after accepting: later slots, and today's slots that already passed. */
export function selectShopAppointments(
  bookings: Booking[],
  now = new Date(),
): { upcoming: Booking[]; earlierToday: Booking[] } {
  const todayStart = startOfDay(now).getTime();
  const nowMs = now.getTime();
  const upcoming: Booking[] = [];
  const earlierToday: Booking[] = [];

  for (const booking of bookings) {
    if (booking.status === 'cancelled' || booking.bookingType === 'walk_in') continue;
    const time = new Date(booking.scheduledAt).getTime();
    if (!Number.isFinite(time) || time < todayStart) continue;
    const stillOpen = booking.status !== 'done' && booking.status !== 'no_show';
    if (time >= nowMs && stillOpen) upcoming.push(booking);
    else if (time < nowMs) earlierToday.push(booking);
  }

  const byTime = (a: Booking, b: Booking) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime();
  upcoming.sort(byTime);
  earlierToday.sort(byTime);
  return { upcoming, earlierToday };
}

export type WashAnalyticsOptions = {
  branchId?: string;
  branchServices?: ShopService[];
  locale?: 'en' | 'ar';
  noServiceDataLabel?: string;
};

function serviceLabel(service: ShopService, locale: 'en' | 'ar'): string {
  if (locale === 'ar') return service.nameAr?.trim() || service.name.trim();
  return service.name.trim() || service.nameAr?.trim() || '';
}

function resolveBookingServiceLabel(
  booking: Booking,
  serviceById: Map<string, ShopService>,
  locale: 'en' | 'ar',
): string | null {
  if (booking.serviceId) {
    const matched = serviceById.get(booking.serviceId);
    if (matched) return serviceLabel(matched, locale);
  }
  const direct =
    locale === 'ar'
      ? booking.serviceNameAr?.trim() || booking.serviceName?.trim()
      : booking.serviceName?.trim() || booking.serviceNameAr?.trim();
  return direct || null;
}

export async function computeWashAnalytics(
  shopId: string,
  bookings: Booking[],
  options?: WashAnalyticsOptions,
): Promise<WashAnalyticsSnapshot> {
  const locale = options?.locale ?? 'en';
  const noServiceDataLabel = options?.noServiceDataLabel ?? '—';
  const serviceById = new Map((options?.branchServices ?? []).map((service) => [service.id, service]));

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const weekStart = new Date(now);
  weekStart.setDate(now.getDate() - 6);
  weekStart.setHours(0, 0, 0, 0);

  let shopBookings = bookings.filter((b) => b.shopId === shopId);
  if (options?.branchId) {
    shopBookings = shopBookings.filter((b) => b.branchId === options.branchId);
  }

  const todayBookings = selectTodayShopBookings(shopBookings, undefined, now).length;

  const pendingRequests = shopBookings.filter((b) => b.status === 'in_progress').length;

  const monthlyRevenue = shopBookings
    .filter((b) => {
      const t = new Date(b.scheduledAt);
      return t >= monthStart && b.status !== 'cancelled' && b.status !== 'no_show';
    })
    .reduce((sum, b) => sum + normalizeBookingMoney(b).servicePriceEgp, 0);

  const weeklyRevenue = shopBookings
    .filter((b) => {
      const t = new Date(b.scheduledAt);
      return t >= weekStart && b.status !== 'cancelled' && b.status !== 'no_show';
    })
    .reduce((sum, b) => sum + normalizeBookingMoney(b).servicePriceEgp, 0);

  const customerPhones = new Set(
    shopBookings.filter((b) => b.status !== 'cancelled').map((b) => b.customerPhone),
  );
  const returningCustomers = shopBookings.reduce((acc, booking) => {
    const key = booking.customerPhone;
    if (!key) return acc;
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {} as Record<string, number>);
  const returningCount = Object.values(returningCustomers).filter((n) => n > 1).length;

  const serviceCounts = shopBookings.reduce((acc, booking) => {
    if (booking.status === 'cancelled') return acc;
    const label = resolveBookingServiceLabel(booking, serviceById, locale);
    if (!label) return acc;
    acc[label] = (acc[label] ?? 0) + 1;
    return acc;
  }, {} as Record<string, number>);

  const rankedServices = Object.entries(serviceCounts).sort((a, b) => b[1] - a[1]);
  const mostBookedService = rankedServices[0]?.[0] ?? noServiceDataLabel;

  const hourCounts = shopBookings.reduce((acc, booking) => {
    if (booking.status === 'cancelled') return acc;
    const hour = new Date(booking.scheduledAt).getHours();
    acc[hour] = (acc[hour] ?? 0) + 1;
    return acc;
  }, {} as Record<number, number>);
  const peakHour = Number(Object.entries(hourCounts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 12);
  const peakHourLabel = `${String(peakHour).padStart(2, '0')}:00`;

  const bookingTrend = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(now);
    day.setDate(now.getDate() - (6 - index));
    const label = day.toLocaleDateString('en-GB', { weekday: 'short' });
    const count = shopBookings.filter((b) => {
      const t = new Date(b.scheduledAt);
      return (
        t.getFullYear() === day.getFullYear() &&
        t.getMonth() === day.getMonth() &&
        t.getDate() === day.getDate() &&
        b.status !== 'cancelled'
      );
    }).length;
    return { label, count };
  });

  const reviews = await listShopReviews(shopId);
  const visibleReviews = reviews.filter((r) => !r.hidden);
  const averageRating =
    visibleReviews.length > 0
      ? visibleReviews.reduce((sum, r) => sum + r.rating, 0) / visibleReviews.length
      : 0;

  return {
    todayBookings,
    pendingRequests,
    monthlyRevenue,
    weeklyRevenue,
    averageRating,
    totalCustomers: customerPhones.size,
    mostBookedService,
    returningCustomers: returningCount,
    peakHourLabel,
    bookingTrend,
  };
}
