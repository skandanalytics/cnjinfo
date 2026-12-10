import React, { useEffect, useState, useContext, useRef } from 'react';
import AdminLayout from '../../components/layout/AdminLayout';
import PageHeader from '../../components/layout/PageHeader';
import { TableCard } from '../../components/tables/TableCard';
import AddTableModal from '../../components/tables/AddTableModal';
import EditTableModal from '../../components/tables/EditTableModal';
import QRDisplayModal from '../../components/tables/QRDisplayModal';
import ConfirmModal from '../../components/common/ConfirmModal';
import Modal from '../../components/common/Modal';
import Button from '../../components/common/Button';
import Loader from '../../components/common/Loader';
import EmptyState from '../../components/common/EmptyState';
import SearchBar from '../../components/common/SearchBar';
import BranchRequiredState from '../../components/common/BranchRequiredState';
import { tableService } from '../../services/tableService';
import { tableCoordinator } from '../../services/tableCoordinator';
import { useBranch } from '../../context/BranchContext';
import { productService } from '../../services/productService';
import { menuService } from '../../services/menuService';
import { useAuth } from '../../hooks/useAuth';
import { FiPlus, FiShoppingCart, FiAlertTriangle, FiSearch, FiChevronDown, FiChevronRight } from 'react-icons/fi';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useCart } from '../../hooks/useCart';
import { OrderContext } from '../../context/OrderContext';
import { formatOrderDisplayNumber } from '../../utils/orderNumber';
import TrackOrderModal from '../../components/orders/TrackOrderModal';
import OrderDetailsModal from '../../components/orders/OrderDetailsModal';
import EBillModal from '../../components/orders/EBillModal';
import Toast from '../../components/common/Toast';
import { orderService } from '../../services/orderService';

