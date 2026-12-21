import type { ShopType } from '@/lib/booking/types';
import { refreshCatalog } from '@/lib/booking/catalogRepository';
import { emitDataChange } from '@/lib/data/dataChanges';
import { getSupabase } from '@/lib/supabase/client';

export type PendingOwnerRequest = {
  userId: string;
  email: string;
  fullName?: string;
  phone?: string;
  shopId: string;
  shopName: string;
  shopNameAr: string;
  shopType: ShopType;
  areaId: string;
  address: string;
  phoneShop: string;
  createdAt: string;
};

export type ActiveMerchant = {
  userId: string;
  email: string;
  fullName?: string;
  shopId: string;
  shopName: string;
  shopType: ShopType;
  branchCount: number;
  isPremium: boolean;
  createdAt: string;
};

export type MerchantLedgerRow = {
  shopId: string;
  shopName: string;
  shopType: ShopType;
  ownerEmail: string;
  isPremium: boolean;
  completedBookings: number;
  grossRevenueEgp: number;
  outstandingFeeEgp: number;
  outstandingPenaltyCollectionsEgp: number;
  totalOutstandingEgp: number;
  lastSettledAt: string;
};

export type PendingPenaltyDispute = {
  bookingId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  shopId: string;
  shopName: string;
  branchName: string;
  serviceName: string;
  scheduledAt: string;
  penaltyFee: number;
  disputeReason: string;
  disputeCreatedAt: string;
};

export type ModerationItemKind = 'post' | 'comment' | 'review';

export type ModerationQueueItem = {
  id: string;
  targetId?: string;
  kind: ModerationItemKind;
  title: string;
  body: string;
  authorLabel: string;
  shopId?: string;
  shopName?: string;
  createdAt: string;
  reportCount?: number;
};

export type PlatformStats = {
  grossMerchandiseValueEgp: number;
  platformNetRevenueEgp: number;
  activeShopsCount: number;
  completedBookingsCount: number;
};

const PLATFORM_FEE_RATE = 0.15;

function bookingPlatformFee(servicePrice: number, platformFee: number, bookingType?: string | null): number {
  const stored = Number(platformFee ?? 0);
  if (bookingType === 'walk_in') return Math.max(0, stored);
  if (stored > 0) return stored;
  const gross = Number(servicePrice ?? 0);
  return Math.round(gross * PLATFORM_FEE_RATE * 100) / 100;
}

export async function listPendingOwnerRequests(): Promise<PendingOwnerRequest[]> {
  const supabase = getSupabase();
  if (!supabase) return [];

  const { data: users, error } = await supabase
    .from('users')
    .select('id, email, full_name, phone, shop_id, created_at')
    .eq('role', 'pending_owner')
    .order('created_at', { ascending: false });

  if (error || !users?.length) return [];

  const shopIds = [...new Set(users.map((u) => u.shop_id).filter(Boolean))] as string[];
  const { data: shops } = await supabase.from('shops').select('*').in('id', shopIds);
  const shopMap = new Map((shops ?? []).map((s) => [s.id, s]));

  const results: PendingOwnerRequest[] = [];
  for (const user of users) {
    const shop = user.shop_id ? shopMap.get(user.shop_id) : undefined;
    if (!shop) continue;
    results.push({
      userId: user.id,
      email: user.email,
      fullName: user.full_name ?? undefined,
      phone: user.phone ?? undefined,
      shopId: shop.id,
      shopName: shop.name,
      shopNameAr: shop.name_ar,
      shopType: shop.type as ShopType,
      areaId: shop.area_id,
      address: shop.address,
      phoneShop: shop.phone,
      createdAt: user.created_at,
    });
  }
  return results;
}

