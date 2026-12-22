import { SLOT_GRID_MINUTES } from '@/lib/booking/bayCapacityConfig';
import { slotStartLocalMs } from '@/lib/booking/format';
import { bookingOccupancyWindow, bookingsOccupyingSlot } from '@/lib/booking/slotOccupancy';
import type { Booking, BookingStatus } from '@/lib/booking/types';

const LIVE_VISIBLE_STATUSES: BookingStatus[] = ['pending', 'confirmed', 'in_progress', 'done'];
const ACTIVE_STATUSES: BookingStatus[] = ['pending', 'confirmed', 'in_progress'];

export type LiveDayBayCell =
  | { kind: 'booking'; booking: Booking }
  | { kind: 'locked' }
  | { kind: 'empty' };

export type LiveDayBayPlacement =
  | { kind: 'booking'; booking: Booking; startIndex: number; span: number }
  | { kind: 'empty'; slotIndex: number }
  | { kind: 'locked'; slotIndex: number };

function bookingVisibleInSlot(booking: Booking, slotMs: number, branchId?: string): boolean {
  if (!LIVE_VISIBLE_STATUSES.includes(booking.status)) return false;
  if (branchId && booking.branchId && booking.branchId !== branchId) return false;
  const window = bookingOccupancyWindow(booking);
  if (!window) return false;
  const slotEndMs = slotMs + SLOT_GRID_MINUTES * 60_000;
  return window.startMs < slotEndMs && window.endMs > slotMs;
}

export function bookingsVisibleInLiveSlot(input: {
  bookings: Booking[];
  dateYmd: string;
  timeHm: string;
  branchId?: string;
}): Booking[] {
  const slotMs = slotStartLocalMs(input.dateYmd, input.timeHm);
  if (slotMs == null) return [];
  return input.bookings.filter((booking) => bookingVisibleInSlot(booking, slotMs, input.branchId));
}

function sortBookingsForBayAssign(a: Booking, b: Booking): number {
  const start = new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime();
  if (start !== 0) return start;
  return a.id.localeCompare(b.id);
}

function bookingWindowMs(booking: Booking): { startMs: number; endMs: number } | null {
  return bookingOccupancyWindow(booking);
}

/** Keep each visible booking in the same bay column across the slots it occupies. */
export function assignActiveBookingsToBays(input: {
  bookings: Booking[];
  totalBays: number;
  branchId?: string;
}): Map<string, number> {
  const totalBays = Math.max(1, input.totalBays);
  const visible = input.bookings
    .filter((booking) => LIVE_VISIBLE_STATUSES.includes(booking.status))
    .filter((booking) => !input.branchId || !booking.branchId || booking.branchId === input.branchId)
    .slice()
    .sort((a, b) => {
      const aActive = ACTIVE_STATUSES.includes(a.status) ? 0 : 1;
      const bActive = ACTIVE_STATUSES.includes(b.status) ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      return sortBookingsForBayAssign(a, b);
    });

  const busyUntil = Array.from({ length: totalBays }, () => 0);
  const assigned = new Map<string, number>();

  for (const booking of visible) {
    const window = bookingWindowMs(booking);
    if (!window) continue;
    let bay = busyUntil.findIndex((until) => until <= window.startMs);
    if (bay < 0) bay = totalBays - 1;
    assigned.set(booking.id, bay);
    busyUntil[bay] = Math.max(busyUntil[bay], window.endMs);
  }

  return assigned;
}

export function liveDayBookingSpan(
  booking: Booking,
  slots: Array<{ time: string }>,
  dateYmd: string,
): { startIndex: number; span: number } | null {
  const window = bookingWindowMs(booking);
  if (!window) return null;
  let startIndex = -1;
  let span = 0;
  for (let index = 0; index < slots.length; index += 1) {
    const slotMs = slotStartLocalMs(dateYmd, slots[index].time);
    if (slotMs == null) continue;
    const slotEndMs = slotMs + SLOT_GRID_MINUTES * 60_000;
    if (window.startMs < slotEndMs && window.endMs > slotMs) {
      if (startIndex < 0) startIndex = index;
      if (startIndex >= 0 && index === startIndex + span) span += 1;
    }
  }
  if (startIndex < 0 || span <= 0) return null;
  return { startIndex, span };
}

function lockedIndexSet(totalBays: number, lockedBays: number, lockedBayIndexes?: Iterable<number>): Set<number> {
  if (lockedBayIndexes) {
    return new Set([...lockedBayIndexes].filter((index) => index >= 0 && index < totalBays));
  }
  const indexes = new Set<number>();
  let lockedLeft = Math.max(0, Math.min(lockedBays, totalBays));
  for (let index = totalBays - 1; index >= 0 && lockedLeft > 0; index -= 1) {
    indexes.add(index);
    lockedLeft -= 1;
  }
  return indexes;
}

