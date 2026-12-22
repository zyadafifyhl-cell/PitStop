import { emitDataChange } from '@/lib/data/dataChanges';
import { getSupabase } from '@/lib/supabase/client';

export type SlotLock = {
  id: string;
  shopId: string;
  branchId: string;
  slotStartMs: number;
  /** null means every bay in the slot is closed. */
  blockedBays: number | null;
  /** 0-based bay column. null means the lock is not tied to one bay. */
  bayIndex: number | null;
};

type SlotLockRow = {
  id: string;
  shop_id: string;
  branch_id: string;
  slot_start: string;
  blocked_bays: number | null;
  bay_index?: number | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function mapRow(row: SlotLockRow): SlotLock {
  const bayIndex = row.bay_index == null ? null : Number(row.bay_index);
  return {
    id: row.id,
    shopId: row.shop_id,
    branchId: row.branch_id,
    slotStartMs: new Date(row.slot_start).getTime(),
    blockedBays: row.blocked_bays,
    bayIndex: bayIndex != null && Number.isFinite(bayIndex) ? bayIndex : null,
  };
}

function dayBoundsIso(dateYmd: string): { from: string; to: string } | null {
  const start = new Date(`${dateYmd}T00:00:00`);
  if (Number.isNaN(start.getTime())) return null;
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { from: start.toISOString(), to: end.toISOString() };
}

function missingBayIndexColumn(message: string | undefined): boolean {
  return !!message && /bay_index/i.test(message);
}

export async function listSlotLocksForDay(branchId: string | undefined, dateYmd: string): Promise<SlotLock[]> {
  const supabase = getSupabase();
  const bounds = dayBoundsIso(dateYmd);
  if (!supabase || !branchId || !UUID_RE.test(branchId) || !bounds) return [];
  const withBay = await supabase
    .from('shop_slot_locks')
    .select('id, shop_id, branch_id, slot_start, blocked_bays, bay_index')
    .eq('branch_id', branchId)
    .gte('slot_start', bounds.from)
    .lt('slot_start', bounds.to);
  if (!withBay.error && withBay.data) return (withBay.data as SlotLockRow[]).map(mapRow);
  if (!missingBayIndexColumn(withBay.error?.message)) return [];
  const fallback = await supabase
    .from('shop_slot_locks')
    .select('id, shop_id, branch_id, slot_start, blocked_bays')
    .eq('branch_id', branchId)
    .gte('slot_start', bounds.from)
    .lt('slot_start', bounds.to);
  if (fallback.error || !fallback.data) return [];
  return (fallback.data as SlotLockRow[]).map(mapRow);
}

export async function lockSlot(input: {
  shopId: string;
  branchId: string;
  slotStartIso: string;
  blockedBays?: number | null;
}): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase unavailable');
  const payload = {
    shop_id: input.shopId,
    branch_id: input.branchId,
    slot_start: input.slotStartIso,
    blocked_bays: input.blockedBays ?? null,
  };
  const upserted = await supabase.from('shop_slot_locks').upsert(payload, { onConflict: 'branch_id,slot_start' });
  if (upserted.error) {
    const inserted = await supabase.from('shop_slot_locks').insert(payload);
    if (inserted.error && !/duplicate|unique/i.test(inserted.error.message)) {
      throw new Error(inserted.error.message);
    }
  }
  emitDataChange('bookings');
}

export async function lockBaySlot(input: {
  shopId: string;
  branchId: string;
  slotStartIso: string;
  bayIndex: number;
}): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase unavailable');
  const { error } = await supabase.from('shop_slot_locks').insert({
    shop_id: input.shopId,
    branch_id: input.branchId,
    slot_start: input.slotStartIso,
    bay_index: input.bayIndex,
    blocked_bays: 1,
  });
  if (error && missingBayIndexColumn(error.message)) {
    throw new Error('shop_slot_locks.bay_index is required to block a single bay');
  }
  if (error && !/duplicate|unique/i.test(error.message)) throw new Error(error.message);
  emitDataChange('bookings');
}

export async function unlockSlot(lockId: string): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase unavailable');
  const { error } = await supabase.from('shop_slot_locks').delete().eq('id', lockId);
  if (error) throw new Error(error.message);
  emitDataChange('bookings');
}

function lockOverlapsBlock(lock: SlotLock, blockStartMs: number): boolean {
  const blockEnd = blockStartMs + 30 * 60_000;
  const lockEnd = lock.slotStartMs + 30 * 60_000;
  return lock.slotStartMs < blockEnd && lockEnd > blockStartMs;
}

/** Bay columns the shop closed inside the 30-minute block that starts at `blockStartMs`. */
export function lockedBayIndexesInBlock(locks: SlotLock[], blockStartMs: number, totalBays: number): Set<number> {
  const indexes = new Set<number>();
  let countOnly = 0;
  let allBays = false;
  for (const lock of locks) {
    if (!lockOverlapsBlock(lock, blockStartMs)) continue;
    if (lock.bayIndex != null && lock.bayIndex >= 0 && lock.bayIndex < totalBays) {
      indexes.add(lock.bayIndex);
      continue;
    }
    if (lock.blockedBays == null) {
      allBays = true;
      break;
    }
    countOnly += Math.min(totalBays, lock.blockedBays);
  }
  if (allBays) {
    return new Set(Array.from({ length: totalBays }, (_, index) => index));
  }
  for (let index = totalBays - 1; index >= 0 && countOnly > 0; index -= 1) {
    if (indexes.has(index)) continue;
    indexes.add(index);
    countOnly -= 1;
  }
  return indexes;
}

export function findBaySlotLock(
  locks: SlotLock[],
  slotStartMs: number,
  bayIndex: number,
  totalBays: number,
): SlotLock | undefined {
  const exact = locks.find((lock) => lock.slotStartMs === slotStartMs && lock.bayIndex === bayIndex);
  if (exact) return exact;
  const covering = locks.find(
    (lock) =>
      lock.slotStartMs === slotStartMs &&
      lock.bayIndex == null &&
      (lock.blockedBays == null || lockedBayIndexesInBlock([lock], slotStartMs, totalBays).has(bayIndex)),
  );
  return covering;
}

/** Unlock one bay. Legacy all-bay rows are expanded into the remaining locked bays. */
export async function unlockBaySlot(input: {
  shopId: string;
  branchId: string;
  slotStartIso: string;
  slotStartMs: number;
  bayIndex: number;
  totalBays: number;
  locks: SlotLock[];
}): Promise<void> {
  const covering = findBaySlotLock(input.locks, input.slotStartMs, input.bayIndex, input.totalBays);
  if (!covering) return;
  if (covering.bayIndex === input.bayIndex) {
    await unlockSlot(covering.id);
    return;
  }
  const remaining = [...lockedBayIndexesInBlock([covering], input.slotStartMs, input.totalBays)].filter(
    (index) => index !== input.bayIndex,
  );
  await unlockSlot(covering.id);
  for (const bayIndex of remaining) {
    await lockBaySlot({
      shopId: input.shopId,
      branchId: input.branchId,
      slotStartIso: input.slotStartIso,
      bayIndex,
    });
  }
}

/** Bays the shop closed inside the 30-minute block that starts at `blockStartMs`. */
export function lockedBaysInBlock(locks: SlotLock[], blockStartMs: number, totalBays: number): number {
  return Math.min(lockedBayIndexesInBlock(locks, blockStartMs, totalBays).size, totalBays);
}
