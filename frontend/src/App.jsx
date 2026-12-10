import React, { useEffect, useState } from 'react';
import { AuthProvider } from './context/AuthContext';
import { BranchProvider } from './context/BranchContext';
import { CartProvider } from './context/CartContext';
import { OrderProvider } from './context/OrderContext';
import { AppProvider } from './context/AppContext';
import { TenantEntitlementProvider } from './context/TenantEntitlementContext';
import AppRoutes from './routes/AppRoutes';
import { orderService } from './services/orderService';

import ErrorBoundary from './components/common/ErrorBoundary';
import Loader from './components/common/Loader';
import { validateCustomerStorage } from './utils/customerStorageValidation';
import { enforceStorageGovernance } from './utils/storageGovernance';

function App() {
  const [appReady, setAppReady] = useState(false);

  useEffect(() => {
    setAppReady(true);
    enforceStorageGovernance();
    validateCustomerStorage().catch(() => {});
    const isReset = localStorage.getItem('foodie_fresh_start_v2');
    if (!isReset) {
      orderService.resetAllOrders();
      localStorage.setItem('foodie_fresh_start_v2', 'true');
    }

    // Global Modal Background Scroll Lock:
    // Locks document.body scroll whenever any modal popup is open in DOM
    const observer = new MutationObserver(() => {
      const hasOpenModal = Boolean(document.querySelector('.modal.show, .modal.fade.show, .modal-backdrop'));
      if (hasOpenModal) {
        if (document.body.style.overflow !== 'hidden') {
          document.body.style.overflow = 'hidden';
        }
      } else {
        if (document.body.style.overflow === 'hidden') {
          document.body.style.overflow = '';
        }
      }
    });

    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
    return () => observer.disconnect();
  }, []);

  if (!appReady) {
    return (
      <div className="min-vh-100 d-flex align-items-center justify-content-center bg-light">
        <Loader />
      </div>
    );
  }

  return (
    <ErrorBoundary>
      <AuthProvider>
        <BranchProvider>
          <CartProvider>
            <OrderProvider>
              <AppProvider>
                <TenantEntitlementProvider>
                  <AppRoutes />
                </TenantEntitlementProvider>
              </AppProvider>
            </OrderProvider>
          </CartProvider>
        </BranchProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}

export default App;
