import React, { createContext, useState, useEffect } from 'react';
import { authService } from '../services/authService';

export const AuthContext = createContext();

const restoreInitialAuth = () => {
  if (typeof window === 'undefined') {
    return { user: null, isAuthenticated: false };
  }

  const path = window.location.pathname;
  const staffOrdering = sessionStorage.getItem('foodie_staff_ordering') === '1';
  const isAdminRoute = path.startsWith('/admin') || path.startsWith('/employee') || path.startsWith('/db') || staffOrdering;
  const roleKey = isAdminRoute ? 'admin' : 'customer';
  const key = `foodie_auth_${roleKey}`;
  const tokenKey = `foodie_token_${roleKey}`;

  let savedAuth = sessionStorage.getItem(key) || localStorage.getItem(key);
  let savedToken = isAdminRoute
    ? (sessionStorage.getItem('foodie_staff_access') || sessionStorage.getItem(tokenKey) || localStorage.getItem('foodie_staff_access') || localStorage.getItem(tokenKey))
    : (sessionStorage.getItem(tokenKey) || localStorage.getItem(tokenKey));
  if (isAdminRoute && (!savedToken || savedToken === 'dummy-token')) {
    return { user: null, isAuthenticated: false };
  }


  if (savedAuth) {
    try {
      const parsed = JSON.parse(savedAuth);
      if (parsed && parsed.user && parsed.isAuthenticated !== false) {
        const hasValidToken = Boolean(savedToken && savedToken !== 'dummy-token');
        if (hasValidToken) {
          try {
            sessionStorage.setItem(key, savedAuth);
            sessionStorage.setItem(tokenKey, savedToken);
          } catch (e) {}
          return { user: parsed.user, isAuthenticated: true };
        }
      }
    } catch (e) {
      console.error('Error parsing initial auth state:', e);
    }
  }

  return { user: null, isAuthenticated: false };
};

