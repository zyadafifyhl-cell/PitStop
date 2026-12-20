import { filterOperationalBookingsForStaff } from '@/lib/booking/wash/bookingDispatch';
import type { ShopStaffUser } from '@/lib/shop/shopStaffUser';
import type { Booking, BookingStatus } from '@/lib/booking/types';
import { DEFAULT_SERVICE_DURATION_MINUTES } from '@/lib/booking/format';
import {
  isFinalizedHistoryBooking,
  listBookingsForShop,
  sortBookingsByScheduledAtDesc,
} from '@/lib/booking/storage';

/**
 * Finalized merchant history archive.
 * Pending and confirmed (still within the slot window) belong on the operational dashboard;
 * stale confirmed rows are auto-completed at read time and appear here for owner review.
 */
const ARCHIVED_DB_STATUSES: BookingStatus[] = ['done', 'cancelled', 'no_show'];

/** History timeline: newest past slots first; future-dated test rows sink to the bottom. */
export function sortArchivedBookingsForDisplay(bookings: Booking[]): Booking[] {
  const now = Date.now();
  const tierSorted = sortBookingsByScheduledAtDesc(bookings);
  return [...tierSorted].sort((a, b) => {
    const aFuture = new Date(a.scheduledAt).getTime() > now;
    const bFuture = new Date(b.scheduledAt).getTime() > now;
    if (aFuture !== bFuture) return aFuture ? 1 : -1;
    return new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime();
  });
}

/** Finalized + auto-completed bookings for merchant history, scoped by shop/branch. */
export async function listArchivedBookingsForStaff(
  shopId: string,
  branchId?: string | null,
  options?: { excludeHiddenByMerchant?: boolean },
): Promise<Booking[]> {
  const all = await listBookingsForShop(shopId);
  let scoped = branchId ? all.filter((row) => row.branchId === branchId) : all;
  if (options?.excludeHiddenByMerchant) {
    scoped = scoped.filter((row) => !row.isHiddenByMerchant);
  }
  return sortArchivedBookingsForDisplay(scoped.filter(isFinalizedHistoryBooking));
}

export function isArchivedBookingStatus(status: BookingStatus): boolean {
  return ARCHIVED_DB_STATUSES.includes(status);
}

/** Active/upcoming merchant queue — excludes shop-suspended slots. */
export function isActiveQueueBooking(booking: Booking, now = Date.now()): boolean {
  if (booking.status === 'suspended_by_shop') return false;
  if (booking.status !== 'pending' && booking.status !== 'confirmed' && booking.status !== 'in_progress') {
    return false;
  }

  const startMs = new Date(booking.scheduledAt).getTime();
  if (Number.isNaN(startMs)) return false;

  const durationMs = (booking.serviceDurationMinutes ?? DEFAULT_SERVICE_DURATION_MINUTES) * 60_000;
  const endMs = startMs + durationMs;
  const isToday = new Date(startMs).toDateString() === new Date(now).toDateString();

  return startMs > now || (isToday && now < endMs);
}

export async function listActiveQueueBookingsForStaff(
  shopId: string,
  staff: ShopStaffUser | null,
  branchId?: string | null,
): Promise<Booking[]> {
  const all = await listBookingsForShop(shopId);
  let scoped = await filterOperationalBookingsForStaff(staff, all);
  if (branchId) {
    scoped = scoped.filter((row) => row.branchId === branchId);
  }
  const now = Date.now();
  return sortBookingsByScheduledAtDesc(scoped.filter((row) => isActiveQueueBooking(row, now)));
}
