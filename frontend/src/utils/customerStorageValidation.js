import api from '../services/api';
import { getActiveOrderRef, clearActiveOrderRef } from './storageGovernance';

const BRANCH_KEYS = [
  'foodie_public_branch',
  'foodie_branch_id',
  'foodie_branch_name',
  'foodie_branch_source',
];

const TABLE_KEYS = [
  'foodie_table',
  'foodie_selected_table',
  'foodie_last_dine_in_table',
  'foodie_table_number',
  'foodie_table_status',
  'foodie_table_session_owner',
  'foodie_table_occupied_by_other',
  'foodie_table_qr',
];

const CART_AND_GUEST_KEYS = [
  'foodie_guest_token',
  'foodie_cart',
  'foodie_guest_cart',
  'foodie_guest_cart_temp',
  'foodie_guest_cart_unmerged',
  'foodie_cached_server_cart',
];

function removeKeys(keys) {
  for (const key of keys) {
    try { localStorage.removeItem(key); } catch {}
    try { sessionStorage.removeItem(key); } catch {}
  }
}

function getStoredValue(key) {
  try {
    return sessionStorage.getItem(key) || localStorage.getItem(key) || null;
  } catch {
    return null;
  }
}

function extractStoredTableId() {
  const direct = getStoredValue('foodie_selected_table') || getStoredValue('foodie_last_dine_in_table');
  if (direct && /^\d+$/.test(String(direct).trim())) {
    return String(direct).trim();
  }
  const rawTable = getStoredValue('foodie_table');
  if (rawTable) {
    try {
      const parsed = JSON.parse(rawTable);
      if (parsed && !parsed.isTakeaway && String(parsed.tableNumber || parsed.number || '').toLowerCase() !== 'takeaway') {
        const id = parsed.tableId || parsed.id;
        if (id && /^\d+$/.test(String(id).trim())) {
          return String(id).trim();
        }
      }
    } catch {}
  }
  return null;
}

let validationPromise = null;

/**
 * Validates persisted customer localStorage/sessionStorage entries on App Load:
 * - Branch exists and is active
 * - Selected/remembered table exists in that branch
 * - Guest session token is valid
 * Clears ONLY stale/invalid entries without ever calling localStorage.clear()
 * or disturbing valid customer sessions.
 */
export async function validateCustomerStorage({ force = false } = {}) {
  if (typeof window === 'undefined') return { valid: true, cleared: [] };
  if (validationPromise && !force) return validationPromise;

  validationPromise = (async () => {
    const cleared = [];
    const savedBranch = getStoredValue('foodie_public_branch') || getStoredValue('foodie_branch_id');
    const savedQr = getStoredValue('foodie_table_qr');
    const savedTableId = extractStoredTableId();
    const savedGuestToken = getStoredValue('foodie_guest_token');

    // Nothing customer-related persisted -> nothing to validate
    if (!savedBranch && !savedQr && !savedTableId && !savedGuestToken) {
      return { valid: true, cleared };
    }

    // 1. Validate Branch Exists
    let activeBranchId = savedBranch;
    if (savedBranch) {
      try {
        const res = await api.get('/public/branches/');
        const rows = Array.isArray(res.data) ? res.data : (res.data?.results || []);
        if (rows.length > 0) {
          const matched = rows.find((b) => String(b.id) === String(savedBranch) && b.is_active !== false);
          if (!matched) {
            removeKeys([...BRANCH_KEYS, ...TABLE_KEYS, ...CART_AND_GUEST_KEYS, 'foodie_order_type']);
            cleared.push('branch', 'table', 'guest_session', 'cart');
            window.dispatchEvent(new CustomEvent('foodie_customer_storage_cleaned', { detail: { cleared } }));
            return { valid: false, cleared };
          }
          if (matched.name) {
            try {
              localStorage.setItem('foodie_branch_name', matched.name);
              sessionStorage.setItem('foodie_branch_name', matched.name);
            } catch {}
          }
          activeBranchId = String(matched.id);
        }
      } catch {
        // Network error: do not destroy valid offline/cached session
        return { valid: true, cleared };
      }
    }

    // 2. Validate Table / QR Exists in Branch
    if (savedQr) {
      try {
        const qrRes = await api.get(`/public/qr/${encodeURIComponent(savedQr)}/`);
        const qrBranchId = qrRes.data?.branch?.id ? String(qrRes.data.branch.id) : null;
        const qrTableId = qrRes.data?.table?.id ? String(qrRes.data.table.id) : null;
        if (!qrBranchId || !qrTableId || (activeBranchId && qrBranchId !== activeBranchId)) {
          removeKeys(TABLE_KEYS);
          if (getStoredValue('foodie_order_type') === 'DINE_IN') {
            removeKeys(['foodie_order_type']);
          }
          cleared.push('table');
        }
      } catch (err) {
        const status = err?.response?.status;
        if (status === 404 || status === 400 || status === 410) {
          removeKeys(TABLE_KEYS);
          if (getStoredValue('foodie_order_type') === 'DINE_IN') {
            removeKeys(['foodie_order_type']);
          }
          cleared.push('table');
        }
      }
    } else if (savedTableId && activeBranchId) {
      try {
        const tblRes = await api.get(`/public/branches/${encodeURIComponent(activeBranchId)}/tables/`);
        const tblRows = Array.isArray(tblRes.data) ? tblRes.data : (tblRes.data?.results || []);
        const tableExists = tblRows.some((t) => String(t.id) === String(savedTableId) && t.is_active !== false);
        if (!tableExists) {
          removeKeys(TABLE_KEYS);
          if (getStoredValue('foodie_order_type') === 'DINE_IN') {
            removeKeys(['foodie_order_type']);
          }
          cleared.push('table');
        }
      } catch {
        // Leave intact on transient network failure
      }
    }

    // 3. Validate Guest Session Token
    if (savedGuestToken && activeBranchId) {
      try {
        await api.get(`/cart/?branch=${encodeURIComponent(activeBranchId)}`, {
          headers: { 'X-Guest-Token': savedGuestToken },
        });
      } catch (err) {
        const status = err?.response?.status;
        if (status === 401 || status === 403 || status === 404) {
          removeKeys(['foodie_guest_token', 'foodie_cached_server_cart']);
          cleared.push('guest_session');
        }
      }
    }

    // 4. Validate Active Order Reference (4h expiry + backend existence + not completed/cancelled)
    const activeRef = getActiveOrderRef();
    if (activeRef?.orderId) {
      try {
        const ordRes = await api.get(`/public/orders/${encodeURIComponent(activeRef.orderId)}/`, {
          params: activeRef.orderToken ? { token: activeRef.orderToken } : undefined,
        });
        const st = String(ordRes.data?.status || '').toUpperCase();
        if (['COMPLETED', 'CANCELLED', 'DELIVERED', 'DONE', 'SETTLED'].includes(st)) {
          clearActiveOrderRef();
          cleared.push('active_order');
        }
      } catch (err) {
        const status = err?.response?.status;
        if (status === 404 || status === 403 || status === 401 || status === 410) {
          clearActiveOrderRef();
          cleared.push('active_order');
        }
      }
    }

    if (cleared.length > 0) {
      window.dispatchEvent(new CustomEvent('foodie_customer_storage_cleaned', { detail: { cleared } }));
    }
    return { valid: cleared.length === 0, cleared };
  })();

  return validationPromise;
}

export function resetCustomerStorageValidationCache() {
  validationPromise = null;
}
