import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import BottomNavigation from './BottomNavigation';
import MobileFloatingCartBar from '../customer/MobileFloatingCartBar';
import DesktopFloatingCartBar from '../customer/DesktopFloatingCartBar';
import Header from './Header';
import Footer from './Footer';
import { useCart } from '../../hooks/useCart';
import { orderService, isOrderOwnedByCustomer } from '../../services/orderService';
import formatCurrency from '../../utils/formatCurrency';
import Toast from '../common/Toast';
import { FiChevronRight } from 'react-icons/fi';
import { getOrderType, hasDineInTable, getSelectedTableId } from '../../utils/orderContext';
import { formatCompactTableLabel } from '../../utils/tableUtils';

export const CustomerLayout = ({ children }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { tableContext, cartItems } = useCart();
  const [toast, setToast] = useState({ show: false, message: '', type: 'add' });
  const [activeOrder, setActiveOrder] = useState(null);
  const [, setTableUpdateTick] = useState(0);

  useEffect(() => {
    const handleItemAdded = (e) => {
      setToast({ show: true, message: e.detail?.message || 'Item added to cart', type: 'add' });
    };
    const handleItemRemoved = (e) => {
      setToast({ show: true, message: e.detail?.message || 'Item removed from cart', type: 'remove' });
    };
    const handleTableUpdated = () => {
      setTableUpdateTick(t => t + 1);
    };

    window.addEventListener('foodie_item_added', handleItemAdded);
    window.addEventListener('foodie_item_removed', handleItemRemoved);
    window.addEventListener('foodie_table_selected', handleTableUpdated);
    window.addEventListener('foodie_table_changed', handleTableUpdated);
    window.addEventListener('foodie_order_context_updated', handleTableUpdated);
    window.addEventListener('storage', handleTableUpdated);
    return () => {
      window.removeEventListener('foodie_item_added', handleItemAdded);
      window.removeEventListener('foodie_item_removed', handleItemRemoved);
      window.removeEventListener('foodie_table_selected', handleTableUpdated);
      window.removeEventListener('foodie_table_changed', handleTableUpdated);
      window.removeEventListener('foodie_order_context_updated', handleTableUpdated);
      window.removeEventListener('storage', handleTableUpdated);
    };
  }, []);

  // Real-time tracking of current active order across customer pages
  useEffect(() => {
    let isMounted = true;

    const fetchActiveOrder = async () => {
      try {
        const authRaw = localStorage.getItem('foodie_auth_customer') || sessionStorage.getItem('foodie_auth_customer') || '{}';
        const userObj = JSON.parse(authRaw)?.user;

        const orders = await orderService.getOrders(userObj?.phone || userObj?.id, false).catch(() => []);
        const latestFromApi = orderService.getLatestActiveOrder(orders);

        if (latestFromApi && isMounted && isOrderOwnedByCustomer(latestFromApi, userObj)) {
          const st = String(latestFromApi.status || '').toLowerCase().trim();
          if (!['completed', 'cancelled', 'delivered'].includes(st)) {
            setActiveOrder(latestFromApi);
            return;
          }
        }

        if (isMounted) {
          setActiveOrder(null);
        }
      } catch (err) {
        if (isMounted) {
          setActiveOrder(null);
        }
      }
    };

    fetchActiveOrder();

    let syncTimer = null;
    const handleSync = () => {
      if (syncTimer) clearTimeout(syncTimer);
      syncTimer = setTimeout(() => {
        syncTimer = null;
        fetchActiveOrder();
      }, 300);
    };
    window.addEventListener('foodie_orders_updated', handleSync);
    window.addEventListener('storage', handleSync);

    return () => {
      isMounted = false;
      if (syncTimer) clearTimeout(syncTimer);
      window.removeEventListener('foodie_orders_updated', handleSync);
      window.removeEventListener('storage', handleSync);
    };
  }, [location.pathname]);

  const hasCartItems = (cartItems || []).length > 0;

  return (
    <div className="d-flex flex-column min-vh-100 bg-light">
      {/* Table Context Overlay Banner */}
      {(() => {
        const savedType = getOrderType() || (tableContext?.orderType ? String(tableContext.orderType).toUpperCase() : null);
        const isTakeaway = savedType === 'TAKEAWAY' || tableContext?.tableNumber === 'Takeaway' || tableContext?.orderType === 'TAKEAWAY';

        if (!savedType && !tableContext?.tableNumber) return null;

        if (isTakeaway) {
          return (
            <div 
              className="bg-warning text-dark text-center py-2 px-3 fw-bold small shadow-sm d-flex align-items-center justify-content-center gap-2"
              style={{ zIndex: 1010 }}
            >
              <span>🛍️</span>
              <span>Ordering for Takeaway</span>
            </div>
          );
        }

        if (!hasDineInTable()) return null;
        let rawTable = '';
        try {
          const authoritativeNum = sessionStorage.getItem('foodie_table_number') || localStorage.getItem('foodie_table_number');
          if (authoritativeNum && authoritativeNum !== 'Takeaway') {
            rawTable = authoritativeNum;
          }
        } catch {}
        if (!rawTable) {
          try {
            const tableRaw = sessionStorage.getItem('foodie_table') || localStorage.getItem('foodie_table');
            if (tableRaw) {
              const parsed = JSON.parse(tableRaw);
              const tNum = parsed?.tableNumber || parsed?.table_number;
              if (tNum && tNum !== 'Takeaway') {
                rawTable = tNum;
              }
            }
          } catch {}
        }
        if (!rawTable && tableContext?.tableNumber && tableContext.tableNumber !== 'Takeaway') {
          rawTable = tableContext.tableNumber;
        }
        if (!rawTable) {
          const selectedId = getSelectedTableId();
          if (selectedId) {
            rawTable = `T${String(selectedId).padStart(2, '0')}`;
          }
        }
        const compactTable = formatCompactTableLabel(rawTable);

        return (
          <div 
            className="bg-danger text-white text-center py-2 px-3 fw-bold small shadow-sm d-flex align-items-center justify-content-center gap-2"
            style={{ zIndex: 1010 }}
          >
            <span className="spinner-grow spinner-grow-sm" role="status" aria-hidden="true"></span>
            <span>Ordering for: <strong>{compactTable ? (compactTable.startsWith('T') ? compactTable : `Table ${compactTable}`) : 'Dine-In'}</strong></span>
          </div>
        );
      })()}

      {/* Top Header Navigation */}
      <Header />

      {/* Main Content (Wide layout utilizing Bootstrap container system) */}
      <div className="flex-grow-1 pt-2 pb-4 container" style={{ paddingBottom: hasCartItems ? '140px' : '80px' }}>
        {children}
      </div>

      {/* Footer - Visible only on Customer Home page as requested */}
      {(() => {
        const path = location.pathname.toLowerCase().trim();
        const isHomePage = path === '/' || path === '/customer' || path === '/customer/' || path === '/customer/home';
        if (isHomePage) {
          return <Footer />;
        }
        return null;
      })()}

      {/* Mobile Floating Green Cart Option with Unlock Offer (Visible only on mobile web) */}
      <MobileFloatingCartBar />

      {/* Desktop Sticky Floating Cart CTA (Visible only on desktop screens) */}
      <DesktopFloatingCartBar />

      {/* Bottom Sticky Navigation (Visible only on mobile devices when cart is empty) */}
      {!hasCartItems && (
        <div className="d-md-none">
          <BottomNavigation />
        </div>
      )}

      {/* Global Add / Remove Cart Toast Confirmation */}
      <Toast 
        show={toast.show} 
        message={toast.message} 
        type={toast.type}
        onClose={() => setToast({ show: false, message: '', type: 'add' })} 
      />
    </div>
  );
};

export default CustomerLayout;