export async function listActiveMerchants(): Promise<ActiveMerchant[]> {
  const supabase = getSupabase();
  if (!supabase) return [];

  const { data: users, error } = await supabase
    .from('users')
    .select('id, email, full_name, shop_id, created_at')
    .eq('role', 'owner')
    .eq('is_active', true)
    .not('shop_id', 'is', null)
    .order('created_at', { ascending: false });

  if (error || !users?.length) return [];

  const shopIds = [...new Set(users.map((u) => u.shop_id).filter(Boolean))] as string[];
  const [{ data: shops }, { data: branches }] = await Promise.all([
    supabase.from('shops').select('id, name, type, is_active, is_premium').in('id', shopIds),
    supabase.from('shop_branches').select('shop_id').in('shop_id', shopIds).eq('is_active', true),
  ]);

  const shopMap = new Map((shops ?? []).map((s) => [s.id, s]));
  const branchCounts = new Map<string, number>();
  for (const row of branches ?? []) {
    branchCounts.set(row.shop_id, (branchCounts.get(row.shop_id) ?? 0) + 1);
  }

  const results: ActiveMerchant[] = [];
  for (const user of users) {
    const shop = user.shop_id ? shopMap.get(user.shop_id) : undefined;
    if (!shop?.is_active) continue;
    results.push({
      userId: user.id,
      email: user.email,
      fullName: user.full_name ?? undefined,
      shopId: shop.id,
      shopName: shop.name,
      shopType: shop.type as ShopType,
      branchCount: branchCounts.get(shop.id) ?? 0,
      isPremium: shop.is_premium === true,
      createdAt: user.created_at,
    });
  }
  return results;
}

export async function fetchMerchantLedger(): Promise<MerchantLedgerRow[]> {
  const supabase = getSupabase();
  if (!supabase) return [];

  const [
    { data: shops, error: shopsError },
    { data: bookings, error: bookingsError },
    { data: penaltyCollections, error: collectionsError },
  ] = await Promise.all([
    supabase
      .from('shops')
      .select('id, name, type, owner_email, is_premium, platform_fee_last_settled_at')
      .eq('is_active', true)
      .order('name'),
    supabase
      .from('bookings')
      .select('shop_id, status, service_price_egp, platform_fee_egp, scheduled_at, booking_type')
      .eq('status', 'done'),
    supabase
      .from('penalty_collections')
      .select('collecting_shop_id, amount, platform_settled_at')
      .is('platform_settled_at', null),
  ]);

  if (shopsError || !shops?.length) return [];

  const bookingRows = bookingsError ? [] : bookings ?? [];

  return shops.map((shop) => {
    const settledAt = shop.platform_fee_last_settled_at ?? '1970-01-01T00:00:00Z';
    const settledMs = new Date(settledAt).getTime();
    const shopDone = bookingRows.filter((row) => {
      if (row.shop_id !== shop.id) return false;
      const when = new Date(row.scheduled_at).getTime();
      return !Number.isNaN(when) && when > settledMs;
    });

    const grossRevenueEgp = shopDone.reduce((sum, row) => sum + Number(row.service_price_egp ?? 0), 0);
    const outstandingFeeEgp = shopDone.reduce(
      (sum, row) =>
        sum +
        bookingPlatformFee(
          Number(row.service_price_egp ?? 0),
          Number(row.platform_fee_egp ?? 0),
          row.booking_type,
        ),
      0,
    );
    const outstandingPenaltyCollectionsEgp = (collectionsError ? [] : penaltyCollections ?? [])
      .filter((row) => row.collecting_shop_id === shop.id)
      .reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
    const roundedPlatformFee = Math.round(outstandingFeeEgp * 100) / 100;
    const roundedPenaltyCollections = Math.round(outstandingPenaltyCollectionsEgp * 100) / 100;

    return {
      shopId: shop.id,
      shopName: shop.name,
      shopType: shop.type as ShopType,
      ownerEmail: shop.owner_email,
      isPremium: shop.is_premium === true,
      completedBookings: shopDone.length,
      grossRevenueEgp: Math.round(grossRevenueEgp * 100) / 100,
      outstandingFeeEgp: roundedPlatformFee,
      outstandingPenaltyCollectionsEgp: roundedPenaltyCollections,
      totalOutstandingEgp: Math.round((roundedPlatformFee + roundedPenaltyCollections) * 100) / 100,
      lastSettledAt: settledAt,
    };
  });
}

export async function listPendingPenaltyDisputes(): Promise<PendingPenaltyDispute[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('list_pending_penalty_disputes');
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    bookingId: String(row.booking_id),
    customerId: String(row.customer_id),
    customerName: String(row.customer_name ?? ''),
    customerPhone: String(row.customer_phone ?? ''),
    shopId: String(row.shop_id),
    shopName: String(row.shop_name ?? ''),
    branchName: String(row.branch_name ?? ''),
    serviceName: String(row.service_name ?? ''),
    scheduledAt: String(row.scheduled_at),
    penaltyFee: Number(row.penalty_fee ?? 0),
    disputeReason: String(row.dispute_reason ?? ''),
    disputeCreatedAt: String(row.dispute_created_at),
  }));
}

