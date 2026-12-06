import React, { useContext, useState, useEffect, useRef } from 'react';
import Sidebar from './Sidebar';
import { AppContext } from '../../context/AppContext';
import { useAuth } from '../../hooks/useAuth';
import { FiAlignLeft, FiBell, FiChevronDown, FiLogOut, FiShoppingBag, FiX, FiSearch, FiMapPin, FiLock, FiShield, FiCheckCircle } from 'react-icons/fi';
import { useBranch } from '../../context/BranchContext';
import { getSelectedAdminBranch, staffJson } from '../../services/adminApi';
import { useNavigate } from 'react-router-dom';
import { orderService } from '../../services/orderService';
import { formatOrderDisplayNumber } from '../../utils/orderNumber';

export const AdminLayout = ({ children, fullHeight = false, contentClassName = "" }) => {
  const { toggleSidebar, notifications, markAllRead, markAsRead, clearAll } = useContext(AppContext);
  const { user, logout, refreshStaffProfile } = useAuth();
  const navigate = useNavigate();
  const [showProfileDropdown, setShowProfileDropdown] = useState(false);
  const [showNotifDropdown, setShowNotifDropdown] = useState(false);

  // Super Admin / Staff Password Change Modal State (Sprint H.6)
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [passwordForm, setPasswordForm] = useState({ current_password: '', new_password: '', confirm_password: '' });
  const [passwordErrors, setPasswordErrors] = useState({});
  const [passwordNotice, setPasswordNotice] = useState('');
  const [passwordSubmitting, setPasswordSubmitting] = useState(false);

  const [toastOrder, setToastOrder] = useState(null);
  const knownNotifIdsRef = useRef(null);
  const [operationalOrderKeys, setOperationalOrderKeys] = useState(null);

  const { sidebarCollapsed } = useContext(AppContext);
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' ? window.innerWidth < 992 : false);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 992);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const sidebarWidth = isMobile ? '0px' : (sidebarCollapsed ? '70px' : '250px');

  const {
    selectedBranch,
    setSelectedBranch,
    branches,
    primaryBranch,
    isSuperAdmin,
    getWorkingBranchId,
    getWorkingBranchName,
  } = useBranch();

  useEffect(() => {
    let mounted = true;
    const syncOperationalOrders = async () => {
      try {
        const list = await orderService.getOrders();
        if (!mounted || !Array.isArray(list)) return;
        const activeStatuses = new Set(['pending', 'confirmed', 'placed', 'new', 'created', 'preparing', 'cooking', 'accepted', 'in_kitchen', 'ready', 'serving', 'served']);
        const keys = new Set();
        list.forEach((o) => {
          const st = String(o.status || o.backendStatus || '').toLowerCase().trim();
          if (!activeStatuses.has(st)) return;
          if (o.id != null) keys.add(String(o.id));
          const disp = formatOrderDisplayNumber(o);
          if (disp) keys.add(String(disp));
          if (o.display_order_number) keys.add(String(o.display_order_number));
          if (o.orderNumber) keys.add(String(o.orderNumber));
          if (o.order_number) keys.add(String(o.order_number));
        });
        setOperationalOrderKeys(keys);
      } catch (e) {
        // Keep previous keys on transient error
      }
    };
    syncOperationalOrders();
    const handleOrdersUpdated = () => syncOperationalOrders();
    window.addEventListener('foodie_orders_updated', handleOrdersUpdated);
    return () => {
      mounted = false;
      window.removeEventListener('foodie_orders_updated', handleOrdersUpdated);
    };
  }, [selectedBranch]);

  const isAggregationPage =
    window.location.pathname.includes('/dashboard') ||
    window.location.pathname.includes('/admin/analytics') ||
    window.location.pathname.includes('/admin/reports');

  const activeBranches = React.useMemo(() => {
    if (!Array.isArray(branches)) return [];
    return branches.filter((b) => b && (b.status === 'Active' || b.is_active !== false));
  }, [branches]);

  const workingBranchName = getWorkingBranchName(isAggregationPage);
  const workingBranchId = getWorkingBranchId(isAggregationPage);

  // Sync profile on mount and window focus to guarantee fresh branch assignments
  useEffect(() => {
    if (typeof refreshStaffProfile === 'function') {
      refreshStaffProfile();
    }
    const handleFocus = () => {
      if (typeof refreshStaffProfile === 'function') {
        refreshStaffProfile();
      }
    };
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, []);

  // Filter notifications by branch context AND current operational workflow (Bug 13)
  const branchFilteredNotifications = React.useMemo(() => {
    if (!notifications) return [];
    const effectiveBranch = isSuperAdmin ? selectedBranch : (user?.branchId || selectedBranch);
    return notifications.filter((n) => {
      const nBranch = n.branchId || n.branch_id;
      if (effectiveBranch && effectiveBranch !== 'ALL') {
        if (!nBranch && !isSuperAdmin) return false;
        if (nBranch && String(nBranch) !== String(effectiveBranch)) return false;
      } else if (!isSuperAdmin) {
        return false;
      }

      // Bug 13: Only show order notifications when the order exists in current operational workflow
      const textMatch = n.text && String(n.text).match(/Order #([^\s!]+)/i)?.[1];
      const notifOrderId = n.orderId != null ? String(n.orderId) : null;
      const notifOrderNum = n.orderNumber != null ? formatOrderDisplayNumber(String(n.orderNumber)) : (textMatch ? formatOrderDisplayNumber(textMatch) : null);

      if (notifOrderId || notifOrderNum) {
        if (operationalOrderKeys === null) return false;
        const hasId = notifOrderId && operationalOrderKeys.has(notifOrderId);
        const hasNum = notifOrderNum && operationalOrderKeys.has(notifOrderNum);
        if (!hasId && !hasNum) return false;
      }

      return true;
    });
  }, [notifications, selectedBranch, isSuperAdmin, user?.branchId, operationalOrderKeys]);

  const unreadCount = branchFilteredNotifications.filter(n => !n.read).length;

  const currentBranchObj = branches.find(b => String(b.id) === String(selectedBranch));
  const assignedBranchObj = branches.find(b => String(b.id) === String(user?.branchId || user?.branch)) || currentBranchObj;
  const assignedBranchName = user?.branchName || assignedBranchObj?.name || '';
  const assignedBranchCode = assignedBranchObj?.code || '';
  const activeBranchText = isSuperAdmin
    ? (selectedBranch === 'ALL' || !selectedBranch
      ? 'All Branches'
      : (currentBranchObj ? `${currentBranchObj.name} (${currentBranchObj.code})` : (branches.length === 0 ? 'All Branches' : 'All Branches')))
    : (assignedBranchName ? (assignedBranchCode ? `${assignedBranchName} (${assignedBranchCode})` : assignedBranchName) : (currentBranchObj ? `${currentBranchObj.name} (${currentBranchObj.code})` : ''));

  useEffect(() => {
    if (!notifications || notifications.length === 0) return;
    if (user?.role === 'employee') return;

    if (knownNotifIdsRef.current === null) {
      knownNotifIdsRef.current = new Set(notifications.map(n => String(n.id)));
      return;
    }

    const newUnreadNotif = notifications.find(n => !n.read && !knownNotifIdsRef.current.has(String(n.id)));

    if (newUnreadNotif) {
      knownNotifIdsRef.current.add(String(newUnreadNotif.id));
      const matchId = newUnreadNotif.text.match(/Order #(\d+)/i);
      const matchTable = newUnreadNotif.text.match(/Table:\s*([^,]+)/i);
      const matchTotal = newUnreadNotif.text.match(/Total:\s*₹?([\d.]+)/i);

      setToastOrder({
        id: matchId ? matchId[1] : 'New',
        table: matchTable ? matchTable[1].trim() : 'N/A',
        totalAmount: matchTotal ? matchTotal[1].trim() : 0
      });
    }
  }, [notifications]);

  // Auto-dismiss live order notification toast after 5 seconds
  useEffect(() => {
    if (!toastOrder) return;
    const timer = setTimeout(() => {
      setToastOrder(null);
    }, 5000);
    return () => clearTimeout(timer);
  }, [toastOrder]);

  const handleLogout = () => {
    setShowProfileDropdown(false);
    logout({ scope: 'staff' });
    navigate('/admin/login', { replace: true });
  };

  // Enforce light appearance for Admin portal
  useEffect(() => {
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-bs-theme');
  }, []);

  return (
    <div className="admin-wrapper bg-light position-relative">
      <Sidebar />

      {/* Floating Live New Order Toast Alert (Top-Right) */}
      {toastOrder && (
        <div
          className="position-fixed top-0 end-0 m-3 m-sm-4 p-3 bg-dark text-white rounded-4 shadow-lg d-flex align-items-center justify-content-between gap-3 border border-secondary"
          style={{ zIndex: 9999, width: 'min(360px, calc(100vw - 24px))', animation: 'fadeInDown 0.3s ease' }}
        >
          <div className="d-flex align-items-center gap-3">
            <div className="bg-danger text-white rounded-circle p-2 d-flex align-items-center justify-content-center">
              <FiShoppingBag size={20} />
            </div>
            <div>
              <div className="fw-bold fs-6">New Order #{formatOrderDisplayNumber(toastOrder, toastOrder.id)}!</div>
              <div className="small text-white-50" style={{ fontSize: '11px' }}>
                Table: {toastOrder.table || 'N/A'} | Total: ₹{toastOrder.totalAmount || toastOrder.total_amount || 0}
              </div>
            </div>
          </div>
          <div className="d-flex align-items-center gap-1">
            <button
              onClick={() => {
                setToastOrder(null);
                navigate('/admin/orders');
              }}
              className="btn btn-sm btn-danger rounded-pill px-3 py-1 fw-bold"
              style={{ fontSize: '11px' }}
            >
              View
            </button>
            <button
              onClick={() => setToastOrder(null)}
              className="btn btn-link text-white-50 p-1 border-0"
            >
              <FiX size={16} />
            </button>
          </div>
        </div>
      )}

      <div
        className={`flex-grow-1 d-flex flex-column ${fullHeight ? 'admin-main-fullheight' : 'min-vh-100'} admin-main-content`}
        style={{
          marginLeft: isMobile ? '0px' : sidebarWidth,
          minWidth: 0,
          overflowX: 'hidden',
          transition: 'margin-left 0.2s ease'
        }}
      >
        {/* Admin Header */}
        <header className="admin-header shadow-sm position-relative flex-shrink-0 d-flex align-items-center justify-content-between px-2 px-sm-3 px-md-4 py-2" style={{ minHeight: '60px', backgroundColor: 'var(--surface-color)', borderBottom: '1px solid var(--border-color)' }}>
          <div className="d-flex align-items-center gap-2 gap-sm-3" style={{ minWidth: 0 }}>
            <button
              className="btn border-0 text-secondary p-1.5 d-flex align-items-center justify-content-center rounded-circle flex-shrink-0"
              onClick={toggleSidebar}
              title="Toggle Navigation Menu"
              aria-label="Toggle Navigation Menu"
              style={{ width: '38px', height: '38px' }}
            >
              <FiAlignLeft size={22} />
            </button>

            {/* Master Working Branch Display / Selector */}
            <div className="d-flex align-items-center gap-2" style={{ minWidth: 0, maxWidth: '100%' }}>
              <div
                className="d-flex align-items-center flex-nowrap gap-2 px-2.5 px-sm-3 rounded-pill border shadow-xs bg-white"
                style={{
                  height: '38px',
                  minWidth: 0,
                  maxWidth: '100%',
                  borderColor: 'var(--border-color, #E2E8F0)',
                  backgroundColor: 'var(--surface-color, #FFFFFF)'
                }}
              >
                <FiMapPin className="text-danger flex-shrink-0" size={16} aria-hidden="true" />
                {isSuperAdmin && (branches || []).length === 0 ? (
                  <button
                    type="button"
                    onClick={() => navigate('/admin/branches')}
                    className="btn btn-link p-0 fw-bold text-danger text-decoration-none d-inline-flex align-items-center gap-1 text-nowrap"
                    style={{ fontSize: '13px' }}
                    title="Create your first branch"
                  >
                    Create Branch
                  </button>
                ) : (
                  <>
                    <span className="text-secondary fw-semibold small d-none d-sm-inline flex-shrink-0" style={{ fontSize: '12.5px', whiteSpace: 'nowrap' }}>
                      Working Branch:
                    </span>
                    {isSuperAdmin && activeBranches.length > 1 ? (
                      <select
                        value={selectedBranch}
                        onChange={(e) => setSelectedBranch(e.target.value)}
                        className="form-select form-select-sm border-0 bg-transparent fw-bold text-dark ps-2 py-1 shadow-none text-truncate"
                        style={{
                          width: 'auto',
                          fontSize: '13px',
                          height: '34px',
                          minWidth: 0,
                          maxWidth: isMobile ? '130px' : '220px',
                          paddingRight: '32px',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          cursor: 'pointer',
                          outline: 'none',
                        }}
                        aria-label="Select Working Branch"
                        title="Switch Working Branch"
                      >
                        <option value="ALL" style={{ padding: '8px 12px' }}>All Branches</option>
                        {primaryBranch && (
                          <option value={String(primaryBranch.id)} style={{ padding: '8px 12px' }}>
                            {primaryBranch.name?.toLowerCase().includes('headquarters')
                              ? primaryBranch.name
                              : `${primaryBranch.name} (Headquarters)`}
                          </option>
                        )}
                        {activeBranches
                          .filter(b => !primaryBranch || String(b.id) !== String(primaryBranch.id))
                          .map(b => (
                            <option key={b.id} value={String(b.id)} style={{ padding: '8px 12px' }}>
                              {b.name}
                            </option>
                          ))}
                      </select>
                    ) : (
                      <span
                        className="fw-bold text-dark text-truncate"
                        style={{
                          fontSize: '13px',
                          minWidth: 0,
                          maxWidth: isMobile ? '130px' : '220px',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          letterSpacing: '-0.2px'
                        }}
                        title={workingBranchName}
                      >
                        {workingBranchName}
                      </span>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="d-flex align-items-center gap-2 gap-md-3">

            {/* Notification Badge & Dropdown */}
            {user?.role !== 'employee' && (
              <div className="position-relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowNotifDropdown(!showNotifDropdown);
                    setShowProfileDropdown(false);
                  }}
                  className="btn rounded-circle border position-relative d-inline-flex align-items-center justify-content-center shadow-2xs transition-all"
                  style={{
                    width: '38px',
                    height: '38px',
                    backgroundColor: showNotifDropdown ? '#FEE2E2' : '#F8FAFC',
                    borderColor: showNotifDropdown ? '#FCA5A5' : '#E2E8F0',
                    color: showNotifDropdown ? '#DC2626' : '#334155',
                    padding: 0
                  }}
                  title="Notifications"
                  aria-label="Notifications"
                >
                  <FiBell size={18} strokeWidth={2.2} />
                  {unreadCount > 0 && (
                    <span
                      className="position-absolute rounded-circle bg-danger border border-2 border-white"
                      style={{ top: '2px', right: '2px', width: '10px', height: '10px' }}
                    >
                      <span className="visually-hidden">{unreadCount} unread notifications</span>
                    </span>
                  )}
                </button>

                {/* Notification Dropdown Popup Menu */}
                {showNotifDropdown && (
                  <>
                    <div
                      className="position-fixed top-0 start-0 w-100 h-100"
                      style={{ zIndex: 999, cursor: 'default' }}
                      onClick={() => setShowNotifDropdown(false)}
                    />
                    <div
                      className="dropdown-menu show position-absolute end-0 mt-2 shadow-lg border-0 p-3 rounded-4 bg-white text-start"
                      style={{ minWidth: isMobile ? '280px' : '320px', maxWidth: 'calc(100vw - 20px)', zIndex: 1000, top: '100%', backgroundColor: 'var(--surface-color)' }}
                    >
                      <div className="d-flex align-items-center justify-content-between border-bottom pb-2 mb-2">
                        <div className="fw-bold text-dark fs-6 d-flex align-items-center gap-2">
                          <span>Notifications</span>
                          {unreadCount > 0 && (
                            <span className="badge bg-danger rounded-pill px-2 py-0.5" style={{ fontSize: '10px' }}>
                              {unreadCount} new
                            </span>
                          )}
                        </div>
                        <div className="d-flex align-items-center gap-2">
                          {unreadCount > 0 && (
                            <button
                              type="button"
                              onClick={() => markAllRead && markAllRead()}
                              className="btn btn-link btn-sm text-danger p-0 text-decoration-none fw-semibold"
                              style={{ fontSize: '11px' }}
                            >
                              Mark all read
                            </button>
                          )}
                          {notifications.length > 0 && (
                            <button
                              type="button"
                              onClick={() => clearAll && clearAll()}
                              className="btn btn-link btn-sm text-secondary p-0 text-decoration-none fw-semibold"
                              style={{ fontSize: '11px' }}
                            >
                              Clear all
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="d-flex flex-column gap-3 p-1" style={{ maxHeight: '360px', overflowY: 'auto' }}>
                        {branchFilteredNotifications.length === 0 ? (
                          <div className="text-center py-4 text-secondary small">
                            <FiBell size={28} className="text-muted mb-2 opacity-50 d-block mx-auto" />
                            No notifications yet
                          </div>
                        ) : (
                          branchFilteredNotifications.map((n) => (
                            <div
                              key={n.id}
                              onClick={() => {
                                if (markAsRead) markAsRead(n.id);
                                setShowNotifDropdown(false);
                                navigate('/admin/orders');
                              }}
                              className={`p-3 rounded-3 border transition-all cursor-pointer shadow-xs mb-1.5 ${!n.read ? 'bg-light-subtle border-danger-subtle' : 'border-light-subtle opacity-75'
                                }`}
                              style={{
                                cursor: 'pointer',
                                backgroundColor: !n.read ? 'rgba(242, 13, 45, 0.04)' : '#FFFFFF'
                              }}
                            >
                              <div className="d-flex align-items-start gap-2.5">
                                <div className={`p-2 rounded-circle flex-shrink-0 ${!n.read ? 'bg-danger-subtle text-danger' : 'bg-secondary-subtle text-secondary'}`}>
                                  <FiShoppingBag size={15} />
                                </div>
                                <div className="flex-grow-1 min-w-0" style={{ fontSize: '12px' }}>
                                  <div className={`fw-semibold ${!n.read ? 'text-dark' : 'text-secondary'}`} style={{ lineHeight: '1.4' }}>
                                    {n.text}
                                  </div>
                                  <div className="text-muted mt-1.5" style={{ fontSize: '10.5px' }}>
                                    {n.date ? new Date(n.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Just now'}
                                  </div>
                                </div>
                                {!n.read && (
                                  <span className="bg-danger rounded-circle d-inline-block mt-1 flex-shrink-0" style={{ width: '7px', height: '7px' }}></span>
                                )}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* User Profile Pill & Dropdown */}
            <div className="position-relative">
              <div
                id="profile-dropdown-trigger"
                className="d-flex align-items-center gap-2 p-1 pe-2.5 rounded-pill cursor-pointer border"
                style={{
                  cursor: 'pointer',
                  backgroundColor: '#FFFFFF',
                  borderColor: 'var(--border-color, #E2E8F0)'
                }}
                onClick={() => setShowProfileDropdown(!showProfileDropdown)}
              >
                <div
                  className="text-white rounded-circle d-flex align-items-center justify-content-center fw-bold shadow-xs flex-shrink-0"
                  style={{ width: '32px', height: '32px', fontSize: '14px', backgroundColor: 'var(--primary-color, #F20D2D)' }}
                >
                  {user?.name?.charAt(0).toUpperCase() || 'F'}
                </div>
                <div className="d-none d-sm-block text-start">
                  <div className="small fw-bold" style={{ lineHeight: '1.2', fontSize: '12px', color: 'var(--text-primary)' }}>
                    {user?.name || (user?.role === 'admin' ? 'foodieadmin' : 'Staff')}
                  </div>
                </div>
                <FiChevronDown size={14} className="text-muted ms-1" />
              </div>

              {/* Profile Dropdown Popup Menu */}
              {showProfileDropdown && (
                <>
                  <div
                    className="position-fixed top-0 start-0 w-100 h-100"
                    style={{ zIndex: 999, cursor: 'default' }}
                    onClick={() => setShowProfileDropdown(false)}
                  />
                  <div
                    className="dropdown-menu show position-absolute end-0 mt-2 shadow border-0 p-3 rounded-3"
                    style={{ minWidth: '240px', zIndex: 1000, top: '100%', backgroundColor: 'var(--surface-color)' }}
                  >
                    {/* User details header: Full Name (formatted cleanly), Username/Phone, Role */}
                    {(() => {
                      const displayName = (user?.name || '').trim().replace(/\s+/g, ' ') || (user?.role === 'admin' ? 'Foodie Admin' : 'Staff Member');
                      const roleLabel = user?.backendRole === 'SUPER_ADMIN'
                        ? 'Super Admin'
                        : (user?.backendRole === 'MANAGER' ? 'Manager' : (user?.role === 'admin' ? 'Admin' : 'Staff'));
                      const showRoleBadge = roleLabel.toLowerCase() !== displayName.toLowerCase();
                      return (
                        <div className="border-bottom pb-2 mb-2">
                          <div className="fw-bold text-dark" style={{ fontSize: '13px' }}>
                            {displayName}
                          </div>
                          <div className="text-muted mt-0.5" style={{ fontSize: '11px' }}>
                            {user?.employeeCode ? `Code: ${user.employeeCode}` : (user?.phone || user?.email || '')}
                          </div>
                          {(showRoleBadge || user?.branchName) && (
                            <div className="d-flex align-items-center gap-1.5 mt-2">
                              {showRoleBadge && (
                                <span className="badge bg-danger-subtle text-danger fw-semibold text-uppercase" style={{ fontSize: '10px' }}>
                                  {roleLabel}
                                </span>
                              )}
                              {user?.branchName && (
                                <span className="badge bg-secondary-subtle text-secondary" style={{ fontSize: '10px' }}>
                                  {user.branchName}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* Profile -> Security -> Change Password Option (Sprint H.6) */}
                    <button
                      id="security-change-password-btn"
                      type="button"
                      onClick={() => {
                        setShowProfileDropdown(false);
                        setShowPasswordModal(true);
                        setPasswordForm({ current_password: '', new_password: '', confirm_password: '' });
                        setPasswordErrors({});
                        setPasswordNotice('');
                      }}
                      className="dropdown-item py-2 px-2 small text-dark rounded d-flex align-items-center gap-2 border-0 bg-transparent text-start fw-semibold mb-1"
                      style={{ cursor: 'pointer' }}
                    >
                      <FiLock size={14} className="text-danger" /> Security: Change Password
                    </button>

                    {/* Logout Option */}
                    <button
                      onClick={handleLogout}
                      className="dropdown-item py-2 px-2 small text-danger rounded d-flex align-items-center gap-2 border-0 bg-transparent text-start fw-bold"
                    >
                      <FiLogOut /> Log Out
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Super Admin / Staff Change Password Modal (Sprint H.6) */}
        {showPasswordModal && (
          <div className="modal show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1060 }}>
            <div className="modal-dialog modal-dialog-centered" style={{ maxWidth: '420px' }}>
              <div className="modal-content border-0 rounded-4 shadow-lg overflow-hidden">
                <div className="modal-header bg-dark text-white p-3.5 border-0 d-flex align-items-center justify-content-between">
                  <div className="d-flex align-items-center gap-2">
                    <FiLock size={18} className="text-danger" />
                    <h5 className="modal-title fw-bold mb-0" style={{ fontSize: '16px' }}>Change Password</h5>
                  </div>
                  <button
                    type="button"
                    className="btn-close btn-close-white"
                    onClick={() => setShowPasswordModal(false)}
                  ></button>
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setPasswordErrors({});
                    setPasswordNotice('');

                    if (!passwordForm.current_password) {
                      setPasswordErrors({ current_password: 'Current password is required.' });
                      return;
                    }
                    if (!passwordForm.new_password) {
                      setPasswordErrors({ new_password: 'New password is required.' });
                      return;
                    }
                    if (passwordForm.new_password !== passwordForm.confirm_password) {
                      setPasswordErrors({ confirm_password: 'New password and confirmation do not match.' });
                      return;
                    }
                    if (passwordForm.new_password.length < 4) {
                      setPasswordErrors({ new_password: 'Password must be at least 4 characters.' });
                      return;
                    }

                    setPasswordSubmitting(true);
                    try {
                      await staffJson('/auth/change-password/', {
                        method: 'POST',
                        body: JSON.stringify(passwordForm)
                      });
                      setPasswordNotice('Password Updated Successfully');
                      setPasswordForm({ current_password: '', new_password: '', confirm_password: '' });
                      setTimeout(() => {
                        setShowPasswordModal(false);
                        setPasswordNotice('');
                      }, 1400);
                    } catch (err) {
                      const data = err.data || {};
                      const curErr = Array.isArray(data.current_password) ? data.current_password[0] : data.current_password;
                      const isCurInvalid = curErr || (err.message && err.message.toLowerCase().includes('current password'));
                      setPasswordErrors({
                        current_password: isCurInvalid ? 'Invalid Current Password' : '',
                        new_password: Array.isArray(data.new_password) ? data.new_password.join(' ') : (data.new_password || ''),
                        confirm_password: Array.isArray(data.confirm_password) ? data.confirm_password[0] : (data.confirm_password || ''),
                        form: !isCurInvalid && !data.new_password && !data.confirm_password ? (data.detail || err.message || 'Failed to update password') : ''
                      });
                    } finally {
                      setPasswordSubmitting(false);
                    }
                  }}
                >
                  <div className="modal-body p-4">
                    {passwordNotice && (
                      <div className="alert alert-success py-2 px-3 small d-flex align-items-center gap-2 mb-3 rounded-3" role="alert">
                        <FiCheckCircle size={16} className="text-success flex-shrink-0" />
                        <div><strong>{passwordNotice}</strong></div>
                      </div>
                    )}
                    {passwordErrors.form && (
                      <div className="alert alert-danger py-2 px-3 small mb-3 rounded-3">
                        {passwordErrors.form}
                      </div>
                    )}

                    <div className="mb-3">
                      <label className="form-label small fw-bold text-secondary mb-1">Current Password *</label>
                      <input
                        type="password"
                        required
                        className={`form-control rounded-3 ${passwordErrors.current_password ? 'is-invalid' : ''}`}
                        placeholder="Enter current password"
                        value={passwordForm.current_password}
                        onChange={(e) => setPasswordForm({ ...passwordForm, current_password: e.target.value })}
                      />
                      {passwordErrors.current_password && (
                        <div className="invalid-feedback d-block small mt-1 fw-semibold">
                          {passwordErrors.current_password}
                        </div>
                      )}
                    </div>

                    <div className="mb-3">
                      <label className="form-label small fw-bold text-secondary mb-1">New Password *</label>
                      <input
                        type="password"
                        required
                        minLength={4}
                        className={`form-control rounded-3 ${passwordErrors.new_password ? 'is-invalid' : ''}`}
                        placeholder="Enter new password"
                        value={passwordForm.new_password}
                        onChange={(e) => setPasswordForm({ ...passwordForm, new_password: e.target.value })}
                      />
                      {passwordErrors.new_password && (
                        <div className="invalid-feedback d-block small mt-1 fw-semibold">
                          {passwordErrors.new_password}
                        </div>
                      )}
                    </div>

                    <div className="mb-3">
                      <label className="form-label small fw-bold text-secondary mb-1">Confirm Password *</label>
                      <input
                        type="password"
                        required
                        className={`form-control rounded-3 ${passwordErrors.confirm_password ? 'is-invalid' : ''}`}
                        placeholder="Confirm new password"
                        value={passwordForm.confirm_password}
                        onChange={(e) => setPasswordForm({ ...passwordForm, confirm_password: e.target.value })}
                      />
                      {passwordErrors.confirm_password && (
                        <div className="invalid-feedback d-block small mt-1 fw-semibold">
                          {passwordErrors.confirm_password}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="modal-footer p-3 bg-light border-0 d-flex justify-content-end gap-2">
                    <button
                      type="button"
                      disabled={passwordSubmitting}
                      onClick={() => setShowPasswordModal(false)}
                      className="btn btn-sm btn-outline-secondary rounded-pill px-3.5"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={passwordSubmitting}
                      className="btn btn-sm btn-danger rounded-pill px-4 fw-bold shadow-xs d-inline-flex align-items-center gap-1.5"
                    >
                      {passwordSubmitting ? 'Updating...' : 'Save Password'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        )}

        {/* Page Content */}
        <main className={`p-3 flex-grow-1 ${fullHeight ? 'admin-main-content-fullheight' : ''} ${contentClassName}`}>
          {children}
        </main>
      </div>
    </div>
  );
};
export default AdminLayout;
