import React, { useContext, useState, useEffect, useRef } from 'react';
import AdminLayout from '../../components/layout/AdminLayout';
import PageHeader from '../../components/layout/PageHeader';
import { OrderContext } from '../../context/OrderContext';
import { AuthContext } from '../../context/AuthContext';
import { branchService } from '../../services/branchService';
import Loader from '../../components/common/Loader';
import EmptyState from '../../components/common/EmptyState';
import Button from '../../components/common/Button';
import { FiUser, FiShoppingBag, FiCoffee, FiClock, FiFileText, FiCheck, FiRefreshCw, FiChevronLeft } from 'react-icons/fi';
import EBillModal from '../../components/orders/EBillModal';
import OrderRejectionModal from '../../components/orders/OrderRejectionModal';
import Toast from '../../components/common/Toast';
import { tableService } from '../../services/tableService';
import { formatOrderDisplayNumber } from '../../utils/orderNumber';
import { useBranch } from '../../context/BranchContext';

export const Kitchen = () => {
  const { orders, loading, updateStatus, fetchOrders } = useContext(OrderContext);
  const { user } = useContext(AuthContext);
  const [updatingId, setUpdatingId] = useState(null);
  const [updatingAction, setUpdatingAction] = useState(null);
  const updatingIdRef = useRef(null);
  const [actionError, setActionError] = useState('');
  const [eBillOrder, setEBillOrder] = useState(null);
  const [branches, setBranches] = useState([]);
  const [activeStageTab, setActiveStageTab] = useState('ALL');
  const [tables, setTables] = useState([]);
  const [clearingTableId, setClearingTableId] = useState(null);
  const [clearedOrderIds, setClearedOrderIds] = useState(new Set());
  const [toast, setToast] = useState({ show: false, message: '', type: 'add' });

  useEffect(() => {
    let mounted = true;
    const loadTables = async () => {
      try {
        const data = await tableService.getTables();
        if (mounted) setTables(Array.isArray(data) ? data : []);
      } catch (err) {}
    };
    loadTables();
    window.addEventListener('foodie_tables_updated', loadTables);
    return () => {
      mounted = false;
      window.removeEventListener('foodie_tables_updated', loadTables);
    };
  }, []);

  const handleCleanTable = async (ord) => {
    const rawVal = ord.tableNumber || ord.table_label || (typeof ord.table === 'object' ? (ord.table?.number || ord.table?.table_number || ord.table?.id) : ord.table);
    const canonNum = tableService.getCanonicalTableNumber(rawVal || '');
    const ordTableId = ord.table_id || ord.tableId || (typeof ord.table === 'object' ? ord.table?.id : null);
    
    const foundTable = tables.find(t => {
      if (ordTableId && String(t.id) === String(ordTableId)) return true;
      const tCanon = tableService.getCanonicalTableNumber(t.number || t.table_number || t.id);
      return tCanon && tCanon === canonNum;
    });

    const targetId = foundTable?.id || ordTableId;
    if (!targetId) {
      setToast({ show: true, message: `Could not identify table for this order.`, type: 'remove' });
      return;
    }

    setClearingTableId(ord.id);
    try {
      await tableService.cleanTable(targetId);
      const rootId = ord.parent_order_id || ord.parent_order || ord.id;
      setClearedOrderIds(prev => {
        const next = new Set(prev);
        next.add(ord.id);
        if (rootId) next.add(rootId);
        return next;
      });
      const updatedTables = await tableService.getTables().catch(() => []);
      setTables(Array.isArray(updatedTables) ? updatedTables : []);
      const label = foundTable?.table_number || foundTable?.number || canonNum || 'assigned';
      setToast({ show: true, message: `Table ${label} cleared and marked Available!`, type: 'add' });
      window.dispatchEvent(new CustomEvent('foodie_orders_updated', { detail: { orderId: ord.id } }));
      localStorage.setItem('foodie_orders_sync_trigger', Date.now().toString());
    } catch (err) {
      console.error('Failed to clean table:', err);
      await tableService.updateTableStatus(targetId, 'Available').catch(() => {});
      setClearedOrderIds(prev => new Set(prev).add(ord.id));
      setToast({ show: true, message: `Table marked Available.`, type: 'add' });
      window.dispatchEvent(new CustomEvent('foodie_orders_updated', { detail: { orderId: ord.id } }));
      localStorage.setItem('foodie_orders_sync_trigger', Date.now().toString());
    } finally {
      setClearingTableId(null);
    }
  };

  const isTableCleared = (ord) => {
    if (!ord) return false;
    const rawVal = ord.tableNumber || ord.table_label || (typeof ord.table === 'object' ? (ord.table?.number || ord.table?.table_number || ord.table?.id) : ord.table);
    const canonNum = tableService.getCanonicalTableNumber(rawVal || '');
    const ordTableId = ord.table_id || ord.tableId || (typeof ord.table === 'object' ? ord.table?.id : null);

    const foundTable = tables.find(t => {
      if (ordTableId && String(t.id) === String(ordTableId)) return true;
      const tNum = tableService.getCanonicalTableNumber(t.table_number || t.number || t.id || '');
      return canonNum && tNum && canonNum === tNum;
    });

    if (!foundTable) {
      return clearedOrderIds.has(ord.id) || Boolean(ord.table_cleared) || Boolean(ord.is_table_cleared);
    }

    const isAvailableInDb = foundTable.status === 'AVAILABLE' || foundTable.status === 'Available';
    if (isAvailableInDb) {
      return true;
    }

    // If table is OCCUPIED, check if this order belongs to the CURRENT occupying session
    const activeSessionRootId = foundTable.active_order_id;
    const ordRootId = ord.parent_order_id || ord.parent_order || ord.id;
    if (activeSessionRootId && ordRootId && String(activeSessionRootId) !== String(ordRootId)) {
      // Order belongs to a past completed session that was already cleared and replaced by a new session
      return true;
    }

    return clearedOrderIds.has(ord.id) || (ordRootId && clearedOrderIds.has(ordRootId)) || Boolean(ord.table_cleared) || Boolean(ord.is_table_cleared);
  };

  const isTableReadyForCleaning = (ord) => {
    if (!ord || isTakeawayOrder(ord) || isSelfServiceOrder(ord)) return false;
    const rawVal = ord.tableNumber || ord.table_label || (typeof ord.table === 'object' ? (ord.table?.number || ord.table?.table_number || ord.table?.id) : ord.table);
    const canonNum = tableService.getCanonicalTableNumber(rawVal || '');
    const ordTableId = ord.table_id || ord.tableId || (typeof ord.table === 'object' ? ord.table?.id : null);

    // If any active order for the same table in the entire queue is still PENDING, PREPARING, or READY:
    const hasIncompleteOrder = activeBranchFilteredOrders.some(o => {
      if (!o || o.id === ord.id) return false;
      const oRawVal = o.tableNumber || o.table_label || (typeof o.table === 'object' ? (o.table?.number || o.table?.table_number || o.table?.id) : o.table);
      const oCanonNum = tableService.getCanonicalTableNumber(oRawVal || '');
      const oTableId = o.table_id || o.tableId || (typeof o.table === 'object' ? o.table?.id : null);

      const isSameTable = (ordTableId && oTableId && String(ordTableId) === String(oTableId)) ||
                          (canonNum && oCanonNum && canonNum === oCanonNum);
      if (!isSameTable) return false;

      const st = String(o.status || '').toUpperCase();
      return st === 'PENDING' || st === 'PREPARING' || st === 'READY' || st === 'NEW';
    });

    return !hasIncompleteOrder;
  };
  const headerRef = useRef(null);
  const [gridHeight, setGridHeight] = useState(null);

  // Dynamic available height calculation for independent queue scrolling
  useEffect(() => {
    const calculateAvailableHeight = () => {
      if (window.innerWidth < 1200) {
        setGridHeight(null);
        return;
      }
      if (headerRef.current) {
        const headerRect = headerRef.current.getBoundingClientRect();
        const bottomPadding = 20;
        const available = window.innerHeight - headerRect.bottom - bottomPadding;
        if (available > 250) {
          setGridHeight(Math.floor(available));
        }
      }
    };

    calculateAvailableHeight();
    window.addEventListener('resize', calculateAvailableHeight);

    let ro = null;
    if (typeof ResizeObserver !== 'undefined' && headerRef.current) {
      ro = new ResizeObserver(() => calculateAvailableHeight());
      ro.observe(headerRef.current);
    }

    return () => {
      window.removeEventListener('resize', calculateAvailableHeight);
      if (ro) ro.disconnect();
    };
  }, [actionError, loading]);

  // Determine initial branch from user's assigned branch or fallback to main branch
  const userAssignedBranch = user?.branchId || user?.restaurant || user?.restaurant_id || null;
  const isBranchRestricted = Boolean(user?.role === 'employee' && userAssignedBranch);
  const isAdmin = user?.role === 'admin' || user?.role === 'super_admin' || user?.role === 'owner';
  const { selectedBranch, setSelectedBranch } = useBranch();

  const isBranchUnderConstruction = (b) => {
    if (!b) return false;
    const status = String(b.status || b.construction_status || '').toLowerCase().trim();
    if (status.includes('construction') || status.includes('renovation')) return true;
    if (b.is_under_construction === true) return true;
    if (b.is_active === false) return true;
    return false;
  };

  useEffect(() => {
    fetchOrders(false);
    const handleSync = (e) => {
      if (e?.detail?.orderId && String(e.detail.orderId) === String(updatingIdRef.current)) {
        return;
      }
      fetchOrders(false);
    };
    const handleBranchSync = () => {
      fetchOrders(false);
    };
    window.addEventListener('foodie_branch_selected', handleBranchSync);
    window.addEventListener('foodie_orders_updated', handleSync);
    window.addEventListener('foodie_data_sync_refetch', handleSync);
    window.addEventListener('focus', handleSync);
    const handleVis = () => {
      if (document.visibilityState === 'visible') fetchOrders(false);
    };
    document.addEventListener('visibilitychange', handleVis);
    return () => {
      window.removeEventListener('foodie_branch_selected', handleBranchSync);
      window.removeEventListener('foodie_orders_updated', handleSync);
      window.removeEventListener('foodie_data_sync_refetch', handleSync);
      window.removeEventListener('focus', handleSync);
      document.removeEventListener('visibilitychange', handleVis);
    };
  }, []);

  useEffect(() => {
    const loadBranches = async () => {
      try {
        const data = await branchService.getBranches();
        const branchList = Array.isArray(data) ? data : [];
        setBranches(branchList);
      } catch (e) {
        console.error("Error loading branches in Kitchen:", e);
      }
    };

    loadBranches();

    const handleBranchesUpdate = () => {
      loadBranches();
    };

    window.addEventListener('foodie_branches_updated', handleBranchesUpdate);
    return () => {
      window.removeEventListener('foodie_branches_updated', handleBranchesUpdate);
    };
  }, []);

  const handleAction = async (id, status) => {
    if (updatingId != null && String(updatingId) === String(id)) return;
    if (updatingIdRef.current === String(id)) return;
    updatingIdRef.current = String(id);
    setUpdatingId(id);
    setUpdatingAction(status);
    setActionError('');
    try {
      await updateStatus(id, status);
    } catch (e) {
      setActionError(e.message || 'This status change is no longer valid. The queue was refreshed.');
    } finally {
      setTimeout(() => {
        if (updatingIdRef.current === String(id)) {
          updatingIdRef.current = null;
        }
      }, 500);
      setUpdatingId(null);
      setUpdatingAction(null);
    }
  };

  const [rejectionTargetOrder, setRejectionTargetOrder] = useState(null);
  const [rejectionLoading, setRejectionLoading] = useState(false);
  const [rejectionError, setRejectionError] = useState('');

  const handleOpenRejectModal = (ord) => {
    setRejectionError('');
    setRejectionTargetOrder(ord);
  };

  const handleConfirmKitchenRejection = async ({ scope, reason }) => {
    if (!rejectionTargetOrder) return;
    setRejectionLoading(true);
    setRejectionError('');
    try {
      const { rejectOrder } = await import('../../services/adminApi');
      await rejectOrder(rejectionTargetOrder.id, { scope, reason });
      setRejectionTargetOrder(null);
      if (fetchOrders) await fetchOrders();
      window.dispatchEvent(new CustomEvent('foodie_orders_updated'));
    } catch (e) {
      setRejectionError(e?.response?.data?.detail || e?.message || 'The order could not be cancelled.');
    } finally {
      setRejectionLoading(false);
    }
  };

  const isAccepting = (orderId) => String(updatingId) === String(orderId) && updatingAction === 'Preparing';
  const isRejecting = (orderId) => String(updatingId) === String(orderId) && updatingAction === 'reject';
  const isUpdatingStatus = (orderId, status) => String(updatingId) === String(orderId) && updatingAction === status;

  const getBranchLabel = (ord) => {
    const bId = ord.branchId ?? ord.branch_id ?? ord.branch;
    const found = (branches || []).find(b => String(b.id) === String(bId));
    return found?.name || ord.branchName || ord.branch_name || (bId ? `Branch #${bId}` : (branches?.find(b => b.is_primary || b.isMainBranch)?.name || branches?.[0]?.name || 'Unassigned Branch'));
  };

  // Kitchen queue order (FIFO line-up per stage):
  // 1. New Tickets: in the line of when the order was taken/placed (first taken = top of line)
  const sortNewTickets = (list) => {
    return [...list].sort((a, b) => {
      const timeA = a.placedAt || a.statusTimes?.Pending || a.rawCreatedAt || (a.createdAt ? new Date(a.createdAt).getTime() : 0);
      const timeB = b.placedAt || b.statusTimes?.Pending || b.rawCreatedAt || (b.createdAt ? new Date(b.createdAt).getTime() : 0);
      if (timeA && timeB && timeA !== timeB) {
        return timeA - timeB; // Ascending: order taken earlier appears on top, newer below
      }
      return Number(a.id) - Number(b.id);
    });
  };

  // 2. Preparing: in the line of when accepted into kitchen (first accepted = top of line)
  const sortPreparingQueue = (list) => {
    return [...list].sort((a, b) => {
      const timeA = a.statusTimes?.Preparing || a.preparingAt || a.statusUpdatedAt || a.placedAt || a.rawCreatedAt || 0;
      const timeB = b.statusTimes?.Preparing || b.preparingAt || b.statusUpdatedAt || b.placedAt || b.rawCreatedAt || 0;
      if (timeA && timeB && timeA !== timeB) {
        return timeA - timeB; // Ascending: order accepted earlier appears on top, accepted later below
      }
      return Number(a.id) - Number(b.id);
    });
  };

  // 3. Ready: in the line of when marked ready (first ready = top of line)
  const sortReadyQueue = (list) => {
    return [...list].sort((a, b) => {
      const timeA = a.statusTimes?.Ready || a.readyAt || a.statusUpdatedAt || a.statusTimes?.Preparing || a.placedAt || 0;
      const timeB = b.statusTimes?.Ready || b.readyAt || b.statusUpdatedAt || b.statusTimes?.Preparing || b.placedAt || 0;
      if (timeA && timeB && timeA !== timeB) {
        return timeA - timeB; // Ascending: order marked ready earlier appears on top, marked ready later below
      }
      return Number(a.id) - Number(b.id);
    });
  };

  const getTicketItems = (ord) => {
    if (!ord) return [];
    const candidates = [
      ord.items,
      ord.order_items,
      ord.orderItems,
      ord.food_items,
      ord.dishes
    ];
    for (const c of candidates) {
      if (Array.isArray(c) && c.length > 0) return c;
      if (typeof c === 'string') {
        try {
          const parsed = JSON.parse(c);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        } catch (e) {}
      }
    }

    return [];
  };

  // 4. Completed: in the line of when served/completed (most recently served at top)
  const sortCompletedQueue = (list) => {
    return [...list].sort((a, b) => {
      const timeA = a.statusTimes?.Completed || a.statusTimes?.Serving || a.completedAt || a.statusUpdatedAt || a.placedAt || 0;
      const timeB = b.statusTimes?.Completed || b.statusTimes?.Serving || b.completedAt || b.statusUpdatedAt || b.placedAt || 0;
      if (timeA && timeB && timeA !== timeB) {
        return timeB - timeA; // Descending: latest completed at top
      }
      return Number(b.id) - Number(a.id);
    });
  };

  const isPending = (st) => {
    const s = String(st || '').toLowerCase().trim();
    if (!s) return false;
    return s === 'pending' || s === 'placed' || s === 'new' || s === 'created' || s === 'confirmed';
  };

  const isPreparing = (st) => {
    const s = String(st || '').toLowerCase().trim();
    return s === 'preparing' || s === 'cooking' || s === 'accepted' || s === 'in_kitchen';
  };

  const isReady = (st) => {
    const s = String(st || '').toLowerCase().trim();
    return s === 'ready' || s === 'out_for_delivery' || s === 'prepared' || s === 'ready_for_pickup';
  };

  const isServing = (st) => {
    const s = String(st || '').toLowerCase().trim();
    return s === 'serving' || s === 'served' || s === 'delivered';
  };

  const isCompleted = (st) => {
    const s = String(st || '').toLowerCase().trim();
    return s === 'completed' || s === 'done' || s === 'settled';
  };

  const formatTableBadge = (table) => {
    if (!table) return 'N/A';
    const str = String(table).trim();
    if (str.toLowerCase() === 'takeaway') return 'Takeaway';
    if (/^table\s+/i.test(str)) return str;
    return `${str}`;
  };

  const isSelfServiceOrder = (ord) => {
    if (!ord) return false;
    const type = String(ord.order_type || ord.orderType || '').toUpperCase();
    if (type === 'SELF_SERVICE') return true;
    const tbl = String(ord.tableNumber || ord.table_label || (typeof ord.table === 'object' ? ord.table?.table_number : ord.table) || '').toLowerCase().trim();
    return tbl === 'self service';
  };

  const isTakeawayOrder = (ord) => {
    if (!ord) return false;
    if (isSelfServiceOrder(ord)) return false;
    const type = String(ord.order_type || ord.orderType || '').toUpperCase();
    if (type === 'TAKEAWAY') return true;
    if (type === 'DINE_IN' || type === 'DINING') return false;
    const tbl = String(ord.tableNumber || ord.table_label || (typeof ord.table === 'object' ? ord.table?.table_number : ord.table) || '').toLowerCase().trim();
    return tbl === 'takeaway';
  };

  const getCustomizationsList = (item) => {
    const list = item?.customizations || item?.extraIngredients || item?.toppings || item?.options || [];
    if (!Array.isArray(list)) return [];
    return list.map((c) => {
      if (typeof c === 'string') {
        return c.replace(/\s*\(\+?₹[0-9.]+\)/gi, '').trim();
      }
      if (c && typeof c === 'object') {
        const name = (c.name || c.title || c.option_name || '').trim();
        return name.replace(/\s*\(\+?₹[0-9.]+\)/gi, '').trim();
      }
      return '';
    }).filter(Boolean);
  };

  const getInstructions = (item) => {
    return String(item?.special_instructions || item?.instructions || item?.specialInstructions || '').trim();
  };

  const areOrdersDuplicate = (ordA, ordB) => {
    if (!ordA || !ordB) return false;
    const idA = String(ordA.id || ordA.order_id || ordA.orderId || '').trim();
    const idB = String(ordB.id || ordB.order_id || ordB.orderId || '').trim();
    if (idA && idB) {
      if (idA === idB) return true;
      const cleanA = idA.replace(/^(FD|ORD|order_|-)/gi, '').replace(/\D/g, '');
      const cleanB = idB.replace(/^(FD|ORD|order_|-)/gi, '').replace(/\D/g, '');
      if (cleanA && cleanB && cleanA === cleanB) return true;
      return false; // Distinct IDs should NEVER be merged!
    }

    const tableA = String(ordA.table || ordA.tableNumber || ordA.table_number || '').replace(/\D/g, '');
    const tableB = String(ordB.table || ordB.tableNumber || ordB.table_number || '').replace(/\D/g, '');
    if (tableA && tableB && tableA !== tableB) return false;

    const totalA = parseFloat(ordA.total || ordA.total_amount || ordA.totalPrice || ordA.amount || 0);
    const totalB = parseFloat(ordB.total || ordB.total_amount || ordB.totalPrice || ordB.amount || 0);
    const totalMatches = Math.abs(totalA - totalB) < 1.0;

    const itemsA = ordA.items || [];
    const itemsB = ordB.items || [];
    let itemsMatch = false;
    if (itemsA.length > 0 && itemsB.length > 0) {
      const namesA = itemsA.map(i => `${i.name || i.title || ''}x${i.quantity || 1}`.toLowerCase().trim()).sort().join('|');
      const namesB = itemsB.map(i => `${i.name || i.title || ''}x${i.quantity || 1}`.toLowerCase().trim()).sort().join('|');
      if (namesA === namesB) itemsMatch = true;
    }

    return (totalMatches && itemsMatch);
  };

  const allKitchenOrders = (orders || []).filter((ord) => {
    if (!ord || (!ord.id && !ord.order_id)) return false;
    const st = String(ord.status || '').toLowerCase().trim();
    if (st === 'cancelled' || st === 'canceled' || st === 'rejected') return false;
    if (isCompleted(st)) return false;
    if (getTicketItems(ord).length === 0) return false;
    return true;
  });
  // Branch and backend-driven filtering (NEVER filter by customer user_id)
  const activeBranchFilteredOrders = allKitchenOrders.filter((ord) => {
    if (!ord || (!ord.id && !ord.order_id)) return false;

    // A branch-restricted employee only sees their branch
    if (isBranchRestricted && userAssignedBranch) {
      const rawBranch = ord.branchId || ord.branch_id || ord.branch || ord.restaurant || ord.restaurant_id || ord.restaurantId;
      const orderBranch = (rawBranch && typeof rawBranch === 'object') ? (rawBranch.id || rawBranch.code || rawBranch.name) : rawBranch;
      return String(orderBranch) === String(userAssignedBranch);
    }

    // When a specific branch is selected, strictly show orders for that branch:
    if (selectedBranch && selectedBranch !== 'ALL') {
      const rawBranch = ord.branchId || ord.branch_id || ord.branch || ord.restaurant || ord.restaurant_id || ord.restaurantId;
      const orderBranch = (rawBranch && typeof rawBranch === 'object') ? (rawBranch.id || rawBranch.code || rawBranch.name) : rawBranch;
      const selectedBranchObj = branches.find(b => String(b.id) === String(selectedBranch));

      if (!orderBranch) return false;
      const isMatch =
        String(orderBranch) === String(selectedBranch) ||
        (selectedBranchObj && (
          String(orderBranch) === String(selectedBranchObj.code) ||
          String(orderBranch).toLowerCase() === String(selectedBranchObj.name || '').toLowerCase()
        ));

      if (!isMatch) return false;
    }

    // ALL means ALL: when All Branches is selected, all kitchen tickets are visible!
    return true;
  });

  const getLocalBusinessDateKey = (ord) => {
    const raw = ord?.created_at || ord?.createdAt || ord?.placedAt || ord?.rawCreatedAt;
    if (!raw) return null;
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return null;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const todayDateKey = (() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  })();

  const overdueOrders = sortNewTickets(
    activeBranchFilteredOrders.filter((o) => {
      const k = getLocalBusinessDateKey(o);
      return Boolean(k && k < todayDateKey);
    })
  );

  const todaysOrders = activeBranchFilteredOrders.filter((o) => {
    const k = getLocalBusinessDateKey(o);
    return !k || k >= todayDateKey;
  });

  const pendingOrders = sortNewTickets(todaysOrders.filter((o) => isPending(o.status) && !isPreparing(o.status) && !isReady(o.status) && !isServing(o.status)));
  const preparingOrders = sortPreparingQueue(todaysOrders.filter((o) => isPreparing(o.status)));
  const readyOrders = sortReadyQueue(todaysOrders.filter((o) => isReady(o.status)));
  const completedOrders = sortCompletedQueue(todaysOrders.filter((o) => isServing(o.status)));

  const hasAnyActiveTickets = (overdueOrders.length + pendingOrders.length + preparingOrders.length + readyOrders.length + completedOrders.length) > 0;

  return (
    <AdminLayout>
      <div className="kitchen-queue-page pb-4" style={{ overflow: "visible" }}>
        {/* Branch Accordions in All Branches Mode */}
        {String(selectedBranch || 'ALL') === 'ALL' && branches.length > 1 && (
          <div className="d-flex flex-column gap-2 mb-3">
            {branches.map((b) => {
              const count = activeBranchFilteredOrders.filter((o) => {
                const ob = o.branch?.id ?? o.branch_id ?? o.branchId ?? o.branch;
                return String(ob) === String(b.id);
              }).length;
              return (
                <div
                  key={b.id}
                  className="card rounded-3 border shadow-2xs px-3 py-2 d-flex flex-row align-items-center justify-content-between"
                  style={{ cursor: 'pointer', backgroundColor: '#FFFFFF' }}
                  onClick={() => setSelectedBranch && setSelectedBranch(String(b.id))}
                >
                  <div className="d-flex align-items-center gap-2">
                    <span className="fw-bold text-dark small">{b.name}</span>
                    <span className="badge bg-light text-secondary border">{count} tickets</span>
                  </div>
                  <span className="small text-secondary fw-semibold">Expand ▼</span>
                </div>
              );
            })}
          </div>
        )}

        {/* Header with Back Arrow and larger font */}
        <div className="d-flex align-items-center justify-content-between flex-wrap gap-3 mb-3" ref={headerRef}>
          <div className="d-flex align-items-center gap-3">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="btn btn-light rounded-circle p-0 border d-inline-flex align-items-center justify-content-center flex-shrink-0 shadow-2xs"
              style={{ width: '38px', height: '38px', backgroundColor: '#FFFFFF', borderColor: '#E2E8F0' }}
              title="Go Back"
              aria-label="Go Back"
            >
              <FiChevronLeft size={20} className="text-secondary" />
            </button>
            <div>
              <h1 className="fw-bold mb-0.5 text-dark" style={{ fontSize: '26px', letterSpacing: '-0.4px' }}>
                Kitchen Queue & Live Status Monitor
              </h1>
              <p className="text-secondary small mb-0" style={{ fontSize: '13px' }}>
                Manage, track and update kitchen orders in real-time.
              </p>
            </div>
          </div>

          <div className="d-flex align-items-center gap-2">
            <button
              type="button"
              className="btn btn-sm btn-white border rounded-pill px-3 py-1.5 d-inline-flex align-items-center gap-2 shadow-2xs text-dark fw-semibold transition-all"
              style={{ height: '38px', fontSize: '13px', borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}
              onClick={() => fetchOrders(true)}
              title="Refresh Kitchen Queue"
            >
              <FiRefreshCw size={14} className={loading ? 'spin' : 'text-danger'} />
              <span>Refresh Queue</span>
            </button>
          </div>
        </div>

        {actionError && (
          <div className="alert alert-warning small py-2 mb-3" role="alert">{actionError}</div>
        )}

        {/* Live updates indicator */}
        <div className="d-flex align-items-center justify-content-end flex-wrap gap-2 mb-3">
          <div className="d-flex align-items-center gap-2">
            <span className="badge rounded-pill fw-bold px-2.5 py-1 d-inline-flex align-items-center gap-1" style={{ backgroundColor: '#DCFCE7', color: '#16A34A', fontSize: '11px', border: '1px solid #BBF7D0' }}>
              <span className="rounded-circle" style={{ width: '6px', height: '6px', backgroundColor: '#16A34A' }}></span>
              Live Updates
            </span>
            <span className="text-muted small" style={{ fontSize: '11.5px' }}>
              Last updated: {new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}, {new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })}
            </span>
          </div>
        </div>

        {/* 4 Kanban Columns with Solid Color Headers (Matches Reference Screenshot 3) */}
        {loading ? (
          <Loader />
        ) : !hasAnyActiveTickets ? (
          <div className="card border-0 rounded-4 shadow-xs bg-white p-5 text-center my-4">
            <div className="rounded-circle d-inline-flex align-items-center justify-content-center mx-auto mb-3" style={{ width: '64px', height: '64px', backgroundColor: '#F8FAFC', color: '#94A3B8' }}>
              <FiShoppingBag size={28} />
            </div>
            <h5 className="fw-bold text-dark mb-1">No Kitchen Orders Found</h5>
            <p className="text-muted small mb-0">There are currently no active orders in the kitchen queue for this branch.</p>
          </div>
        ) : (
          <>
            {/* Sticky Status Summary Cards (Desktop, Tablet, Mobile) */}
            <div
              className="kitchen-sticky-status-bar mb-3 py-2 px-1"
              style={{
                position: 'sticky',
                top: 0,
                zIndex: 20,
                backgroundColor: 'var(--background-color, #F8FAFC)',
              }}
            >
              <div className="row g-2">
                {[
                  { key: 'NEW', label: 'New Tickets', count: pendingOrders.length, bg: '#EF4444', color: '#FFFFFF' },
                  { key: 'PREPARING', label: 'Preparing', count: preparingOrders.length, bg: '#F59E0B', color: '#1E293B' },
                  { key: 'READY', label: 'Ready / Serving', count: readyOrders.length, bg: '#0EA5E9', color: '#FFFFFF' },
                  { key: 'COMPLETED', label: 'Completed', count: completedOrders.length, bg: '#16A34A', color: '#FFFFFF' },
                ].map((card) => (
                  <div key={card.key} className="col-6 col-md-3">
                    <button
                      type="button"
                      onClick={() => setActiveStageTab((prev) => (prev === card.key ? 'ALL' : card.key))}
                      className="w-100 border-0 rounded-3 px-2 px-sm-3 py-2 d-flex align-items-center justify-content-between gap-1 fw-bold shadow-xs"
                      style={{
                        backgroundColor: card.bg,
                        color: card.color,
                        fontSize: '12px',
                        outline: activeStageTab === card.key ? '2px solid #0F172A' : 'none',
                      }}
                    >
                      <span className="text-truncate">{card.label}</span>
                      <span className="badge bg-white bg-opacity-25 flex-shrink-0" style={{ color: card.color }}>
                        {card.count}
                      </span>
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Mobile Stage Selector Tabs (Visible only on < 768px) */}
            <div className="d-flex d-md-none gap-3 mb-3 overflow-x-auto pb-1.5" style={{ WebkitOverflowScrolling: 'touch' }}>
              <button
                type="button"
                onClick={() => setActiveStageTab('ALL')}
                className={`btn btn-sm rounded-pill fw-bold px-3 py-1.5 flex-shrink-0 text-nowrap ${
                  activeStageTab === 'ALL' ? 'btn-dark text-white' : 'btn-light border text-secondary'
                }`}
                style={{ fontSize: '12px' }}
              >
                All Stages ({pendingOrders.length + preparingOrders.length + readyOrders.length + completedOrders.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveStageTab('NEW')}
                className={`btn btn-sm rounded-pill fw-bold px-3 py-1.5 flex-shrink-0 text-nowrap ${
                  activeStageTab === 'NEW' ? 'btn-danger text-white' : 'btn-light border text-secondary'
                }`}
                style={{ fontSize: '12px' }}
              >
                New ({pendingOrders.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveStageTab('PREPARING')}
                className={`btn btn-sm rounded-pill fw-bold px-3 py-1.5 flex-shrink-0 text-nowrap ${
                  activeStageTab === 'PREPARING' ? 'btn-warning text-dark' : 'btn-light border text-secondary'
                }`}
                style={{ fontSize: '12px' }}
              >
                Preparing ({preparingOrders.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveStageTab('READY')}
                className={`btn btn-sm rounded-pill fw-bold px-3 py-1.5 flex-shrink-0 text-nowrap ${
                  activeStageTab === 'READY' ? 'btn-info text-white' : 'btn-light border text-secondary'
                }`}
                style={{ fontSize: '12px' }}
              >
                Ready ({readyOrders.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveStageTab('COMPLETED')}
                className={`btn btn-sm rounded-pill fw-bold px-3 py-1.5 flex-shrink-0 text-nowrap ${
                  activeStageTab === 'COMPLETED' ? 'btn-success text-white' : 'btn-light border text-secondary'
                }`}
                style={{ fontSize: '12px' }}
              >
                Serving ({completedOrders.length})
              </button>
            </div>

            {overdueOrders.length > 0 && (
              <div className="card border-warning rounded-4 shadow-xs bg-white mb-4 overflow-hidden" style={{ borderColor: '#F59E0B' }} data-testid="kitchen-overdue-section">
                <div className="px-3 py-2.5 d-flex align-items-center justify-content-between flex-wrap gap-2 text-dark fw-bold" style={{ backgroundColor: '#FEF3C7', borderBottom: '1px solid #FDE68A' }}>
                  <div className="d-flex align-items-center gap-2">
                    <i className="bi bi-exclamation-triangle-fill text-warning"></i>
                    <span style={{ fontSize: '14px' }}>Overdue Orders ({overdueOrders.length})</span>
                  </div>
                  <span className="badge rounded-pill bg-warning text-dark fw-bold" style={{ fontSize: '11px' }}>
                    Previous-Day Unfinished Orders
                  </span>
                </div>
                <div className="p-3 row g-3">
                  {overdueOrders.map((ord) => {
                    const itemsList = getTicketItems(ord);
                    const isSelfService = isSelfServiceOrder(ord);
                    const isTakeaway = isTakeawayOrder(ord);
                    const nextTarget = isPending(ord.status) ? 'Preparing' : isPreparing(ord.status) ? 'Ready' : isReady(ord.status) ? 'Serving' : 'Completed';
                    const nextLabel = isPending(ord.status) ? 'Accept & Cook' : isPreparing(ord.status) ? 'Mark Ready' : isReady(ord.status) ? 'Serve' : 'Complete';
                    return (
                      <div key={`overdue-${ord.id}`} className="col-12 col-md-6 col-xl-4">
                        <div className="card border rounded-3 p-3 bg-white shadow-2xs h-100 text-start" style={{ borderColor: '#FCD34D' }}>
                          <div className="d-flex align-items-start justify-content-between mb-2">
                            <div>
                              <span className="fw-bold text-dark fs-6">#{formatOrderDisplayNumber(ord, ord.id)}</span>
                              <div className="text-muted small" style={{ fontSize: '11px' }}>
                                Branch: {getBranchLabel(ord)} · {getLocalBusinessDateKey(ord)}
                              </div>
                            </div>
                            <span className="badge rounded-pill bg-warning-subtle text-warning-emphasis border border-warning fw-semibold" style={{ fontSize: '10.5px' }}>
                              Overdue · {ord.status}
                            </span>
                          </div>
                          <div className="mb-2">
                            <span className="badge rounded-pill bg-light text-dark border fw-semibold" style={{ fontSize: '11px' }}>
                              {isSelfService ? 'Self Service' : isTakeaway ? 'Takeaway' : `Dine-in · Table ${formatTableBadge(ord.table)}`}
                            </span>
                          </div>
                          <div className="small text-secondary mb-3" style={{ fontSize: '12px' }}>
                            {itemsList.map((it, idx) => (
                              <div key={idx}>{it.quantity || 1}x {it.name || it.food_name || it.title || 'Dish'}</div>
                            ))}
                          </div>
                          <button
                            type="button"
                            disabled={updatingId === ord.id}
                            onClick={() => updateStatus(ord.id, nextTarget)}
                            className="btn btn-sm btn-warning rounded-pill fw-bold mt-auto w-100"
                            style={{ fontSize: '12px' }}
                          >
                            {updatingId === ord.id ? 'Updating...' : nextLabel}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="d-flex align-items-center justify-content-between mb-2">
              <h6 className="fw-bold text-dark mb-0" style={{ fontSize: '14px' }}>Today's Orders</h6>
            </div>

            <div className="row g-3 align-items-stretch">
              {/* Column 1: New Tickets */}
              <div className={`col-12 col-md-6 col-xl-3 flex-column ${activeStageTab === 'ALL' || activeStageTab === 'NEW' ? 'd-flex' : 'd-none'}`}>
              <div className="card border-0 rounded-0 shadow-xs overflow-hidden d-flex flex-column h-100 w-100" style={{ backgroundColor: '#F8FAFC', minHeight: '460px', height: '100%' }}>
                {/* Color Accent Bar (Single heading set is in sticky status bar above) */}
                <div style={{ height: '4px', backgroundColor: '#EF4444' }} />

                <div className="p-2.5 d-flex flex-column gap-3 flex-grow-1" style={{ overflowY: 'auto', WebkitOverflowScrolling: 'touch', minHeight: 0 }}>
                  {pendingOrders.length === 0 ? (
                    <div className="card border-0 bg-white rounded-0 p-4 text-center mt-1 shadow-2xs w-100">
                      <i className="bi bi-check2-circle text-muted fs-1 mb-2"></i>
                      <h6 className="fw-bold text-dark mb-1">No New Tickets</h6>
                      <p className="text-muted small mb-0" style={{ fontSize: '12px' }}>Incoming orders will appear here.</p>
                    </div>
                  ) : (
                    pendingOrders.map((ord) => {
                      const itemsList = getTicketItems(ord);
                      const isSelfService = isSelfServiceOrder(ord);
                      const isTakeaway = isTakeawayOrder(ord);

                      return (
                        <div key={ord.id} className="card border rounded-3 p-3 bg-white shadow-2xs text-start" style={{ borderColor: '#E2E8F0' }}>
                          <div className="d-flex align-items-start justify-content-between mb-2">
                            <div>
                              <span className="fw-bold text-dark fs-6">#{formatOrderDisplayNumber(ord, ord.id)}</span>
                              <div className="text-muted small" style={{ fontSize: '11px' }}>
                                Branch: {getBranchLabel(ord)}
                              </div>
                            </div>
                            <span className="text-muted small" style={{ fontSize: '11px' }}>{ord.time || '2 mins ago'}</span>
                          </div>

                          <div className="mb-2 d-flex align-items-center justify-content-between flex-wrap gap-1">
                            <span 
                              className="badge rounded-pill fw-semibold px-2.5 py-1 d-inline-flex align-items-center gap-1.5"
                              style={{ 
                                backgroundColor: isSelfService ? '#ECFDF5' : isTakeaway ? '#FEF3C7' : '#FEE2E2', 
                                color: isSelfService ? '#059669' : isTakeaway ? '#D97706' : '#DC2626',
                                border: isSelfService ? '1px solid #A7F3D0' : isTakeaway ? '1px solid #FDE68A' : '1px solid #FECACA',
                                fontSize: '11px' 
                              }}
                            >
                              <span className="d-inline-flex align-items-center gap-2">
                                {isSelfService ? <FiCoffee size={12} /> : isTakeaway ? <FiShoppingBag size={12} /> : <FiUser size={12} />}
                                <span>{isSelfService ? 'Self Service' : isTakeaway ? 'Takeaway' : `Dine-in · Table ${formatTableBadge(ord.table)}`}</span>
                              </span>
                            </span>

                            {isSelfService && (
                              <span className="badge rounded-pill fw-semibold px-2 py-0.5" style={{ backgroundColor: 'rgba(22, 163, 74, 0.12)', color: '#16A34A', fontSize: '10.5px' }}>
                                Counter Paid
                              </span>
                            )}
                          </div>

                          {/* Items List */}
                          <div className="d-flex flex-column gap-1 py-2">
                            {itemsList.map((i, idx) => {
                              const extras = getCustomizationsList(i);
                              const instructions = getInstructions(i);
                              return (
                                <div key={idx} className="py-1 border-bottom" style={{ borderColor: '#F8FAFC' }}>
                                  <div className="d-flex align-items-center justify-content-between small" style={{ fontSize: '12.5px' }}>
                                    <span className="text-dark fw-medium">
                                      {i.name || i.title || 'Dish'} <strong className="text-secondary ms-1">× {i.quantity || 1}</strong>
                                    </span>
                                    <span className="fw-bold text-dark">
                                      ₹{(Number(i.line_total || i.price || 0)).toFixed(2)}
                                    </span>
                                  </div>
                                  {extras.length > 0 && (
                                    <div className="d-flex flex-wrap gap-1 mt-1">
                                      {extras.map((extra, eIdx) => (
                                        <span
                                          key={eIdx}
                                          className="badge bg-light text-secondary border fw-normal text-wrap text-start"
                                          style={{ fontSize: '10.5px', maxWidth: '100%', wordBreak: 'break-word', borderColor: '#E2E8F0', padding: '2px 6px' }}
                                        >
                                          + {extra}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {instructions && (
                                    <div className="text-muted fst-italic mt-0.5" style={{ fontSize: '10.5px' }}>
                                      Note: {instructions}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          {/* Special Instructions Note Box */}
                          {Boolean(ord.special_instructions || ord.notes) && (
                            <div className="rounded-2 p-2 mt-2 mb-1" style={{ backgroundColor: '#FFFBEB', border: '1px solid #FEF3C7', fontSize: '11px' }}>
                              <span className="text-secondary fw-bold d-block mb-0.5">Special Instructions</span>
                              <span className="text-dark">{ord.special_instructions || ord.notes}</span>
                            </div>
                          )}

                          {/* Action Buttons */}
                          <div className="d-flex align-items-center justify-content-between gap-2 pt-3 mt-1">
                            <button
                              type="button"
                              onClick={() => handleAction(ord.id, 'Preparing')}
                              disabled={isAccepting(ord.id) || updatingIdRef.current === String(ord.id)}
                              className="btn btn-sm btn-danger rounded-pill px-3 py-1.5 fw-bold w-100 shadow-2xs text-white"
                              style={{ backgroundColor: '#F20D2D', borderColor: '#F20D2D', fontSize: '12px' }}
                            >
                              Start Preparing
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            {/* Column 2: Preparing */}
            <div className={`col-12 col-md-6 col-xl-3 flex-column ${activeStageTab === 'ALL' || activeStageTab === 'PREPARING' ? 'd-flex' : 'd-none'}`}>
              <div className="card border-0 rounded-0 shadow-xs overflow-hidden d-flex flex-column h-100 w-100" style={{ backgroundColor: '#F8FAFC', minHeight: '460px', height: '100%' }}>
                {/* Color Accent Bar (Single heading set is in sticky status bar above) */}
                <div style={{ height: '4px', backgroundColor: '#F59E0B' }} />

                <div className="p-2.5 d-flex flex-column gap-3 flex-grow-1" style={{ overflowY: 'auto', WebkitOverflowScrolling: 'touch', minHeight: 0 }}>
                  {preparingOrders.length === 0 ? (
                    <div className="card border-0 bg-white rounded-0 p-4 text-center mt-1 shadow-2xs w-100">
                      <div className="rounded-circle d-flex align-items-center justify-content-center mx-auto mb-2 text-warning" style={{ width: '48px', height: '48px', backgroundColor: '#FEF3C7' }}>
                        <i className="bi bi-fire fs-3"></i>
                      </div>
                      <h6 className="fw-bold text-dark mb-1">No more orders in Preparing</h6>
                      <p className="text-muted small mb-0" style={{ fontSize: '12px' }}>New orders will appear here.</p>
                    </div>
                  ) : (
                    preparingOrders.map((ord) => {
                      const itemsList = getTicketItems(ord);
                      const isSelfService = isSelfServiceOrder(ord);
                      const isTakeaway = isTakeawayOrder(ord);

                      return (
                        <div key={ord.id} className="card border rounded-3 p-3 bg-white shadow-2xs text-start" style={{ borderColor: '#E2E8F0' }}>
                          <div className="d-flex align-items-start justify-content-between mb-2">
                            <div>
                              <span className="fw-bold text-dark fs-6">#{formatOrderDisplayNumber(ord, ord.id)}</span>
                              <div className="text-muted small" style={{ fontSize: '11px' }}>
                                Branch: {getBranchLabel(ord)}
                              </div>
                            </div>
                            <span className="text-muted small" style={{ fontSize: '11px' }}>{ord.time || '5 mins ago'}</span>
                          </div>

                          <div className="mb-2 d-flex align-items-center justify-content-between flex-wrap gap-1">
                            <span 
                              className="badge rounded-pill fw-semibold px-2.5 py-1 d-inline-flex align-items-center gap-1.5"
                              style={{ 
                                backgroundColor: isSelfService ? '#ECFDF5' : isTakeaway ? '#FEF3C7' : '#FEE2E2', 
                                color: isSelfService ? '#059669' : isTakeaway ? '#D97706' : '#DC2626',
                                border: isSelfService ? '1px solid #A7F3D0' : isTakeaway ? '1px solid #FDE68A' : '1px solid #FECACA',
                                fontSize: '11px' 
                              }}
                            >
                              <span className="d-inline-flex align-items-center gap-2">
                                {isSelfService ? <FiCoffee size={12} /> : isTakeaway ? <FiShoppingBag size={12} /> : <FiUser size={12} />}
                                <span>{isSelfService ? 'Self Service' : isTakeaway ? 'Takeaway' : `Dine-in · Table ${formatTableBadge(ord.table)}`}</span>
                              </span>
                            </span>

                            {isSelfService && (
                              <span className="badge rounded-pill fw-semibold px-2 py-0.5" style={{ backgroundColor: 'rgba(22, 163, 74, 0.12)', color: '#16A34A', fontSize: '10.5px' }}>
                                Counter Paid
                              </span>
                            )}
                          </div>

                          <div className="d-flex flex-column gap-1 py-2">
                            {itemsList.map((i, idx) => {
                              const extras = getCustomizationsList(i);
                              const instructions = getInstructions(i);
                              return (
                                <div key={idx} className="py-1 border-bottom" style={{ borderColor: '#F8FAFC' }}>
                                  <div className="d-flex align-items-center justify-content-between small" style={{ fontSize: '12.5px' }}>
                                    <span className="text-dark fw-medium">
                                      {i.name || i.title || 'Dish'} <strong className="text-secondary ms-1">× {i.quantity || 1}</strong>
                                    </span>
                                    <span className="fw-bold text-dark">
                                      ₹{(Number(i.line_total || i.price || 0)).toFixed(2)}
                                    </span>
                                  </div>
                                  {extras.length > 0 && (
                                    <div className="d-flex flex-wrap gap-1 mt-1">
                                      {extras.map((extra, eIdx) => (
                                        <span
                                          key={eIdx}
                                          className="badge bg-light text-secondary border fw-normal text-wrap text-start"
                                          style={{ fontSize: '10.5px', maxWidth: '100%', wordBreak: 'break-word', borderColor: '#E2E8F0', padding: '2px 6px' }}
                                        >
                                          + {extra}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {instructions && (
                                    <div className="text-muted fst-italic mt-0.5" style={{ fontSize: '10.5px' }}>
                                      Note: {instructions}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          {Boolean(ord.special_instructions || ord.notes) && (
                            <div className="rounded-2 p-2 mt-2 mb-1" style={{ backgroundColor: '#FFFBEB', border: '1px solid #FEF3C7', fontSize: '11px' }}>
                              <span className="text-secondary fw-bold d-block mb-0.5">Special Instructions</span>
                              <span className="text-dark">{ord.special_instructions || ord.notes}</span>
                            </div>
                          )}

                          <div className="d-flex align-items-center justify-content-end gap-2 pt-3 mt-1">
                            <button
                              type="button"
                              onClick={() => handleAction(ord.id, isTakeaway ? 'Served' : 'Ready')}
                              disabled={isUpdatingStatus(ord.id, isTakeaway ? 'Served' : 'Ready')}
                              className="btn btn-sm rounded-pill px-3 py-1.5 fw-bold w-100 shadow-2xs text-white"
                              style={{ backgroundColor: '#F59E0B', borderColor: '#F59E0B', fontSize: '12px' }}
                            >
                              Mark Ready
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            {/* Column 3: Ready / Serving */}
            <div className={`col-12 col-md-6 col-xl-3 flex-column ${activeStageTab === 'ALL' || activeStageTab === 'READY' ? 'd-flex' : 'd-none'}`}>
              <div className="card border-0 rounded-0 shadow-xs overflow-hidden d-flex flex-column h-100 w-100" style={{ backgroundColor: '#F8FAFC', minHeight: '460px', height: '100%' }}>
                {/* Color Accent Bar (Single heading set is in sticky status bar above) */}
                <div style={{ height: '4px', backgroundColor: '#0284C7' }} />

                <div className="p-2.5 d-flex flex-column gap-3 flex-grow-1" style={{ overflowY: 'auto', WebkitOverflowScrolling: 'touch', minHeight: 0 }}>
                  {readyOrders.length === 0 ? (
                    <div className="card border-0 bg-white rounded-0 p-4 text-center mt-1 shadow-2xs w-100">
                      <div className="rounded-circle d-flex align-items-center justify-content-center mx-auto mb-2 text-info" style={{ width: '48px', height: '48px', backgroundColor: '#E0F2FE' }}>
                        <i className="bi bi-collection-play fs-3"></i>
                      </div>
                      <h6 className="fw-bold text-dark mb-1">No more orders in Ready</h6>
                      <p className="text-muted small mb-0" style={{ fontSize: '12px' }}>Orders marked ready will appear here.</p>
                    </div>
                  ) : (
                    readyOrders.map((ord) => {
                      const itemsList = getTicketItems(ord);
                      const isSelfService = isSelfServiceOrder(ord);
                      const isTakeaway = isTakeawayOrder(ord);

                      return (
                        <div key={ord.id} className="card border rounded-3 p-3 bg-white shadow-2xs text-start" style={{ borderColor: '#E2E8F0' }}>
                          <div className="d-flex align-items-start justify-content-between mb-2">
                            <div>
                              <span className="fw-bold text-dark fs-6">#{formatOrderDisplayNumber(ord, ord.id)}</span>
                              <div className="text-muted small" style={{ fontSize: '11px' }}>
                                Branch: {getBranchLabel(ord)}
                              </div>
                            </div>
                            <span className="text-muted small" style={{ fontSize: '11px' }}>{ord.time || '2 mins ago'}</span>
                          </div>

                          <div className="mb-2 d-flex align-items-center justify-content-between flex-wrap gap-1">
                            <span 
                              className="badge rounded-pill fw-semibold px-2.5 py-1 d-inline-flex align-items-center gap-1.5"
                              style={{ 
                                backgroundColor: isSelfService ? '#ECFDF5' : isTakeaway ? '#FEF3C7' : '#E0F2FE', 
                                color: isSelfService ? '#059669' : isTakeaway ? '#D97706' : '#0284C7',
                                border: isSelfService ? '1px solid #A7F3D0' : isTakeaway ? '1px solid #FDE68A' : '1px solid #BAE6FD',
                                fontSize: '11px' 
                              }}
                            >
                              <span className="d-inline-flex align-items-center gap-2">
                                {isSelfService ? <FiCoffee size={12} /> : isTakeaway ? <FiShoppingBag size={12} /> : <FiUser size={12} />}
                                <span>{isSelfService ? 'Self Service' : isTakeaway ? 'Takeaway' : `Dine-in · Table ${formatTableBadge(ord.table)}`}</span>
                              </span>
                            </span>

                            {isSelfService && (
                              <span className="badge rounded-pill fw-semibold px-2 py-0.5" style={{ backgroundColor: 'rgba(22, 163, 74, 0.12)', color: '#16A34A', fontSize: '10.5px' }}>
                                Counter Paid
                              </span>
                            )}
                          </div>

                          <div className="d-flex flex-column gap-1 py-2">
                            {itemsList.map((i, idx) => {
                              const extras = getCustomizationsList(i);
                              const instructions = getInstructions(i);
                              return (
                                <div key={idx} className="py-1 border-bottom" style={{ borderColor: '#F8FAFC' }}>
                                  <div className="d-flex align-items-center justify-content-between small" style={{ fontSize: '12.5px' }}>
                                    <span className="text-dark fw-medium">
                                      {i.name || i.title || 'Dish'} <strong className="text-secondary ms-1">× {i.quantity || 1}</strong>
                                    </span>
                                    <span className="fw-bold text-dark">
                                      ₹{(Number(i.line_total || i.price || 0)).toFixed(2)}
                                    </span>
                                  </div>
                                  {extras.length > 0 && (
                                    <div className="d-flex flex-wrap gap-1 mt-1">
                                      {extras.map((extra, eIdx) => (
                                        <span
                                          key={eIdx}
                                          className="badge bg-light text-secondary border fw-normal text-wrap text-start"
                                          style={{ fontSize: '10.5px', maxWidth: '100%', wordBreak: 'break-word', borderColor: '#E2E8F0', padding: '2px 6px' }}
                                        >
                                          + {extra}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {instructions && (
                                    <div className="text-muted fst-italic mt-0.5" style={{ fontSize: '10.5px' }}>
                                      Note: {instructions}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          {Boolean(ord.special_instructions || ord.notes) && (
                            <div className="rounded-2 p-2 mt-2 mb-1" style={{ backgroundColor: '#FFFBEB', border: '1px solid #FEF3C7', fontSize: '11px' }}>
                              <span className="text-secondary fw-bold d-block mb-0.5">Special Instructions</span>
                              <span className="text-dark">{ord.special_instructions || ord.notes}</span>
                            </div>
                          )}

                          <div className="d-flex align-items-center justify-content-end gap-2 pt-3 mt-1">
                            <button
                              type="button"
                              onClick={() => handleAction(ord.id, isSelfService ? 'Completed' : 'Served')}
                              disabled={isUpdatingStatus(ord.id, isSelfService ? 'Completed' : 'Served')}
                              className="btn btn-sm rounded-pill px-3 py-1.5 fw-bold w-100 shadow-2xs text-white"
                              style={{ backgroundColor: '#0284C7', borderColor: '#0284C7', fontSize: '12px' }}
                            >
                              {isSelfService ? 'Mark Completed' : 'Mark Serving'}
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            {/* Column 4: Completed */}
            <div className={`col-12 col-md-6 col-xl-3 flex-column ${activeStageTab === 'ALL' || activeStageTab === 'COMPLETED' ? 'd-flex' : 'd-none'}`}>
              <div className="card border-0 rounded-0 shadow-xs overflow-hidden d-flex flex-column h-100 w-100" style={{ backgroundColor: '#F8FAFC', minHeight: '460px', height: '100%' }}>
                {/* Color Accent Bar (Single heading set is in sticky status bar above) */}
                <div style={{ height: '4px', backgroundColor: '#16A34A' }} />

                <div className="p-2.5 d-flex flex-column gap-3 flex-grow-1" style={{ overflowY: 'auto', WebkitOverflowScrolling: 'touch', minHeight: 0 }}>
                  {completedOrders.length === 0 ? (
                    <div className="card border-0 bg-white rounded-0 p-4 text-center mt-1 shadow-2xs w-100">
                      <div className="rounded-circle d-flex align-items-center justify-content-center mx-auto mb-2 text-success" style={{ width: '48px', height: '48px', backgroundColor: '#DCFCE7' }}>
                        <i className="bi bi-check2-all fs-3"></i>
                      </div>
                      <h6 className="fw-bold text-dark mb-1">All caught up!</h6>
                      <p className="text-muted small mb-0" style={{ fontSize: '12px' }}>Completed orders will be listed here.</p>
                    </div>
                  ) : (
                    completedOrders.map((ord) => {
                      const itemsList = getTicketItems(ord);
                      const isSelfService = isSelfServiceOrder(ord);
                      const isTakeaway = isTakeawayOrder(ord);

                      return (
                        <div key={ord.id} className="card border rounded-3 p-3 bg-white shadow-2xs text-start" style={{ borderColor: '#E2E8F0' }}>
                          <div className="d-flex align-items-start justify-content-between mb-2">
                            <div>
                              <span className="fw-bold text-dark fs-6">#{formatOrderDisplayNumber(ord, ord.id)}</span>
                              <div className="text-muted small" style={{ fontSize: '11px' }}>
                                Branch: {getBranchLabel(ord)}
                              </div>
                            </div>
                            <span className="badge rounded-pill px-2.5 py-0.5 fw-semibold" style={{ backgroundColor: '#DCFCE7', color: '#16A34A', fontSize: '10.5px' }}>
                              Serving
                            </span>
                          </div>

                          <div className="mb-2 d-flex align-items-center justify-content-between flex-wrap gap-1">
                            <span 
                              className="badge rounded-pill fw-semibold px-2.5 py-1 d-inline-flex align-items-center gap-1.5"
                              style={{ 
                                backgroundColor: isSelfService ? '#ECFDF5' : isTakeaway ? '#FEF3C7' : '#DCFCE7', 
                                color: isSelfService ? '#059669' : isTakeaway ? '#D97706' : '#16A34A',
                                border: isSelfService ? '1px solid #A7F3D0' : isTakeaway ? '1px solid #FDE68A' : '1px solid #BBF7D0',
                                fontSize: '11px' 
                              }}
                            >
                              <span className="d-inline-flex align-items-center gap-2">
                                {isSelfService ? <FiCoffee size={12} /> : isTakeaway ? <FiShoppingBag size={12} /> : <FiUser size={12} />}
                                <span>{isSelfService ? 'Self Service' : isTakeaway ? 'Takeaway' : `Dine-in · Table ${formatTableBadge(ord.table)}`}</span>
                              </span>
                            </span>

                            {isSelfService && (
                              <span className="badge rounded-pill fw-semibold px-2 py-0.5" style={{ backgroundColor: 'rgba(22, 163, 74, 0.12)', color: '#16A34A', fontSize: '10.5px' }}>
                                Counter Paid
                              </span>
                            )}
                          </div>

                          <div className="d-flex flex-column gap-1 py-2">
                            {itemsList.map((i, idx) => {
                              const extras = getCustomizationsList(i);
                              const instructions = getInstructions(i);
                              return (
                                <div key={idx} className="py-1 border-bottom" style={{ borderColor: '#F8FAFC' }}>
                                  <div className="d-flex align-items-center justify-content-between small" style={{ fontSize: '12.5px' }}>
                                    <span className="text-dark fw-medium">
                                      {i.name || i.title || 'Dish'} <strong className="text-secondary ms-1">× {i.quantity || 1}</strong>
                                    </span>
                                    <span className="fw-bold text-dark">
                                      ₹{(Number(i.line_total || i.price || 0)).toFixed(2)}
                                    </span>
                                  </div>
                                  {extras.length > 0 && (
                                    <div className="d-flex flex-wrap gap-1 mt-1">
                                      {extras.map((extra, eIdx) => (
                                        <span
                                          key={eIdx}
                                          className="badge bg-light text-secondary border fw-normal text-wrap text-start"
                                          style={{ fontSize: '10.5px', maxWidth: '100%', wordBreak: 'break-word', borderColor: '#E2E8F0', padding: '2px 6px' }}
                                        >
                                          + {extra}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {instructions && (
                                    <div className="text-muted fst-italic mt-0.5" style={{ fontSize: '10.5px' }}>
                                      Note: {instructions}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          <div className="d-flex align-items-center justify-content-between pt-2 text-secondary small" style={{ fontSize: '12px' }}>
                            <span>Total Amount</span>
                            <span className="fw-bold fs-6" style={{ color: '#16A34A' }}>
                              ₹{(Number(ord.total_amount || ord.total || 0)).toFixed(2)}
                            </span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </div>
        </>
      )}
      </div>

      <EBillModal
        isOpen={Boolean(eBillOrder)}
        order={eBillOrder}
        onClose={() => setEBillOrder(null)}
      />

      {rejectionTargetOrder && (
        <OrderRejectionModal
          isOpen={Boolean(rejectionTargetOrder)}
          onClose={() => {
            setRejectionTargetOrder(null);
            setRejectionError('');
          }}
          order={rejectionTargetOrder}
          onConfirmReject={handleConfirmKitchenRejection}
          loading={rejectionLoading}
          error={rejectionError}
        />
      )}

      <Toast
        isOpen={toast.show}
        message={toast.message}
        type={toast.type}
        onClose={() => setToast({ ...toast, show: false })}
      />
    </AdminLayout>
  );
};

export default Kitchen;