export async function resolvePenaltyDispute(
  bookingId: string,
  action: 'waive' | 'reject',
): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await supabase.rpc('resolve_penalty_dispute', {
    p_booking_id: bookingId,
    p_action: action,
  });
  if (error) throw new Error(error.message);
  emitDataChange('admin', 'bookings');
}

export async function listModerationQueue(): Promise<ModerationQueueItem[]> {
  const supabase = getSupabase();
  if (!supabase) return [];

  const [feedRes, reviewsRes, shopsRes] = await Promise.all([
    supabase.rpc('list_community_moderation'),
    supabase
      .from('shop_reviews')
      .select('id, shop_id, customer_name, body, rating, created_at')
      .eq('reported', true)
      .order('created_at', { ascending: false }),
    supabase.from('shops').select('id, name'),
  ]);

  const shopNames = new Map((shopsRes.data ?? []).map((row) => [row.id, row.name]));
  const items: ModerationQueueItem[] = [];
  const seenFeed = new Set<string>();

  for (const row of (feedRes.data ?? []) as Array<{
    id: string;
    kind: 'post' | 'comment';
    target_id: string;
    title: string;
    body: string;
    author_label: string;
    created_at: string;
    report_count: number;
  }>) {
    const key = `${row.kind}:${row.target_id}`;
    seenFeed.add(key);
    items.push({
      id: row.id,
      targetId: row.target_id,
      kind: row.kind,
      title: row.title || (row.kind === 'comment' ? 'Comment' : 'Post'),
      body: row.body,
      authorLabel: row.author_label,
      createdAt: row.created_at,
      reportCount: row.report_count,
    });
  }

  if (feedRes.error) {
    const [postsRes, commentsRes] = await Promise.all([
      supabase
        .from('posts')
        .select('id, title, content, user_id, created_at')
        .eq('reported', true)
        .order('created_at', { ascending: false }),
      supabase
        .from('comments')
        .select('id, post_id, content, user_id, created_at')
        .eq('reported', true)
        .order('created_at', { ascending: false }),
    ]);

    for (const row of postsRes.data ?? []) {
      const key = `post:${row.id}`;
      if (seenFeed.has(key)) continue;
      items.push({
        id: row.id,
        targetId: row.id,
        kind: 'post',
        title: row.title,
        body: row.content,
        authorLabel: row.user_id,
        createdAt: row.created_at,
      });
    }

    for (const row of commentsRes.data ?? []) {
      const key = `comment:${row.id}`;
      if (seenFeed.has(key)) continue;
      items.push({
        id: row.id,
        targetId: row.id,
        kind: 'comment',
        title: `Comment on post ${row.post_id}`,
        body: row.content,
        authorLabel: row.user_id,
        createdAt: row.created_at,
      });
    }
  }

  for (const row of reviewsRes.data ?? []) {
    items.push({
      id: row.id,
      targetId: row.id,
      kind: 'review',
      title: `${'★'.repeat(row.rating)} ${row.customer_name}`,
      body: row.body,
      authorLabel: row.customer_name,
      shopId: row.shop_id,
      shopName: shopNames.get(row.shop_id),
      createdAt: row.created_at,
    });
  }

  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function toggleShopPremium(shopId: string, isPremium: boolean): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await supabase.rpc('admin_toggle_shop_premium', {
    p_shop_id: shopId,
    p_is_premium: isPremium,
  });
  if (error) throw new Error(error.message);
  emitDataChange('admin');
}

export async function settleMerchantPlatformFees(shopId: string): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await supabase.rpc('admin_settle_shop_platform_fees', { p_shop_id: shopId });
  if (error) throw new Error(error.message);
  emitDataChange('admin', 'finance');
}

export async function dismissModerationReport(item: ModerationQueueItem): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase not configured');

  if (item.kind === 'post' || item.kind === 'comment') {
    const { error } = await supabase.rpc('admin_resolve_community_report', {
      p_kind: item.kind,
      p_target_id: item.targetId || item.id,
      p_action: 'dismiss',
    });
    if (error) throw new Error(error.message);
    emitDataChange('admin', 'reviews');
    return;
  }

  const { error } = await supabase
    .from('shop_reviews')
    .update({ reported: false, updated_at: new Date().toISOString() })
    .eq('id', item.id);
  if (error) throw new Error(error.message);
  emitDataChange('admin', 'reviews');
}

