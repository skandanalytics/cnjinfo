// Wave B: Client Storage Governance & Session Architecture
// - Enforces strict separation between tab-scoped sessionStorage (business/session/cart/admin auth)
//   and localStorage (UI prefs, customer phone, and 4-hour expiring Active Order Reference only).
// - Never calls localStorage.clear().

export const ACTIVE_ORDER_REF_KEY = 'foodie_active_order_ref';
export const ACTIVE_ORDER_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

const PROHIBITED_LOCAL_EXACT_KEYS = [
  // Admin / Employee business & auth data (must live in sessionStorage only)
  'foodie_auth_admin',
  'foodie_staff_access',
  'foodie_staff_refresh',
  'foodie_token_admin',
  'foodie_admin_selected_branch',
  'foodie_cached_branches',
  'foodie_branch_statuses',
  'foodie_local_order_overrides_v1',
  // Customer tab-scoped session/branch/table/cart keys (must live in sessionStorage only)
  'foodie_public_branch',
  'foodie_branch_id',
  'foodie_branch_name',
  'foodie_branch_source',
  'foodie_table_qr',
  'foodie_table',
  'foodie_selected_table',
  'foodie_last_dine_in_table',
  'foodie_table_number',
  'foodie_table_status',
  'foodie_table_session_owner',
  'foodie_table_occupied_by_other',
  'foodie_guest_token',
  'foodie_order_type',
  'foodie_cart',
  'foodie_guest_cart',
  'foodie_guest_cart_temp',
  'foodie_guest_cart_unmerged',
  'foodie_cached_server_cart',
  // Legacy local order history caches (backend is source of truth)
  'foodie_all_placed_orders',
  'foodie_order_status_overrides',
  'foodie_order_status_timestamps',
  'foodie_order_payments',
  'foodie_guest_order_ids',
  'foodie_last_placed_order',
];

const PROHIBITED_LOCAL_PREFIXES = [
  'foodie_saved_order_',
  'foodie_order_table_',
  'foodie_pos_draft_',
  'foodie_cart_user_',
];

function isSameLocalDay(tsA, tsB) {
  const a = new Date(tsA);
  const b = new Date(tsB);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * Stores Active Order Reference in localStorage with a 4-hour expiry and same-day bound.
 */
export function setActiveOrderRef({ orderId, orderToken = '', branchId = null } = {}) {
  if (typeof window === 'undefined' || !orderId) return null;
  const now = Date.now();
  const payload = {
    orderId: String(orderId),
    orderToken: orderToken ? String(orderToken) : '',
    branchId: branchId ? String(branchId) : null,
    createdAt: now,
    expiresAt: now + ACTIVE_ORDER_TTL_MS,
  };
  try {
    localStorage.setItem(ACTIVE_ORDER_REF_KEY, JSON.stringify(payload));
  } catch {}
  return payload;
}

/**
 * Returns valid non-expired, same-day Active Order Reference, or null (auto-cleaning expired refs).
 */
export function getActiveOrderRef() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(ACTIVE_ORDER_REF_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const now = Date.now();
    if (
      !parsed ||
      !parsed.orderId ||
      !parsed.expiresAt ||
      now > Number(parsed.expiresAt) ||
      (parsed.createdAt && !isSameLocalDay(Number(parsed.createdAt), now))
    ) {
      localStorage.removeItem(ACTIVE_ORDER_REF_KEY);
      return null;
    }
    return parsed;
  } catch {
    try { localStorage.removeItem(ACTIVE_ORDER_REF_KEY); } catch {}
    return null;
  }
}

export function clearActiveOrderRef() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(ACTIVE_ORDER_REF_KEY);
  } catch {}
}

/**
 * Purges prohibited/stale localStorage keys on App Startup without calling localStorage.clear().
 * Preserves UI preferences, customer phone, valid auth, and non-expired Active Order Reference.
 */
export function enforceStorageGovernance() {
  if (typeof window === 'undefined') return { removedKeys: [] };
  const removedKeys = [];

  for (const key of PROHIBITED_LOCAL_EXACT_KEYS) {
    try {
      if (localStorage.getItem(key) !== null) {
        localStorage.removeItem(key);
        removedKeys.push(key);
      }
    } catch {}
  }

  try {
    const allKeys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k) allKeys.push(k);
    }
    for (const k of allKeys) {
      if (PROHIBITED_LOCAL_PREFIXES.some((prefix) => k.startsWith(prefix))) {
        localStorage.removeItem(k);
        removedKeys.push(k);
      }
    }
  } catch {}

  // Validate active order ref TTL / same-day expiry
  getActiveOrderRef();

  return { removedKeys };
}

/**
 * Checks whether a cross-tab sync event timestamp is fresh (within 15s) to prevent stale replay.
 */
export function isFreshSyncEvent(tsValue, maxAgeMs = 15000) {
  const ts = Number(tsValue);
  if (!Number.isFinite(ts) || ts <= 0) return false;
  const age = Date.now() - ts;
  return age >= -5000 && age <= maxAgeMs;
}
