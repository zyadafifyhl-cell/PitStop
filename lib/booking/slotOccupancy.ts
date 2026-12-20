import { clampTotalBays, SLOT_GRID_MINUTES, snapLocalToSlotGridMs } from '@/lib/booking/bayCapacityConfig';
import { slotStartLocalMs } from '@/lib/booking/format';
import type { Booking, BookingStatus } from '@/lib/booking/types';

const OCCUPYING_STATUSES: BookingStatus[] = ['pending', 'confirmed', 'in_progress'];

export type SlotOccupancy = {
  is_available: boolean;
  remaining_bays: number;
  total_bays: number;
  occupied_bays: number;
};

type OccupyingBooking = Pick<Booking, 'scheduledAt' | 'status' | 'serviceDurationMinutes' | 'branchId'>;

export function bookingDurationMinutes(booking: Pick<Booking, 'serviceDurationMinutes'>): number {
  const duration = booking.serviceDurationMinutes;
  if (duration != null && duration > 0) return Math.round(duration);
  return SLOT_GRID_MINUTES;
}

/** Align occupancy to the same 30-minute grid used by app slot bookings. */
export function bookingOccupancyWindow(booking: Pick<Booking, 'scheduledAt' | 'serviceDurationMinutes'>): {
  startMs: number;
  endMs: number;
} | null {
  const rawStart = new Date(booking.scheduledAt).getTime();
  if (Number.isNaN(rawStart)) return null;
  const startMs = snapLocalToSlotGridMs(rawStart);
  return {
    startMs,
    endMs: startMs + bookingDurationMinutes(booking) * 60_000,
  };
}

/** 30-minute block starts covered by an appointment of `durationMinutes` beginning at `startMs`. */
export function appointmentBlockStarts(startMs: number, durationMinutes: number): number[] {
  const duration = Math.max(1, Math.round(durationMinutes));
  const endMs = startMs + duration * 60_000;
  const step = SLOT_GRID_MINUTES * 60_000;
  const blocks: number[] = [];
  for (let cursor = startMs; cursor < endMs; cursor += step) {
    blocks.push(cursor);
    if (blocks.length > 48 * 14) break;
  }
  return blocks;
}

function bookingOverlapsBlock(booking: OccupyingBooking, blockStartMs: number, branchId?: string): boolean {
  if (!booking.status || !OCCUPYING_STATUSES.includes(booking.status)) return false;
  if (branchId && booking.branchId && booking.branchId !== branchId) return false;
  const window = bookingOccupancyWindow(booking);
  if (!window) return false;
  const blockEndMs = blockStartMs + SLOT_GRID_MINUTES * 60_000;
  return window.startMs < blockEndMs && window.endMs > blockStartMs;
}

/** Bays taken by something other than a booking, e.g. a shop lock, in one 30-minute block. */
export type BlockedBaysAt = (blockStartMs: number) => number;

/** Highest number of active bookings sharing any 30-minute block inside the appointment. */
export function peakOccupancy(input: {
  bookings: OccupyingBooking[];
  startMs: number;
  durationMinutes: number;
  branchId?: string;
  blockedBaysAt?: BlockedBaysAt;
}): number {
  const blocks = appointmentBlockStarts(input.startMs, input.durationMinutes);
  let peak = 0;
  for (const blockStartMs of blocks) {
    let occupied = input.blockedBaysAt?.(blockStartMs) ?? 0;
    for (const booking of input.bookings) {
      if (bookingOverlapsBlock(booking, blockStartMs, input.branchId)) occupied += 1;
    }
    if (occupied > peak) peak = occupied;
  }
  return peak;
}

export function occupancyFromPeak(occupied: number, totalBays: number): SlotOccupancy {
  const total = clampTotalBays(totalBays);
  const taken = Math.max(0, occupied);
  const remaining = Math.max(total - taken, 0);
  return {
    is_available: remaining > 0,
    remaining_bays: remaining,
    total_bays: total,
    occupied_bays: Math.min(taken, total),
  };
}

export function countBookingsInSlot(input: {
  bookings: OccupyingBooking[];
  dateYmd: string;
  timeHm: string;
  durationMinutes: number;
  branchId?: string;
  blockedBaysAt?: BlockedBaysAt;
}): number {
  const slotMs = slotStartLocalMs(input.dateYmd, input.timeHm);
  if (slotMs == null) return 0;
  return peakOccupancy({
    bookings: input.bookings,
    startMs: slotMs,
    durationMinutes: input.durationMinutes,
    branchId: input.branchId,
    blockedBaysAt: input.blockedBaysAt,
  });
}

export function occupancyForSlot(input: {
  bookings: OccupyingBooking[];
  dateYmd: string;
  timeHm: string;
  durationMinutes: number;
  totalBays: number;
  branchId?: string;
  blockedBaysAt?: BlockedBaysAt;
}): SlotOccupancy {
  return occupancyFromPeak(countBookingsInSlot(input), input.totalBays);
}

/** Active bookings whose service window overlaps this 30-minute Live Day slot. */
export function bookingsOccupyingSlot<T extends OccupyingBooking>(input: {
  bookings: T[];
  dateYmd: string;
  timeHm: string;
  branchId?: string;
}): T[] {
  const slotMs = slotStartLocalMs(input.dateYmd, input.timeHm);
  if (slotMs == null) return [];
  return input.bookings.filter((booking) => bookingOverlapsBlock(booking, slotMs, input.branchId));
}