export function buildLiveDayBayCells(input: {
  bookings: Booking[];
  dateYmd: string;
  timeHm: string;
  totalBays: number;
  lockedBays: number;
  lockedBayIndexes?: Iterable<number>;
  branchId?: string;
  assignment: Map<string, number>;
}): LiveDayBayCell[] {
  const totalBays = Math.max(1, input.totalBays);
  const locked = lockedIndexSet(totalBays, input.lockedBays, input.lockedBayIndexes);
  const cells: LiveDayBayCell[] = Array.from({ length: totalBays }, (_, index) =>
    locked.has(index) ? { kind: 'locked' } : { kind: 'empty' },
  );
  const visible = bookingsVisibleInLiveSlot(input);
  const occupyingIds = new Set(
    bookingsOccupyingSlot({
      bookings: input.bookings,
      dateYmd: input.dateYmd,
      timeHm: input.timeHm,
      branchId: input.branchId,
    }).map((booking) => booking.id),
  );

  const place = (booking: Booking, preferredBay?: number) => {
    if (
      preferredBay != null &&
      preferredBay >= 0 &&
      preferredBay < totalBays &&
      cells[preferredBay].kind === 'empty'
    ) {
      cells[preferredBay] = { kind: 'booking', booking };
      return;
    }
    const free = cells.findIndex((cell) => cell.kind === 'empty');
    if (free >= 0) cells[free] = { kind: 'booking', booking };
  };

  for (const booking of visible.filter((row) => occupyingIds.has(row.id)).sort(sortBookingsForBayAssign)) {
    place(booking, input.assignment.get(booking.id));
  }
  for (const booking of visible.filter((row) => row.status === 'done').sort(sortBookingsForBayAssign)) {
    place(booking, input.assignment.get(booking.id));
  }

  return cells;
}

export function buildLiveDayBayColumns(input: {
  bookings: Booking[];
  slots: Array<{ time: string }>;
  dateYmd: string;
  totalBays: number;
  branchId?: string;
  assignment: Map<string, number>;
  lockedBaysAt: (slotIndex: number) => number;
  lockedBayIndexesAt?: (slotIndex: number) => Iterable<number>;
}): LiveDayBayPlacement[][] {
  const totalBays = Math.max(1, input.totalBays);
  const columns: LiveDayBayPlacement[][] = Array.from({ length: totalBays }, () => []);
  const covered = Array.from({ length: totalBays }, () => new Set<number>());

  const visible = input.bookings
    .filter((booking) => LIVE_VISIBLE_STATUSES.includes(booking.status))
    .filter((booking) => !input.branchId || !booking.branchId || booking.branchId === input.branchId)
    .slice()
    .sort(sortBookingsForBayAssign);

  const bayFreeForSpan = (bay: number, startIndex: number, span: number) => {
    for (let index = startIndex; index < startIndex + span; index += 1) {
      if (covered[bay].has(index)) return false;
      const locked = lockedIndexSet(totalBays, input.lockedBaysAt(index), input.lockedBayIndexesAt?.(index));
      if (locked.has(bay)) return false;
    }
    return true;
  };

  for (const booking of visible) {
    const span = liveDayBookingSpan(booking, input.slots, input.dateYmd);
    if (!span) continue;
    let bay = input.assignment.get(booking.id) ?? -1;
    if (bay < 0 || bay >= totalBays || !bayFreeForSpan(bay, span.startIndex, span.span)) {
      bay = covered.findIndex((_, index) => bayFreeForSpan(index, span.startIndex, span.span));
    }
    if (bay < 0) continue;
    const overlaps = [...Array(span.span).keys()].some((offset) => covered[bay].has(span.startIndex + offset));
    if (overlaps) {
      const fallback = covered.findIndex((_, index) => bayFreeForSpan(index, span.startIndex, span.span));
      if (fallback < 0) continue;
      bay = fallback;
    }
    columns[bay].push({ kind: 'booking', booking, startIndex: span.startIndex, span: span.span });
    for (let index = span.startIndex; index < span.startIndex + span.span; index += 1) {
      covered[bay].add(index);
    }
  }

  for (let slotIndex = 0; slotIndex < input.slots.length; slotIndex += 1) {
    const locked = lockedIndexSet(
      totalBays,
      input.lockedBaysAt(slotIndex),
      input.lockedBayIndexesAt?.(slotIndex),
    );
    for (let bay = totalBays - 1; bay >= 0; bay -= 1) {
      if (covered[bay].has(slotIndex)) continue;
      columns[bay].push(locked.has(bay) ? { kind: 'locked', slotIndex } : { kind: 'empty', slotIndex });
    }
  }

  return columns;
}

export function countOccupiedLiveBays(cells: LiveDayBayCell[]): number {
  return cells.filter((cell) => cell.kind === 'booking' && cell.booking.status !== 'done').length;
}