export const AuthProvider = ({ children }) => {
  const [authState, setAuthState] = useState(restoreInitialAuth);
  const [loading, setLoading] = useState(() => {
    if (typeof window === 'undefined') return false;
    const path = window.location.pathname;
    const staffOrdering = sessionStorage.getItem('foodie_staff_ordering') === '1';
    const staffRoute = path.startsWith('/admin') || path.startsWith('/employee') || path.startsWith('/db') || staffOrdering;
    return staffRoute && Boolean(sessionStorage.getItem('foodie_staff_access') || localStorage.getItem('foodie_staff_access'));
  });
  const { user, isAuthenticated } = authState;

  useEffect(() => {
    const handleStorage = (e) => {
      const path = typeof window !== 'undefined' ? window.location.pathname : '';
      const staffOrdering = sessionStorage.getItem('foodie_staff_ordering') === '1';
      const isStaffTab = path.startsWith('/admin') || path.startsWith('/employee') || path.startsWith('/db') || staffOrdering;

      if (e.key === 'foodie_auth_admin' || e.key === 'foodie_admin_logout_trigger') {
        if (isStaffTab && (!e.newValue || e.key === 'foodie_admin_logout_trigger')) {
          setAuthState({ user: null, isAuthenticated: false });
        }
      } else if (e.key === 'foodie_auth_customer') {
        if (!isStaffTab && !e.newValue) {
          setAuthState({ user: null, isAuthenticated: false });
        }
      }
    };

    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  useEffect(() => {
    if (!loading) return undefined;
    let active = true;
    import('../services/staffClient').then(({ staffJson, clearStaffSession }) => {
      staffJson('/auth/me/')
        .then((data) => {
          if (!active) return;
          if (data && data.employee) {
            const emp = data.employee;
            setAuthState((prev) => {
              const u = prev.user || {};
              const updated = {
                ...u,
                id: data.id || u.id,
                name: data.name || u.name,
                phone: data.phone || u.phone,
                email: data.email || u.email || '',
                role: emp.is_admin_level ? 'admin' : 'employee',
                employeeCode: emp.employee_code || u.employeeCode || '',
                designation: emp.job_title || emp.role || u.designation || '',
                department: emp.department || u.department || '',
                branchId: emp.branch?.id || null,
                branchName: emp.branch?.name || '',
                backendRole: emp.role || u.backendRole || '',
              };
              const payload = JSON.stringify({ user: updated, isAuthenticated: true });
              sessionStorage.setItem('foodie_auth_admin', payload);
              localStorage.setItem('foodie_auth_admin', payload);
              return { user: updated, isAuthenticated: true };
            });
          }
          setLoading(false);
        })
        .catch((err) => {
          if (!active) return;
          if (err?.status === 401 || err?.status === 403) {
            clearStaffSession();
            sessionStorage.removeItem('foodie_staff_ordering');
            setAuthState({ user: null, isAuthenticated: false });
          }
          setLoading(false);
        });
    });
    return () => { active = false; };
  }, [loading]);

  const refreshStaffProfile = async () => {
    try {
      const { syncStaffProfile } = await import('../services/adminApi');
      const updated = await syncStaffProfile();
      if (updated) {
        setAuthState({ user: updated, isAuthenticated: true });
      }
      return updated;
    } catch {
      return null;
    }
  };

  const saveSession = (userObj, token, refresh) => {
    // Save unauthenticated guest cart temporarily for seamless login cart merging ONLY for genuine guest browsing
    if (!authState.isAuthenticated && userObj.role !== 'admin' && userObj.role !== 'employee') {
      try {
        const guestCart = sessionStorage.getItem('foodie_guest_cart_temp') ||
          sessionStorage.getItem('foodie_guest_cart');
        if (guestCart && guestCart !== '[]') {
          sessionStorage.setItem('foodie_guest_cart_unmerged', guestCart);
        }
      } catch (e) {}
    } else {
      try {
        sessionStorage.removeItem('foodie_guest_cart_unmerged');
        localStorage.removeItem('foodie_guest_cart_unmerged');
      } catch (e) {}
    }
    // Clean up any legacy shared cart key
    try {
      sessionStorage.removeItem('foodie_cart');
      localStorage.removeItem('foodie_cart');
    } catch (e) {}

    const roleKey = (userObj.role === 'admin' || userObj.role === 'employee') ? 'admin' : 'customer';
    const payload = JSON.stringify({ user: userObj, isAuthenticated: true });

    sessionStorage.setItem(`foodie_token_${roleKey}`, token || '');
    sessionStorage.setItem(`foodie_auth_${roleKey}`, payload);
    if (roleKey === 'admin') {
      if (token) {
        sessionStorage.setItem('foodie_staff_access', token);
        localStorage.setItem('foodie_staff_access', token);
      }
      if (refresh) {
        sessionStorage.setItem('foodie_staff_refresh', refresh);
        localStorage.setItem('foodie_staff_refresh', refresh);
      }
      localStorage.setItem('foodie_token_admin', token || '');
      localStorage.setItem('foodie_auth_admin', payload);
    } else {
      sessionStorage.setItem(`foodie_token_${roleKey}`, token || '');
      sessionStorage.setItem(`foodie_auth_${roleKey}`, payload);
      localStorage.setItem(`foodie_token_${roleKey}`, token || '');
      localStorage.setItem(`foodie_auth_${roleKey}`, payload);
      if (refresh) {
        sessionStorage.setItem('foodie_customer_refresh', refresh);
        localStorage.setItem('foodie_customer_refresh', refresh);
      }
    }

    const userPhone = userObj.phone || userObj.customerPhone || userObj.customer_phone || userObj.mobile;
    if (userPhone) {
      const cleanDigits = String(userPhone).replace(/\D/g, '').slice(-10);
      if (cleanDigits) {
        localStorage.setItem('foodie_customer_phone', cleanDigits);
        sessionStorage.setItem('foodie_customer_phone', cleanDigits);
      }
    }

    if (userObj.role === 'admin') {
      localStorage.setItem('foodie_admin_last_activity', String(Date.now()));
    }
    setAuthState({ user: userObj, isAuthenticated: true });

    try {
      window.dispatchEvent(new CustomEvent('foodie_orders_updated'));
      localStorage.setItem('foodie_orders_sync_trigger', Date.now().toString());
    } catch (e) {}
  };

  const login = async (email, password) => {
    try {
      const res = await authService.login(email, password);
      saveSession(res.user, res.token, res.refresh);
      return res.user;
    } catch (err) {
      throw err;
    }
  };

  const signup = async (name, email, phone) => {
    try {
      const res = await authService.signup(name, email, phone);
      saveSession(res.user, res.token);
      return res.user;
    } catch (err) {
      throw err;
    }
  };

  const sendOTP = async (phone) => {
    try {
      return await authService.sendOTP(phone);
    } catch (err) {
      throw err;
    }
  };

  const verifyOTP = async (phone, otp) => {
    try {
      const res = await authService.verifyOTP(phone, otp);
      saveSession(res.user, res.token, res.refresh);
      return res;
    } catch (err) {
      throw err;
    }
  };

  const logout = (options = {}) => {
    let scope = options.scope;
    if (!scope) {
      if (user?.role === 'customer') {
        scope = 'customer';
      } else if (user?.role === 'admin' || user?.role === 'employee' || user?.role === 'staff') {
        scope = 'staff';
      } else {
        const path = typeof window !== 'undefined' ? window.location.pathname : '';
        scope = path.startsWith('/admin') || path.startsWith('/employee') ? 'staff' : 'customer';
      }
    }
    const clearCustomer = scope === 'customer' || scope === 'both';
    const clearStaff = scope === 'staff' || scope === 'both';

    if (clearStaff) {
      import('../services/adminApi').then(({ staffLogout }) => staffLogout()).catch(() => {});
      sessionStorage.removeItem('foodie_token_admin');
      sessionStorage.removeItem('foodie_auth_admin');
      sessionStorage.removeItem('foodie_staff_access');
      sessionStorage.removeItem('foodie_staff_refresh');
      sessionStorage.removeItem('foodie_staff_ordering');
      localStorage.removeItem('foodie_token_admin');
      localStorage.removeItem('foodie_auth_admin');
      localStorage.removeItem('foodie_staff_access');
      localStorage.removeItem('foodie_staff_refresh');
      localStorage.removeItem('foodie_staff_ordering');
      localStorage.removeItem('foodie_admin_last_activity');
    }

    if (clearCustomer) {
      try {
        const phone = user?.phone || localStorage.getItem('foodie_customer_phone') || sessionStorage.getItem('foodie_customer_phone');
        const digits = phone ? String(phone).replace(/\D/g, '').slice(-10) : '';
        if (digits) {
          sessionStorage.removeItem(`foodie_cart_${digits}`);
          localStorage.removeItem(`foodie_cart_${digits}`);
          localStorage.removeItem(`foodie_customer_order_ids_${digits}`);
        }
        if (user?.id) {
          sessionStorage.removeItem(`foodie_cart_${user.id}`);
          localStorage.removeItem(`foodie_cart_${user.id}`);
        }
      } catch (e) {}

      // Comprehensive customer storage cleanup (Phase 1 Bug 4)
      // Must NOT clear admin/employee session or branch context keys
      const customerKeys = [
        'foodie_token_customer', 'foodie_auth_customer', 'foodie_customer_refresh',
        'foodie_customer_phone', 'customer_mobile', 'customer_phone', 'customer_name', 'foodie_phone', 'foodie_otp_state',
        'foodie_last_placed_order', 'foodie_last_order_items', 'foodie_all_placed_orders',
        'foodie_parent_order_id', 'foodie_order_status_overrides', 'foodie_order_status_timestamps',
        'foodie_guest_order_ids', 'foodie_deleted_order_ids',
        'foodie_guest_session', 'foodie_guest_token', 'foodie_guest_cart', 'foodie_guest_cart_temp', 'foodie_guest_cart_unmerged',
        'foodie_cart', 'foodie_selected_table', 'foodie_table_number', 'foodie_table',
        'foodie_last_dine_in_table', 'foodie_table_qr', 'foodie_branch_source', 'foodie_public_branch',
        'foodie_table_occupied_by_other', 'foodie_table_session_owner',
        'foodie_order_type', 'foodie_order_tracking', 'foodie_cached_server_cart',
        'foodie_selected_payment_method', 'foodie_applied_coupon', 'foodie_coupon', 'foodie_coupon_code',
        'foodie_checkout', 'foodie_order_id', 'foodie_checkout_key', 'foodie_guest_registered', 'foodie_customer_jwt'
      ];
      customerKeys.forEach(k => {
        sessionStorage.removeItem(k);
        localStorage.removeItem(k);
      });
    }

    if (clearStaff && (!user || user.role !== 'customer')) {
      sessionStorage.removeItem('foodie_token');
      sessionStorage.removeItem('foodie_auth');
      localStorage.removeItem('foodie_token');
      localStorage.removeItem('foodie_auth');
      setAuthState({ user: null, isAuthenticated: false });
    } else if (clearCustomer && user?.role === 'customer') {
      setAuthState({ user: null, isAuthenticated: false });
    } else if (scope === 'both') {
      sessionStorage.removeItem('foodie_token');
      sessionStorage.removeItem('foodie_auth');
      localStorage.removeItem('foodie_token');
      localStorage.removeItem('foodie_auth');
      setAuthState({ user: null, isAuthenticated: false });
    }

    try {
      window.dispatchEvent(new CustomEvent('foodie_logout'));
      window.dispatchEvent(new CustomEvent('foodie_orders_updated'));
      localStorage.setItem('foodie_orders_sync_trigger', Date.now().toString());
    } catch (e) {}
  };

  return (
    <AuthContext.Provider value={{ user, isAuthenticated, loading, login, signup, logout, sendOTP, verifyOTP, refreshStaffProfile }}>
      {children}
    </AuthContext.Provider>
  );
};
export default AuthContext;