export const Tables = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { setTable, clearCart } = useCart();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const { orders } = useContext(OrderContext);

  const statusFilterParam = (searchParams.get('status') || searchParams.get('filter') || '').toLowerCase();
  const isAvailableOnly = statusFilterParam === 'available';

  const { branchesLoading, hasBranches, branches, selectedBranch, setSelectedBranch, isSelectedBranchReadOnly } = useBranch();
  const isSuperAdmin = user?.backendRole === 'SUPER_ADMIN' || user?.is_superuser || (user?.role === 'admin' && !user?.branchId);
  const isEmployeeRole = user?.role === 'employee' || ['CASHIER', 'CHEF', 'STAFF', 'WAITER', 'EMPLOYEE'].includes(user?.backendRole?.toUpperCase());
  const canManageTables = !isEmployeeRole && Boolean(
    isAdmin ||
    isSuperAdmin ||
    ['SUPER_ADMIN', 'ADMIN', 'OWNER', 'MANAGER'].includes(user?.backendRole?.toUpperCase()) ||
    ['SUPER_ADMIN', 'ADMIN', 'OWNER', 'MANAGER'].includes(user?.role?.toUpperCase())
  );
  const [tables, setTables] = useState([]);
  const [loading, setLoading] = useState(true);
  const [hasDishes, setHasDishes] = useState(true);
  const [targetBranchId, setTargetBranchId] = useState(null);
  const isAllBranchesMode = Boolean(selectedBranch === 'ALL' || !targetBranchId || targetBranchId === 'ALL');
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editingTable, setEditingTable] = useState(null);
  const [deletingTable, setDeletingTable] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [qrModalTable, setQrModalTable] = useState(null);
  const [qrEnabled, setQrEnabled] = useState(true);
  const [tablesLoadError, setTablesLoadError] = useState('');
  const [vacateNotice, setVacateNotice] = useState(null);
  const [tableNotice, setTableNotice] = useState(null);
  const [trackingTable, setTrackingTable] = useState(null);

  const isFetchingRef = React.useRef(false);
  const isSilentFetchingRef = React.useRef(false);
  const silentDebounceTimerRef = React.useRef(null);
  const lastBranchRef = React.useRef(typeof window !== 'undefined' ? (localStorage.getItem('foodie_admin_selected_branch') || '') : '');
  const targetBranchIdRef = React.useRef(targetBranchId);
  React.useEffect(() => { targetBranchIdRef.current = targetBranchId; }, [targetBranchId]);
  const [trackingOrder, setTrackingOrder] = useState(null);
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [viewingBillOrder, setViewingBillOrder] = useState(null);

  useEffect(() => {
    const loadQr = () => {
      import('../../services/staffClient').then(({ staffJson }) => staffJson('/settings/'))
        .then((data) => setQrEnabled(data?.qr_enabled !== false))
        .catch(() => setQrEnabled(true));
    };
    loadQr();
    window.addEventListener('foodie_settings_updated', loadQr);
    return () => window.removeEventListener('foodie_settings_updated', loadQr);
  }, []);

  const lastSelectedBranchRef = React.useRef(selectedBranch);
  useEffect(() => {
    sessionStorage.removeItem('foodie_staff_ordering');
    const branchToUse = (selectedBranch && selectedBranch !== 'ALL') ? selectedBranch : null;
    const branchChanged = lastSelectedBranchRef.current !== selectedBranch;
    lastSelectedBranchRef.current = selectedBranch;
    setTargetBranchId(branchToUse);
    targetBranchIdRef.current = branchToUse;
    tableCoordinator.scheduleRefresh(branchToUse, {
      source: 'Tables.jsx:selectedBranchChange',
      force: branchChanged,
      immediate: true
    });
  }, [selectedBranch, hasBranches]);

  const tablesAuthMessage = (err) => {
    if (!err) return 'Tables could not be loaded.';
    if (err.status === 401 || err.status === 403) {
      return 'You are not authorized to view tables. Please log in again.';
    }
    return err.message || 'Tables could not be loaded.';
  };

  const checkHasDishes = async (branchId) => {
    try {
      const dishesData = await productService.getProducts(false, branchId).catch(() => []);
      const orderable = (dishesData || []).some((dish) => Number(dish.stock) > 0 && dish.status !== 'Out of Stock');
      setHasDishes(orderable);
    } catch {
      setHasDishes(true);
    }
  };

  const fetchTables = (source = 'direct') => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    return tableCoordinator.scheduleRefresh(targetBranchIdRef.current, {
      source: `Tables.jsx:${source}`,
      force: true,
      immediate: true,
    });
  };

  const fetchTablesSilently = (branchIdOverride = undefined, source = 'silent') => {
    if (isSilentFetchingRef.current) return;
    isSilentFetchingRef.current = true;
    const branchToUse = branchIdOverride !== undefined ? branchIdOverride : targetBranchIdRef.current;
    if (silentDebounceTimerRef.current) clearTimeout(silentDebounceTimerRef.current);
    silentDebounceTimerRef.current = setTimeout(() => {
      isSilentFetchingRef.current = false;
    }, 400);
    return tableCoordinator.scheduleRefresh(branchToUse, {
      source: `Tables.jsx:${source}`,
      silent: true,
      immediate: false,
    });
  };

  useEffect(() => {
    tableCoordinator.initGlobalListeners();

    const unsubscribe = tableCoordinator.subscribe((event) => {
      if (event.type === 'start') {
        if (!event.silent) {
          setLoading(true);
          setTablesLoadError('');
        }
      } else if (event.type === 'success') {
        isFetchingRef.current = false;
        isSilentFetchingRef.current = false;
        setTables(Array.isArray(event.data) ? event.data : []);
        setTablesLoadError('');
        setLoading(false);
      } else if (event.type === 'error') {
        isFetchingRef.current = false;
        isSilentFetchingRef.current = false;
        if (!event.silent) {
          setTables([]);
          setTablesLoadError(tablesAuthMessage(event.error));
        }
        setLoading(false);
      }
    });

    // Check orderable dishes once on mount
    checkHasDishes(targetBranchIdRef.current);

    const handleProductsUpdated = () => {
      checkHasDishes(targetBranchIdRef.current);
    };
    window.addEventListener('foodie_products_updated', handleProductsUpdated);

    return () => {
      unsubscribe();
      window.removeEventListener('foodie_products_updated', handleProductsUpdated);
    };
  }, []);

  const handleAddTable = async (tableData) => {
    if (!isAdmin || !hasBranches) return;
    await tableService.createTable(tableData);
    await fetchTablesSilently();
  };

  const handleEditSave = async (id, tableData) => {
    if (!isAdmin) return;
    await tableService.updateTable(id, tableData);
    await fetchTablesSilently();
  };

  const handleDeleteConfirm = async () => {
    if (!isAdmin || !deletingTable || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError('');
    try {
      await tableService.deleteTable(deletingTable.id);
      setDeletingTable(null);
      await fetchTablesSilently();
    } catch (e) {
      setDeleteError(e.message || 'The table could not be deleted.');
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleStatusChange = async (id, status) => {
    const table = tables.find((row) => String(row.id) === String(id));
    const tableNumber = tableService.getCanonicalTableNumber(table?.number || table?.table_number || id);
    try {
      await tableService.updateTableStatus(id, status);
      await fetchTablesSilently();
    } catch (e) {
      await fetchTablesSilently();
      const unfinished = e.code === 'unfinished_orders' || /unfinished orders/i.test(e.message || '');
      const vacating = String(status).toLowerCase() === 'available';
      if (vacating && unfinished) {
        setVacateNotice({
          title: 'Cannot Vacate Table',
          message: 'This table has unfinished orders and cannot be vacated yet.',
          tableNumber,
          showViewOrders: true,
        });
        return;
      }
      setVacateNotice({
        title: vacating ? 'Cannot Vacate Table' : 'Table status could not be changed',
        message: e.message || 'The table status could not be changed.',
        tableNumber,
        showViewOrders: false,
      });
    }
  };

  const sameBranchTables = (branchId) => (branchId ? tables.filter((t) => String(t.branch) === String(branchId)) : tables);

  const startStaffOrder = async ({ orderType, table }) => {
    const targetUrl = isAdmin ? '/admin/pos' : '/employee/pos';
    const bId = table?.branch?.id !== undefined ? table.branch.id : (table?.branch_id !== undefined ? table.branch_id : (table?.branch || selectedBranch));
    const bQuery = (bId && bId !== 'ALL') ? `&branch=${bId}` : '';
    if (orderType === 'DINE_IN' && table?.id) {
      navigate(`${targetUrl}?table=${table.id}${bQuery}`);
    } else {
      const q = (bId && bId !== 'ALL') ? `?type=takeaway&branch=${bId}` : '?type=takeaway';
      navigate(`${targetUrl}${q}`);
    }
  };

  const loadTrackingForTable = async (orderId, table) => {
    setTrackingLoading(true);
    setTrackingTable(table);
    try {
      const { fetchBillPreview, staffJson } = await import('../../services/adminApi');
      let orderData = null;
      try {
        orderData = await staffJson(`/orders/${orderId}/`);
      } catch (e) {
        try {
          orderData = await orderService.getOrderById(orderId);
        } catch (innerErr) {
          orderData = table?.active_order || (orders || []).find(o => String(o.id) === String(orderId)) || null;
        }
      }
      if (!orderData && table?.active_order) {
        orderData = table.active_order;
      }
      let combined = null;
      try {
        combined = await fetchBillPreview(orderId);
      } catch (e) { }

      const rawOrd = orderData || {};
      const mapped = {
        ...rawOrd,
        id: rawOrd.id || orderId,
        table: tableService.getCanonicalTableNumber(table?.number || table?.table_number || table?.id || rawOrd.table),
        tableNumber: tableService.getCanonicalTableNumber(table?.number || table?.table_number || table?.id || rawOrd.table),
        tableLocation: table?.location || table?.area || rawOrd.location || '',
        tableId: table?.id || rawOrd.table_id || rawOrd.tableId || null,
        table_id: table?.id || rawOrd.table_id || rawOrd.tableId || null,
        status: rawOrd.status || rawOrd.backendStatus || 'Pending',
        display_order_number: rawOrd.display_order_number || rawOrd.display_number || String(orderId),
        ...(combined ? {
          combined_items: combined.items,
          items: combined.items || rawOrd.items,
          combined_total: combined.total_amount,
          total: combined.total_amount || rawOrd.total,
          total_amount: combined.total_amount || rawOrd.total_amount,
          combined_items_subtotal: combined.items_subtotal,
          paid_amount: combined.paid_amount,
          balance_due: combined.balance_due,
          has_continuations: combined.has_continuations,
          display_order_number: combined.display_order_number || rawOrd.display_order_number || rawOrd.display_number || String(orderId),
        } : {}),
      };
      setTrackingOrder(mapped);
    } catch (err) {
      console.error('Error loading order for tracking:', err);
      if (table?.active_order) {
        setTrackingOrder({
          ...table.active_order,
          id: orderId,
          table: tableService.getCanonicalTableNumber(table.number || table.table_number || table.id),
          tableNumber: tableService.getCanonicalTableNumber(table.number || table.table_number || table.id),
          tableLocation: table.location || table.area || '',
          tableId: table.id,
          table_id: table.id,
          display_order_number: table.active_order.display_order_number || String(orderId),
        });
      } else {
        const canonTableNum = tableService.getCanonicalTableNumber(table?.number || table?.table_number || table?.id);
        setTableNotice({
          title: 'Order Details Unavailable',
          message: `Failed to load order details for Table ${canonTableNum}. Please check the Orders screen.`,
          tableNumber: canonTableNum,
        });
        setTrackingTable(null);
        setTrackingOrder(null);
      }
    } finally {
      setTrackingLoading(false);
    }
  };

  const handleTrackTableOrder = async (table) => {
    let activeOrderId = table.active_order_id || (table.active_order && table.active_order.id);
    if (!activeOrderId) {
      // Find from orders context if not directly on table
      const activeOrd = (orders || []).find(o => {
        if (!o) return false;
        const isNonTable = String(o.order_type || o.orderType || '').toUpperCase() === 'TAKEAWAY' ||
          String(o.order_type || o.orderType || '').toUpperCase() === 'SELF_SERVICE' ||
          String(o.table || '').toLowerCase() === 'takeaway' ||
          String(o.table || '').toLowerCase() === 'self service';
        if (isNonTable) return false;
        const INACTIVE = ['completed', 'cancelled', 'canceled', 'done', 'settled', 'delivered', 'rejected', 'void'];
        if (INACTIVE.includes(String(o.status || '').toLowerCase().trim())) return false;
        const tableBranchId = String(table.branch_id || (typeof table.branch === 'object' ? table.branch?.id : table.branch) || '').trim();
        const ordBranchId = String(o.branch_id || o.branchId || (typeof o.branch === 'object' ? o.branch?.id : o.branch) || '').trim();
        if (tableBranchId && ordBranchId && tableBranchId !== ordBranchId) return false;
        const tId = String(o.table_id || o.tableId || (typeof o.table === 'object' ? o.table?.id : (typeof o.table === 'number' ? o.table : ''))).trim();
        if (tId) return tId === String(table.id);
        const oCanon = tableService.getCanonicalTableNumber(o.tableNumber || o.table_number || o.table || '');
        const tCanon = tableService.getCanonicalTableNumber(table.number || table.table_number || '');
        return Boolean(oCanon && tCanon && oCanon === tCanon);
      });
      if (activeOrd?.id) {
        activeOrderId = activeOrd.parent_order_id || activeOrd.parent_order || activeOrd.id;
      }
    }

    if (!activeOrderId && (table.status === 'Occupied' || table.status === 'OCCUPIED' || table.is_occupied)) {
      // If table is Occupied, check orders list for the latest non-cancelled session root on this table
      const sessionOrd = (orders || []).find(o => {
        if (!o) return false;
        const isNonTable = String(o.order_type || o.orderType || '').toUpperCase() === 'TAKEAWAY' ||
          String(o.order_type || o.orderType || '').toUpperCase() === 'SELF_SERVICE' ||
          String(o.table || '').toLowerCase() === 'takeaway' ||
          String(o.table || '').toLowerCase() === 'self service';
        if (isNonTable) return false;
        const s = String(o.status || '').toLowerCase().trim();
        if (s === 'cancelled' || s === 'canceled' || s === 'rejected') return false;
        const tableBranchId = String(table.branch_id || (typeof table.branch === 'object' ? table.branch?.id : table.branch) || '').trim();
        const ordBranchId = String(o.branch_id || o.branchId || (typeof o.branch === 'object' ? o.branch?.id : o.branch) || '').trim();
        if (tableBranchId && ordBranchId && tableBranchId !== ordBranchId) return false;
        const tId = String(o.table_id || o.tableId || (typeof o.table === 'object' ? o.table?.id : (typeof o.table === 'number' ? o.table : ''))).trim();
        if (tId) return tId === String(table.id);
        const oCanon = tableService.getCanonicalTableNumber(o.tableNumber || o.table_number || o.table || '');
        const tCanon = tableService.getCanonicalTableNumber(table.number || table.table_number || '');
        return Boolean(oCanon && tCanon && oCanon === tCanon);
      });
      if (sessionOrd?.id) {
        activeOrderId = sessionOrd.parent_order_id || sessionOrd.parent_order || sessionOrd.id;
      }
    }

    if (!activeOrderId) {
      const canonTableNum = tableService.getCanonicalTableNumber(table.number || table.table_number || table.id);
      setTableNotice({
        title: 'Active Order Not Found',
        message: `No active order or dining session could be retrieved for Table ${canonTableNum}. The session may have already been settled or cancelled.`,
        tableNumber: canonTableNum,
      });
      return;
    }
    await loadTrackingForTable(activeOrderId, table);
  };

  const handleContinueFromModal = (ord) => {
    const paySt = String(ord?.payment_status || ord?.paymentStatus || '').toUpperCase();
    const isPaid = ['PAID', 'COUNTER_PAID', 'REFUNDED'].includes(paySt) || Boolean(ord?.is_paid);
    const rawStatus = String(ord?.backendStatus || ord?.status || '').toUpperCase();
    if (rawStatus === 'COMPLETED' || rawStatus === 'CANCELLED' || isPaid) {
      setTableNotice({
        title: isPaid ? 'Session Paid' : 'Session Billed',
        message: 'This order is paid or has already proceeded to bill and cannot accept additional items.',
      });
      return;
    }
    const targetTableId = ord?.tableId || ord?.table_id || trackingTable?.id;
    const targetOrderId = ord?.parent_order_id || ord?.parent_order || ord?.id;
    const targetBranchId = ord?.branch_id || ord?.branchId || (typeof ord?.branch === 'object' ? ord?.branch?.id : ord?.branch) || trackingTable?.branch_id || trackingTable?.branch;
    const rawPhone = ord?.customer_phone || ord?.customerPhone || ord?.customer?.phone || trackingTable?.active_order?.customer_phone || '';
    const rawName = ord?.customer_name || ord?.customerName || ord?.customer?.name || trackingTable?.active_order?.customer_name || '';
    setTrackingTable(null);
    setTrackingOrder(null);
    const targetUrl = isAdmin ? '/admin/pos' : '/employee/pos';
    const params = new URLSearchParams();
    if (targetTableId) params.set('table', targetTableId);
    if (targetOrderId) params.set('order', targetOrderId);
    if (targetBranchId) params.set('branch', targetBranchId);
    params.set('continue', '1');
    if (rawPhone) params.set('phone', rawPhone);
    if (rawName) params.set('name', rawName);
    navigate(`${targetUrl}?${params.toString()}`);
  };

  const handleProceedToBillFromModal = (ord) => {
    setTrackingTable(null);
    setTrackingOrder(null);
    const rootId = ord?.parent_order_id || ord?.parent_order || ord?.id;
    if (!rootId) return;
    const targetUrl = isAdmin ? '/admin/orders' : '/employee/orders';
    navigate(`${targetUrl}?orderId=${rootId}`);
  };

  const handleTakeOrder = async (table) => {
    if (table.is_active === false) {
      setTableNotice({
        title: 'Table Inactive',
        message: 'This table is currently inactive and cannot take a new order.',
      });
      return;
    }
    const targetUrl = isAdmin ? '/admin/pos' : '/employee/pos';
    const targetBranchId = table.branch_id || table.branch || selectedBranch;
    const activeOrderId = table.active_order_id || (table.active_order && table.active_order.id);
    const activePaySt = String(table.active_order?.payment_status || table.active_order?.paymentStatus || '').toUpperCase();
    const isPaid = ['PAID', 'COUNTER_PAID', 'REFUNDED'].includes(activePaySt) || Boolean(table.active_order?.is_paid);
    const rawStatus = String(table.active_order?.status || '').toUpperCase();
    if ((table.status === 'Occupied' || table.status === 'OCCUPIED' || table.is_occupied) && activeOrderId && !isPaid && rawStatus !== 'COMPLETED' && rawStatus !== 'CANCELLED') {
      const activePhone = table.active_order?.customer_phone || table.active_order?.customerPhone || '';
      const activeName = table.active_order?.customer_name || table.active_order?.customerName || '';
      const params = new URLSearchParams();
      params.set('table', table.id);
      params.set('order', activeOrderId);
      if (targetBranchId && targetBranchId !== 'ALL') params.set('branch', targetBranchId);
      params.set('continue', '1');
      if (activePhone) params.set('phone', activePhone);
      if (activeName) params.set('name', activeName);
      navigate(`${targetUrl}?${params.toString()}`);
      return;
    }
    // Bug 8 & 17: Check branch dishes & Global Branch Context Transfer
    try {
      const branchDishesRes = await productService.getDishes({ branch: targetBranchId });
      const branchDishes = Array.isArray(branchDishesRes) 
        ? branchDishesRes 
        : (branchDishesRes?.results || branchDishesRes?.data || []);
      
      if (!branchDishes || branchDishes.length === 0) {
        setTableNotice({
          title: 'No Dishes Configured',
          message: 'Please add dishes to this branch before continuing.',
        });
        return;
      }
    } catch (err) {
      console.warn('Error checking branch dishes:', err);
    }

    // Switch working branch context to the selected table's branch (Bug 17 - Approved Option A)
    if (targetBranchId && targetBranchId !== 'ALL') {
      try {
        if (typeof setWorkingBranchId === 'function') setWorkingBranchId(targetBranchId);
        if (typeof setSelectedBranch === 'function') setSelectedBranch(targetBranchId);
        localStorage.setItem('foodie_selected_branch', String(targetBranchId));
        localStorage.setItem('foodie_working_branch_id', String(targetBranchId));
      } catch (e) {
        console.warn('Could not update working branch context:', e);
      }
    }

    const bQuery = (targetBranchId && targetBranchId !== 'ALL') ? `&branch=${targetBranchId}` : '';
    navigate(`${targetUrl}?table=${table.id}${bQuery}`);
  };

  const handleQrRefresh = (tableId, newStatus) => {
    if (tableId != null) {
      setTables((prev) => prev.map((t) => (t.id === tableId ? { ...t, qr_is_active: newStatus } : t)));
      if (qrModalTable?.id === tableId) {
        setQrModalTable((prev) => (prev ? { ...prev, qr_is_active: newStatus } : prev));
      }
    }
  };

  const [selectedLocation, setSelectedLocation] = useState('ALL');
  const [selectedStatusFilter, setSelectedStatusFilter] = useState('ALL');

  const uniqueLocations = Array.from(new Set((tables || []).map(t => t.location || t.area || 'Indoor').filter(Boolean)));

  const ONGOING_ORDER_STATUSES = ['pending', 'preparing', 'ready', 'serving', 'in_progress', 'accepted'];

  const getActiveOrderForTable = (table) => {
    // 1. Authoritative active order from backend table object
    if (table.active_order) {
      return table.active_order;
    }
    // 2. If table is available, never associate with past closed orders
    if (table.status === 'Available' || table.status === 'AVAILABLE' || table.status === 'Reserved' || table.status === 'RESERVED') {
      return null;
    }
    // 3. Fallback for occupied tables matching loaded orders
    const canonNum = tableService.getCanonicalTableNumber(table.number || table.table_number || table.id);
    const tableIdStr = String(table.id || '').trim();
    return (orders || []).find(o => {
      if (!o) return false;
      const isNonTable = String(o.order_type || o.orderType || '').toUpperCase() === 'TAKEAWAY' ||
        String(o.order_type || o.orderType || '').toUpperCase() === 'SELF_SERVICE' ||
        String(o.table || '').toLowerCase() === 'takeaway' ||
        String(o.table || '').toLowerCase() === 'self service';
      if (isNonTable) return false;
      const s = String(o.status || '').toLowerCase().trim();
      if (!ONGOING_ORDER_STATUSES.includes(s) && s !== 'completed') return false;

      const rawVal = o.tableNumber || o.table_number || o.table_no || (typeof o.table === 'object' ? (o.table?.number || o.table?.table_number || o.table?.id) : o.table);
      const oCanon = tableService.getCanonicalTableNumber(rawVal || '');
      const oTableId = String(o.table_id || o.tableId || (typeof o.table === 'object' ? o.table?.id : (typeof o.table === 'number' ? o.table : ''))).trim();

      return (oCanon && oCanon === canonNum) || (tableIdStr && oTableId && tableIdStr === oTableId);
    });
  };

  const isTableOccupied = (t) => {
    // The backend DiningTable.status and has_active_order is the single authoritative source of truth.
    // An Available table is clean and available - never override with stale orders from previous screens.
    return t.status === 'Occupied' || t.status === 'OCCUPIED' || Boolean(t.is_occupied) || Boolean(t.has_active_order);
  };

  const availableCount = tables.filter(t => !isTableOccupied(t) && t.status !== 'Inactive').length;
  const occupiedCount = tables.filter(t => isTableOccupied(t)).length;

  const [searchQuery, setSearchQuery] = useState('');

  const filteredTables = tables.filter((t) => {
    if (targetBranchId && targetBranchId !== 'ALL') {
      const bId = t.branch?.id !== undefined ? t.branch.id : (t.branch_id !== undefined ? t.branch_id : t.branch);
      if (bId !== null && bId !== undefined && String(bId) !== String(targetBranchId)) return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const num = String(t.number || t.table_number || '').toLowerCase();
      const loc = String(t.location || t.area || '').toLowerCase();
      if (!num.includes(q) && !loc.includes(q) && !('t' + num).includes(q)) return false;
    }
    if (selectedLocation !== 'ALL') {
      const loc = t.location || t.area || 'Indoor';
      if (loc !== selectedLocation) return false;
    }
    const occupied = isTableOccupied(t);
    if (selectedStatusFilter === 'available') {
      return !occupied;
    }
    if (selectedStatusFilter === 'occupied') {
      return occupied;
    }
    if (isAvailableOnly) {
      return !occupied;
    }
    return true;
  });

  const branchGroups = filteredTables.reduce((groups, t) => {
    const bId = t.branch?.id !== undefined ? t.branch.id : (t.branch_id !== undefined ? t.branch_id : t.branch);
    const key = String(bId || '');
    const bName = t.branch?.name || t.branch_name || (branches.find(b => String(b.id) === String(bId))?.name) || 'Branch';
    if (!groups.has(key)) groups.set(key, { name: bName, tables: [] });
    groups.get(key).tables.push(t);
    return groups;
  }, new Map());
  const showBranchHeadings = isAllBranchesMode || selectedBranch === 'ALL' || branchGroups.size > 1 || Boolean(searchQuery.trim());
  const [expandedTableBranches, setExpandedTableBranches] = useState({});

  useEffect(() => {
    if (!showBranchHeadings || branchGroups.size === 0) return;
    const keys = Array.from(branchGroups.keys());
    setExpandedTableBranches((prev) => {
      const hasValidExpanded = keys.some((k) => Boolean(prev[k]));
      if (hasValidExpanded) return prev;
      return { [keys[0]]: true };
    });
  }, [showBranchHeadings, branchGroups.size, selectedBranch]);

  const toggleTableBranchAccordion = (branchKey) => {
    setExpandedTableBranches((prev) => ({
      ...prev,
      [branchKey]: !prev[branchKey],
    }));
  };

  if ((loading || branchesLoading) && (!tables || tables.length === 0)) {
    return (
      <AdminLayout contentClassName="p-0">
        <div className="tables-page-container">
          <Loader />
        </div>
      </AdminLayout>
    );
  }

  if (!hasBranches) {
    return (
      <AdminLayout contentClassName="p-0">
        <div className="tables-page-container">
          <PageHeader title="Manage Tables" showBackButton />
          <BranchRequiredState />
        </div>
      </AdminLayout>
    );
  }

  const handleTakeawayOrder = async () => {
    if (!hasDishes) {
      setTableNotice({
        title: 'Takeaway Ordering Unavailable',
        message: 'Takeaway ordering is unavailable because no dishes are currently available.',
      });
      return;
    }
    try {
      await startStaffOrder({ orderType: 'TAKEAWAY' });
    } catch (err) {
      setTableNotice({
        title: 'Takeaway Order Error',
        message: err.message || 'Takeaway ordering could not be started.',
      });
    }
  };

  if (!loading && tablesLoadError) {
    return (
      <AdminLayout contentClassName="p-0">
        <div className="tables-page-container">
          <PageHeader title="Manage Tables" showBackButton />
          <EmptyState
            title="Tables could not be loaded"
            description={tablesLoadError}
            icon="bi-exclamation-triangle"
          />
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout contentClassName="p-0">
      <div className="tables-page-container">
        <PageHeader
          title="Tables"
          showBackButton
          actions={
            <div className="d-flex align-items-center gap-3 flex-wrap flex-md-nowrap">
              {(tables || []).length > 0 && (
                <SearchBar
                  placeholder="Search table (e.g., T1)..."
                  value={searchQuery}
                  onChange={setSearchQuery}
                  records={(tables || []).map(t => {
                    const bId = t.branch?.id || t.branch_id || t.branchId || t.branch;
                    const bObj = (branches || []).find(b => String(b.id) === String(bId));
                    const bName = t.branch_name || t.branchName || bObj?.name || (bId ? `Branch #${bId}` : '');
                    const canonicalNum = tableService.getCanonicalTableNumber(t.number || t.table_number || t.id);
                    return {
                      id: t.id,
                      label: canonicalNum,
                      title: `Table ${canonicalNum}`,
                      subtitle: `${bName ? `Branch: ${bName} • ` : ''}${t.location || 'Indoor'} • ${t.capacity || 4} Seats`,
                      searchText: `Table ${canonicalNum} ${bName} ${t.location || ''}`,
                    };
                  })}
                  style={{ width: 'min(280px, 100%)', minHeight: '42px' }}
                />
              )}
              {isAdmin && hasBranches && !isSelectedBranchReadOnly && (
                <Button
                  onClick={() => setIsAddOpen(true)}
                  variant="primary"
                  className="d-flex align-items-center gap-2 py-2 px-3.5 rounded-pill fw-bold shadow-xs ms-2 text-nowrap flex-shrink-0"
                  style={{ height: '42px', fontSize: '13px', whiteSpace: 'nowrap' }}
                >
                  <FiPlus className="flex-shrink-0" /> Add Table
                </Button>
              )}
            </div>
          }
        />



        {/* 2 KPI Stat Cards & Filter Toolbar (Hidden when 0 tables exist) */}
        {tables.length > 0 && (
        <div className="row g-3 mb-4 align-items-center">
          {/* Stat Card 1: Available Tables */}
          <div className="col-12 col-sm-6 col-lg-3">
            <div
              className="card h-100 p-3 rounded-4 shadow-xs border bg-white d-flex flex-row align-items-center gap-3 transition-all"
              style={{
                borderColor: selectedStatusFilter === 'available' ? '#16A34A' : '#E2E8F0',
                cursor: 'pointer',
                backgroundColor: selectedStatusFilter === 'available' ? '#F6FBF7' : '#FFFFFF'
              }}
              onClick={() => setSelectedStatusFilter(selectedStatusFilter === 'available' ? 'ALL' : 'available')}
            >
              <div
                className="rounded-circle d-flex align-items-center justify-content-center flex-shrink-0"
                style={{ width: '48px', height: '48px', backgroundColor: '#DCFCE7', color: '#16A34A' }}
              >
                <svg width="24" height="20" viewBox="0 0 24 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <ellipse cx="12" cy="7" rx="10" ry="4" />
                  <path d="M5 9V17" />
                  <path d="M19 9V17" />
                  <path d="M12 11V18" />
                </svg>
              </div>
              <div className="flex-grow-1 text-start">
                <div className="text-secondary small fw-medium" style={{ fontSize: '12px' }}>Available Tables</div>
                <div className="fw-bold text-dark fs-3 mb-0.5">{availableCount}</div>
                <span className="badge rounded-pill fw-bold p-1 d-inline-flex align-items-center justify-content-center" style={{ width: "20px", height: "20px", backgroundColor: "#DCFCE7" }} title="Available"><span className="rounded-circle" style={{ width: "6px", height: "6px", backgroundColor: "#16A34A" }}></span></span>
              </div>
            </div>
          </div>

          {/* Stat Card 2: Occupied Tables */}
          <div className="col-12 col-sm-6 col-lg-3">
            <div
              className="card h-100 p-3 rounded-4 shadow-xs border bg-white d-flex flex-row align-items-center gap-3 transition-all"
              style={{
                borderColor: selectedStatusFilter === 'occupied' ? '#DC2626' : '#E2E8F0',
                cursor: 'pointer',
                backgroundColor: selectedStatusFilter === 'occupied' ? '#FFF6F6' : '#FFFFFF'
              }}
              onClick={() => setSelectedStatusFilter(selectedStatusFilter === 'occupied' ? 'ALL' : 'occupied')}
            >
              <div
                className="rounded-circle d-flex align-items-center justify-content-center flex-shrink-0"
                style={{ width: '48px', height: '48px', backgroundColor: '#FEE2E2', color: '#DC2626' }}
              >
                <svg width="24" height="20" viewBox="0 0 24 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <ellipse cx="12" cy="7" rx="10" ry="4" />
                  <path d="M5 9V17" />
                  <path d="M19 9V17" />
                  <path d="M12 11V18" />
                </svg>
              </div>
              <div className="flex-grow-1 text-start">
                <div className="text-secondary small fw-medium" style={{ fontSize: '12px' }}>Occupied Tables</div>
                <div className="fw-bold text-dark fs-3 mb-0.5">{occupiedCount}</div>
                <span className="badge rounded-pill fw-bold p-1 d-inline-flex align-items-center justify-content-center" style={{ width: "20px", height: "20px", backgroundColor: "#FEE2E2" }} title="Occupied"><span className="rounded-circle" style={{ width: "6px", height: "6px", backgroundColor: "#DC2626" }}></span></span>
              </div>
            </div>
          </div>

        </div>
        )}

        {/* Grid */}
        {loading ? (
          <Loader />
        ) : tablesLoadError ? (
          <EmptyState
            title="Tables could not be loaded"
            description={tablesLoadError}
            icon="bi-exclamation-triangle"
          />
        ) : filteredTables.length === 0 ? (
          <EmptyState
            title="No Tables Found"
            description="There are no available tables right now."
            icon="bi-border-all"
          />
        ) : (
          Array.from(branchGroups.entries()).map(([branchKey, group]) => {
            const isBranchExpanded = !showBranchHeadings || Boolean(expandedTableBranches[branchKey]);
            const renderTablesGrid = () => (
              <div className="tables-grid">
                {group.tables.map((table) => {
                  const activeOrderForTable = getActiveOrderForTable(table);
                  const isTableOccupiedWithOrder = isTableOccupied(table);
                  const effectiveTable = {
                    ...table,
                    status: isTableOccupiedWithOrder ? 'Occupied' : (table.status === 'Reserved' ? 'Reserved' : 'Available')
                  };
                  return (
                    <TableCard
                      key={table.id}
                      table={effectiveTable}
                      onSelect={isSelectedBranchReadOnly ? undefined : handleTakeOrder}
                      onTrackOrder={handleTrackTableOrder}
                      onOrderAgain={isSelectedBranchReadOnly ? undefined : handleTakeOrder}
                      onStatusChange={isSelectedBranchReadOnly ? undefined : handleStatusChange}
                      onEdit={isSelectedBranchReadOnly ? undefined : (t) => setEditingTable(t)}
                      onDelete={isSelectedBranchReadOnly ? undefined : (t) => { setDeleteError(''); setDeletingTable(t); }}
                      onViewQR={(t) => setQrModalTable(t)}
                      isAdmin={canManageTables}
                      showActions={canManageTables && !isSelectedBranchReadOnly}
                      hasDishes={hasDishes}
                      hasActiveOrder={isTableOccupiedWithOrder}
                    />
                  );
                })}
              </div>
            );

            if (!showBranchHeadings) {
              return (
                <div key={branchKey} style={{ marginBottom: '24px' }}>
                  {renderTablesGrid()}
                </div>
              );
            }

            return (
              <div
                key={branchKey}
                className="card rounded-4 border shadow-xs overflow-hidden bg-white mb-3"
                style={{ borderColor: '#E2E8F0' }}
                data-testid={`tables-branch-accordion-${branchKey}`}
              >
                <button
                  type="button"
                  onClick={() => toggleTableBranchAccordion(branchKey)}
                  aria-expanded={isBranchExpanded}
                  className="btn w-100 card-header bg-light d-flex align-items-center justify-content-between p-3 border-0 text-start user-select-none"
                  style={{ cursor: 'pointer', backgroundColor: '#F8FAFC' }}
                >
                  <div className="d-flex align-items-center gap-2.5">
                    <span className="text-secondary d-inline-flex align-items-center">
                      {isBranchExpanded ? <FiChevronDown size={18} /> : <FiChevronRight size={18} />}
                    </span>
                    <h6 className="fw-bold mb-0 text-dark">{group.name}</h6>
                    <span className="badge rounded-pill bg-white text-secondary border px-2.5 py-1 fw-semibold" style={{ fontSize: '11.5px' }}>
                      {group.tables.length} {group.tables.length === 1 ? 'Table' : 'Tables'}
                    </span>
                  </div>
                  <span className="small text-muted fw-semibold">
                    {isBranchExpanded ? 'Collapse' : 'Expand'}
                  </span>
                </button>
                {isBranchExpanded && (
                  <div className="card-body p-3">
                    {renderTablesGrid()}
                  </div>
                )}
              </div>
            );
          })
        )}

        {/* Modals */}
        {isAdmin && isAddOpen && (
          <AddTableModal
            isOpen={isAddOpen}
            existingTables={sameBranchTables(targetBranchId)}
            branches={branches}
            initialBranchId={targetBranchId}
            isSuperAdmin={isSuperAdmin}
            onClose={() => setIsAddOpen(false)}
            onAdd={handleAddTable}
          />
        )}

        {isAdmin && editingTable && (
          <EditTableModal
            isOpen={!!editingTable}
            table={editingTable}
            existingTables={sameBranchTables(editingTable.branch)}
            onClose={() => setEditingTable(null)}
            onSave={handleEditSave}
          />
        )}

        {qrEnabled && qrModalTable && (
          <QRDisplayModal
            isOpen={!!qrModalTable}
            table={qrModalTable}
            onClose={() => setQrModalTable(null)}
            onRefresh={handleQrRefresh}
          />
        )}

        {isAdmin && deletingTable && (
          <ConfirmModal
            isOpen={!!deletingTable}
            title="Delete Table"
            message={deleteError
              ? deleteError
              : `Delete Table ${deletingTable.number || deletingTable.id}? Past orders keep the table number. A table with an order in progress cannot be deleted.`}
            confirmText="Delete Table"
            loading={deleteBusy}
            onConfirm={handleDeleteConfirm}
            onClose={() => { if (!deleteBusy) { setDeletingTable(null); setDeleteError(''); } }}
          />
        )}

        <Modal
          isOpen={Boolean(vacateNotice)}
          title={vacateNotice?.title || 'Cannot Vacate Table'}
          onClose={() => setVacateNotice(null)}
          size="sm"
          footerActions={(
            <>
              {vacateNotice?.showViewOrders && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setVacateNotice(null);
                    navigate(user?.role === 'admin' ? '/admin/kitchen' : '/employee/kitchen');
                  }}
                >
                  View Orders
                </Button>
              )}
              <Button variant="primary" onClick={() => setVacateNotice(null)}>
                Close
              </Button>
            </>
          )}
        >
          <div className="text-center px-2">
            <div className="d-inline-flex align-items-center justify-content-center rounded-circle mb-3" style={{ width: 56, height: 56, background: '#fee2e2' }}>
              <FiAlertTriangle size={28} className="text-danger" />
            </div>
            <p className="text-secondary small mb-2">{vacateNotice?.message}</p>
            {vacateNotice?.tableNumber && (
              <p className="fw-bold text-dark mb-0">Table {vacateNotice.tableNumber}</p>
            )}
          </div>
        </Modal>

        <Modal
          isOpen={Boolean(tableNotice)}
          title={tableNotice?.title || 'Table Notice'}
          onClose={() => setTableNotice(null)}
          size="sm"
          footerActions={(
            <Button variant="primary" onClick={() => setTableNotice(null)}>
              Close
            </Button>
          )}
        >
          <div className="text-center px-2">
            <div className="d-inline-flex align-items-center justify-content-center rounded-circle mb-3" style={{ width: 56, height: 56, background: '#fee2e2' }}>
              <FiAlertTriangle size={28} className="text-danger" />
            </div>
            <p className="text-secondary small mb-2">{tableNotice?.message}</p>
            {tableNotice?.tableNumber && (
              <p className="fw-bold text-dark mb-0">Table {tableNotice.tableNumber}</p>
            )}
          </div>
        </Modal>

        {/* Order Details Popup Modal (Triggered by Eye Icon on Occupied Tables) */}
        {trackingTable && trackingOrder && (
          <OrderDetailsModal
            isOpen={Boolean(trackingTable && trackingOrder)}
            order={trackingOrder}
            onClose={() => {
              setTrackingTable(null);
              setTrackingOrder(null);
            }}
            onStatusChange={async () => {
              fetchTables();
              setTrackingTable(null);
              setTrackingOrder(null);
            }}
            onContinueOrder={handleContinueFromModal}
            onViewEBill={(ord) => setViewingBillOrder(ord)}
            onOrderUpdated={() => fetchTables()}
          />
        )}

        {/* Combined E-Bill Modal */}
        {viewingBillOrder && (
          <EBillModal
            isOpen={Boolean(viewingBillOrder)}
            order={viewingBillOrder}
            onClose={() => setViewingBillOrder(null)}
            onProceedToBill={async (ord) => {
              const targetOrder = ord || viewingBillOrder;
              if (!targetOrder) return;
              const targetId = targetOrder.backendOrderId || targetOrder.id || targetOrder.order_id;
              if (!targetId) return;
              try {
                const { proceedToBill } = await import('../../services/adminApi');
                await proceedToBill(targetId);
                window.dispatchEvent(new CustomEvent('foodie_orders_updated', { detail: { orderId: targetId, status: 'Completed' } }));
                window.dispatchEvent(new CustomEvent('foodie_tables_updated', { detail: { orderId: targetId } }));
                fetchTables();
                setViewingBillOrder(prev => prev ? { ...prev, status: 'Completed', backendStatus: 'COMPLETED' } : null);
                setTableNotice({
                  title: 'Order Completed',
                  message: `Order #${formatOrderDisplayNumber(targetOrder, targetId)} has been marked as Completed.`,
                });
              } catch (err) {
                console.error('Failed to complete order on Proceed to Bill:', err);
                const msg = err?.response?.data?.detail || err?.message || 'Could not complete order.';
                setTableNotice({
                  title: 'Proceed to Bill Error',
                  message: msg,
                });
                throw err;
              }
            }}
          />
        )}
      </div>
    </AdminLayout>
  );
};
export default Tables;


