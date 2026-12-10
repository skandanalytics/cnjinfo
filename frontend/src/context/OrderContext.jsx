import React, { createContext, useState, useEffect, useRef, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import { orderService } from '../services/orderService';
import { notificationService } from '../services/notificationService';
import { startOrderEvents } from '../services/orderEventsSocket';
import { isFreshSyncEvent } from '../utils/storageGovernance';
import { useAuth } from '../hooks/useAuth';
import { getActiveBranchId } from '../services/branchResolution';

export const OrderContext = createContext();

function uniqueById(rows) {
  const byId = new Map();
  (rows || []).forEach((row) => {
    const id = String(row?.id ?? row?.order_id ?? '');
    if (id) byId.set(id, row);
  });
  return Array.from(byId.values());
}

export const OrderProvider = ({ children }) => {
  const { user, isAuthenticated } = useAuth();
  const location = useLocation();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const isFetchingRef = useRef(false);
  const pendingFetchRef = useRef(false);
  const pendingStatusIds = useRef(new Set());

  const staffHasSession = () => {
    if (typeof window === 'undefined') return false;
    return Boolean(
      sessionStorage.getItem('foodie_staff_access') ||
      sessionStorage.getItem('foodie_token_admin')
    );
  };

  const lastFetchTimeRef = useRef(0);
  const lastFetchParamsRef = useRef('');
  const fetchSeqRef = useRef(0);

  const loadStaffOrders = useCallback(async (showLoading = false, forceBypassCache = false) => {
    if (!staffHasSession()) {
      setLoading(false);
      return;
    }
    if (isFetchingRef.current) {
      pendingFetchRef.current = true;
      return;
    }

    let currentBranch = null;
    try {
      currentBranch = typeof getActiveBranchId === 'function' ? getActiveBranchId() : null;
    } catch {
      currentBranch = null;
    }
    const fetchKey = `${currentBranch || 'ALL'}_${user?.id || ''}`;
    const now = Date.now();
    // In-flight & rapid duplicate protection: if identical branch/user fetched in last 600ms without explicit showLoading or force, skip
    if (!showLoading && !forceBypassCache && fetchKey === lastFetchParamsRef.current && (now - lastFetchTimeRef.current < 600)) {
      setLoading(false);
      return;
    }

    const reqSeq = ++fetchSeqRef.current;
    isFetchingRef.current = true;
    lastFetchParamsRef.current = fetchKey;
    lastFetchTimeRef.current = now;
    if (showLoading) setLoading(true);
    try {
      const { listOrdersForUi } = await import('../services/adminApi');
      let currentUser = user;
      if (!currentUser?.id) {
        try {
          const stored = localStorage.getItem('foodie_auth_admin') || sessionStorage.getItem('foodie_auth_admin');
          if (stored) currentUser = JSON.parse(stored);
        } catch {}
      }
      const isChef = currentUser?.backendRole === 'CHEF' || /chef|cook/i.test(currentUser?.jobTitle || '') || /kitchen/i.test(currentUser?.department || '');
      const isEmployee = !isChef && (currentUser?.role === 'employee' || ['STAFF', 'CASHIER'].includes(currentUser?.backendRole || currentUser?.role));
      const data = await listOrdersForUi({
        ...(isEmployee ? { mine: true } : {}),
        branchId: currentBranch || undefined,
        force: showLoading || forceBypassCache
      });
      if (reqSeq !== fetchSeqRef.current) return;
      let list = Array.isArray(data) ? data : [];
      if (isEmployee && currentUser?.id) {
        list = list.filter(o => {
          const placedId = String(o.placedById || o.placed_by_id || o.placedBy?.id || o.placed_by?.id || o.employeeId || '');
          return placedId === String(currentUser.id);
        });
      }
      setOrders(uniqueById(list));
    } catch (e) {
      console.error('fetchOrders error:', e);
    } finally {
      setLoading(false);
      isFetchingRef.current = false;
      if (pendingFetchRef.current) {
        pendingFetchRef.current = false;
        loadStaffOrders(false);
      }
    }
  }, [user?.id, user?.role, user?.name, user?.username]);

  const fetchOrders = async (userIdOrShowLoading, maybeShowLoading) => {
    let showLoading = true;
    if (typeof userIdOrShowLoading === 'boolean') {
      showLoading = userIdOrShowLoading;
    } else if (typeof maybeShowLoading === 'boolean') {
      showLoading = maybeShowLoading;
    }
    if (staffHasSession()) {
      try {
        await loadStaffOrders(showLoading);
      } finally {
        setLoading(false);
      }
      return;
    }
    if (showLoading) setLoading(true);
    try {
      const data = await orderService.getOrders(userIdOrShowLoading, true);
      if (Array.isArray(data)) setOrders(uniqueById(data));
    } catch (e) {
      console.error('fetchOrders error:', e);
    } finally {
      setLoading(false);
    }
  };

  const fetchOrdersSilently = async () => {
    await loadStaffOrders(false);
  };

  const loadStaffOrdersRef = useRef(loadStaffOrders);
  loadStaffOrdersRef.current = loadStaffOrders;

  useEffect(() => {
    if (!staffHasSession()) {
      setLoading(false);
      return undefined;
    }
    loadStaffOrders(true);
    let debounceTimer = null;
    const handleOrdersUpdated = () => {
      if (!staffHasSession()) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        loadStaffOrdersRef.current(false, true);
      }, 300);
    };
    const handleStorage = (e) => {
      if (e.key === 'foodie_orders_sync_trigger' || e.key === 'foodie_data_sync') {
        try {
          const raw = e.newValue;
          let ts = Number(raw);
          if (!Number.isFinite(ts) && raw && raw.startsWith('{')) {
            ts = Number(JSON.parse(raw)?.t);
          }
          if (!isFreshSyncEvent(ts)) return;
        } catch {
          return;
        }
        handleOrdersUpdated();
      }
    };
    window.addEventListener('foodie_orders_updated', handleOrdersUpdated);
    window.addEventListener('foodie_branch_selected', handleOrdersUpdated);
    window.addEventListener('foodie_data_sync_refetch', handleOrdersUpdated);
    window.addEventListener('storage', handleStorage);
    const handleLogout = () => setOrders([]);
    window.addEventListener('foodie_logout', handleLogout);
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      window.removeEventListener('foodie_orders_updated', handleOrdersUpdated);
      window.removeEventListener('foodie_branch_selected', handleOrdersUpdated);
      window.removeEventListener('foodie_data_sync_refetch', handleOrdersUpdated);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('foodie_logout', handleLogout);
    };
  }, [isAuthenticated, user?.id, loadStaffOrders]);

  const lastStaffPathRef = useRef('');
  useEffect(() => {
    const path = location.pathname || '';
    if (!staffHasSession()) return undefined;
    const isStaffPath = path.includes('/kitchen') || path.includes('/orders') || path.includes('/pos');
    if (isStaffPath && path !== lastStaffPathRef.current) {
      lastStaffPathRef.current = path;
      loadStaffOrders(false);
    }
  }, [location.pathname, loadStaffOrders]);

  useEffect(() => {
    if (!staffHasSession() && !sessionStorage.getItem('foodie_token_customer') && !localStorage.getItem('foodie_token_customer')) {
      return undefined;
    }
    try {
      return startOrderEvents((type) => {
        if (type === 'open' && staffHasSession()) {
          try {
            loadStaffOrdersRef.current(false).catch((err) => {
              console.warn('Socket order refresh error (handled):', err);
            });
          } catch (err) {
            console.warn('Socket trigger error (handled):', err);
          }
        }
      });
    } catch (err) {
      console.warn('Failed to start order events socket:', err);
      return undefined;
    }
  }, [isAuthenticated, user?.id]);

  // Background polling to ensure latest persisted DB state across all operational workflows
  useEffect(() => {
    if (!staffHasSession()) return undefined;
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        loadStaffOrdersRef.current(false).catch(() => {});
      }
    }, 6000);
    const handleFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        loadStaffOrdersRef.current(false).catch(() => {});
      }
    };
    window.addEventListener('focus', handleFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
    };
  }, [loadStaffOrders]);

  const updateStatus = async (id, status, reason) => {
    const key = String(id);
    if (pendingStatusIds.current.has(key)) {
      throw new Error('This order is already being updated.');
    }
    pendingStatusIds.current.add(key);
    fetchSeqRef.current += 1;
    try {
      const updated = await orderService.updateOrderStatus(id, status, reason);
      fetchSeqRef.current += 1;
      if (updated) {
        setOrders((prevOrders) => uniqueById(prevOrders.map((o) => (
          String(o.id) === key ? { ...o, ...updated } : o
        ))));
      }
      const upperStatus = String(status || '').toUpperCase().trim();
      if (['PREPARING', 'READY', 'SERVING', 'SERVED', 'COMPLETED', 'CANCELLED'].includes(upperStatus)) {
        const targetOrd = updated || (orders || []).find((o) => String(o.id) === key);
        const isTakeaway = targetOrd?.orderType === 'Takeaway' || targetOrd?.table === 'Takeaway'
          || String(targetOrd?.table).toLowerCase() === 'takeaway';
        const displayNum = targetOrd?.display_order_number || targetOrd?.orderNumber || id;
        const bId = targetOrd?.branchId || targetOrd?.branch;
        const totalAmt = targetOrd?.combined_total ?? targetOrd?.total ?? targetOrd?.total_amount ?? null;
        notificationService.syncOrderNotificationStatus(id, upperStatus, displayNum, isTakeaway, bId, totalAmt);
      }
      window.dispatchEvent(new CustomEvent('foodie_orders_updated', { detail: { orderId: id, status } }));
      window.dispatchEvent(new CustomEvent('foodie_tables_updated', { detail: { orderId: id } }));
      try { localStorage.setItem('foodie_orders_sync_trigger', String(Date.now())); } catch { /* other tabs */ }
      return updated;
    } catch (e) {
      await loadStaffOrders(false);
      throw e;
    } finally {
      pendingStatusIds.current.delete(key);
    }
  };

  return (
    <OrderContext.Provider value={{ orders, setOrders, loading, fetchOrders, updateStatus }}>
      {children}
    </OrderContext.Provider>
  );
};
export default OrderContext;