export async function deleteModerationContent(item: ModerationQueueItem): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase not configured');

  if (item.kind === 'post' || item.kind === 'comment') {
    const { error } = await supabase.rpc('admin_resolve_community_report', {
      p_kind: item.kind,
      p_target_id: item.targetId || item.id,
      p_action: 'delete',
    });
    if (error) throw new Error(error.message);
    emitDataChange('admin', 'community');
    return;
  }

  const { error } = await supabase.from('shop_reviews').delete().eq('id', item.id);
  if (error) throw new Error(error.message);
  emitDataChange('admin', 'reviews');
}

function finiteAmount(value: unknown): number | null {
  if (value == null || value === '') return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}

function roundEgp(value: number): number {
  const safe = Number.isFinite(value) ? value : 0;
  return Math.round(safe * 100) / 100;
}

/** Customer spend on a completed booking. `total_price` is the stored gross; paid and service price are fallbacks. */
function completedBookingGross(row: {
  total_price?: number | string | null;
  final_amount_paid_egp?: number | string | null;
  service_price_egp?: number | string | null;
}): number {
  return (
    finiteAmount(row.total_price) ??
    finiteAmount(row.final_amount_paid_egp) ??
    finiteAmount(row.service_price_egp) ??
    0
  );
}

export async function fetchPlatformStats(): Promise<PlatformStats> {
  const supabase = getSupabase();
  const empty: PlatformStats = {
    grossMerchandiseValueEgp: 0,
    platformNetRevenueEgp: 0,
    activeShopsCount: 0,
    completedBookingsCount: 0,
  };
  if (!supabase) return empty;

  const [shopsRes, bookingsCountRes, revenueRes] = await Promise.all([
    supabase.from('shops').select('id', { count: 'exact', head: true }).eq('is_active', true),
    supabase.from('bookings').select('id', { count: 'exact', head: true }).eq('status', 'done'),
    supabase
      .from('bookings')
      .select('total_price, final_amount_paid_egp, service_price_egp, platform_fee_egp, booking_type')
      .eq('status', 'done'),
  ]);

  let grossMerchandiseValueEgp = 0;
  let platformNetRevenueEgp = 0;
  for (const row of revenueRes.data ?? []) {
    const gross = completedBookingGross(row);
    grossMerchandiseValueEgp += gross;
    platformNetRevenueEgp += bookingPlatformFee(gross, Number(row.platform_fee_egp ?? 0), row.booking_type);
  }

  return {
    grossMerchandiseValueEgp: roundEgp(grossMerchandiseValueEgp),
    platformNetRevenueEgp: roundEgp(platformNetRevenueEgp),
    activeShopsCount: shopsRes.count ?? 0,
    completedBookingsCount: bookingsCountRes.count ?? 0,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForApprovedShop(
  shopId: string,
  ownerEmail: string,
  retries = 5,
  delayMs = 400,
): Promise<boolean> {
  const supabase = getSupabase();
  if (!supabase) return false;
  const cleanEmail = ownerEmail.trim().toLowerCase();

  for (let attempt = 0; attempt < retries; attempt++) {
    const { data: shop } = await supabase
      .from('shops')
      .select('id, is_active, owner_email')
      .eq('id', shopId)
      .maybeSingle();

    const shopReady =
      shop?.is_active === true && (shop.owner_email ?? '').trim().toLowerCase() === cleanEmail;
    if (shopReady) return true;
    if (attempt < retries - 1) await sleep(delayMs);
  }
  return false;
}

export async function approveShopOwner(userId: string, shopId: string): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase not configured');

  // Get user email from pending request
  const { data: userData } = await supabase
    .from('users')
    .select('email')
    .eq('id', userId)
    .single();

  if (!userData?.email) {
    throw new Error('User email not found');
  }

  // Get current auth session to pass token
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session?.access_token) {
    throw new Error('Not authenticated');
  }

  // Try Edge Function first (for Auth user email confirmation)
  let edgeFunctionSuccess = false;
  try {
    const { data, error } = await supabase.functions.invoke('approve-merchant', {
      body: {
        userId,
        shopId,
        userEmail: userData.email,
      },
      headers: {
        Authorization: `Bearer ${sessionData.session.access_token}`,
      },
    });

    if (!error && data?.success) {
      console.log('[approveShopOwner] Edge Function succeeded');
      edgeFunctionSuccess = true;
    } else {
      console.warn('[approveShopOwner] Edge Function failed or unavailable:', {
        error,
        data,
        message: error?.message || data?.error,
      });
    }
  } catch (edgeError) {
    console.warn('[approveShopOwner] Edge Function invocation failed:', edgeError);
  }

  // FALLBACK: Use direct RPC if Edge Function is not available/deployed
  if (!edgeFunctionSuccess) {
    console.log('[approveShopOwner] Falling back to direct RPC approve_shop_owner');

    const { error: rpcError } = await supabase.rpc('approve_shop_owner', {
      p_target_user_id: userId,
      p_target_shop_id: shopId,
    });

    if (rpcError) {
      console.error('[approveShopOwner] RPC fallback error:', {
        code: rpcError.code,
        message: rpcError.message,
        details: rpcError.details,
        hint: rpcError.hint,
      });
      throw new Error(`Approval failed: ${rpcError.message}`);
    }

    console.log('[approveShopOwner] RPC fallback succeeded');
  }

  const verified = await waitForApprovedShop(shopId, userData.email);
  if (!verified) {
    throw new Error('Shop was approved but is not queryable yet. Try again in a moment.');
  }
  await refreshCatalog();
  emitDataChange('admin');
}

export async function rejectShopOwner(userId: string, shopId: string): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase not configured');

  // Get current auth session to pass token
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session?.access_token) {
    throw new Error('Not authenticated');
  }

  // Try Edge Function first
  let edgeFunctionSuccess = false;
  try {
    const { data, error } = await supabase.functions.invoke('reject-merchant', {
      body: {
        userId,
        shopId,
      },
      headers: {
        Authorization: `Bearer ${sessionData.session.access_token}`,
      },
    });

    if (!error && data?.success) {
      console.log('[rejectShopOwner] Edge Function succeeded');
      edgeFunctionSuccess = true;
      emitDataChange('admin');
      return;
    }

    console.warn('[rejectShopOwner] Edge Function failed or unavailable:', {
      error,
      data,
      message: error?.message || data?.error,
    });
  } catch (edgeError) {
    console.warn('[rejectShopOwner] Edge Function invocation failed:', edgeError);
  }

  // FALLBACK: Use direct RPC if Edge Function is not available/deployed
  if (!edgeFunctionSuccess) {
    console.log('[rejectShopOwner] Falling back to direct RPC reject_shop_owner');

    const { error: rpcError } = await supabase.rpc('reject_shop_owner', {
      p_target_user_id: userId,
      p_target_shop_id: shopId,
    });

    if (rpcError) {
      console.error('[rejectShopOwner] RPC fallback error:', {
        code: rpcError.code,
        message: rpcError.message,
        details: rpcError.details,
        hint: rpcError.hint,
      });
      throw new Error(`Rejection failed: ${rpcError.message}`);
    }

    console.log('[rejectShopOwner] RPC fallback succeeded');
  }
  emitDataChange('admin');
}

export async function deleteMerchant(shopId: string): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase not configured');

  // Delete shop branches first
  const { error: branchError } = await supabase
    .from('shop_branches')
    .delete()
    .eq('shop_id', shopId);

  if (branchError) {
    console.error('[deleteMerchant] Failed to delete branches:', branchError);
    throw new Error('Failed to delete shop branches');
  }

  // Delete products if any (for store types)
  const { error: productsError } = await supabase
    .from('products')
    .delete()
    .eq('shop_id', shopId);

  // Ignore if products table doesn't have shop_id or no products exist
  if (productsError && !productsError.message.includes('column')) {
    console.error('[deleteMerchant] Failed to delete products:', productsError);
  }

  // Delete store orders if any
  const { error: ordersError } = await supabase
    .from('store_orders')
    .delete()
    .eq('shop_id', shopId);

  if (ordersError && !ordersError.message.includes('column')) {
    console.error('[deleteMerchant] Failed to delete orders:', ordersError);
  }

  // Finally, delete the shop itself
  const { error: shopError } = await supabase
    .from('shops')
    .delete()
    .eq('id', shopId);

  if (shopError) {
    console.error('[deleteMerchant] Failed to delete shop:', shopError);
    throw new Error('Failed to delete shop');
  }

  // Update user record to remove shop association and revert to customer
  const { error: userError } = await supabase
    .from('users')
    .update({
      role: 'customer',
      shop_id: null,
      updated_at: new Date().toISOString(),
    })
    .eq('shop_id', shopId);

  if (userError) {
    console.error('[deleteMerchant] Failed to update user:', userError);
    // Don't throw - shop is already deleted
  }
  emitDataChange('admin');
}
