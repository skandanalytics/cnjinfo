import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import api from '../services/api';

const TenantEntitlementContext = createContext({
  loading: false,
  tenantScoped: false,
  allEnabled: true,
  features: {},
  isFeatureEnabled: () => true,
  refreshEntitlements: async () => {},
});

export const TenantEntitlementProvider = ({ children }) => {
  const [state, setState] = useState({
    loading: true,
    tenantScoped: false,
    allEnabled: true,
    features: {},
  });

  const refreshEntitlements = useCallback(async () => {
    try {
      const res = await api.get('/tenant/entitlements/');
      const data = res.data || {};
      setState({
        loading: false,
        tenantScoped: Boolean(data.tenant_scoped),
        allEnabled: data.all_enabled !== undefined ? Boolean(data.all_enabled) : !data.tenant_scoped,
        features: data.features || {},
      });
    } catch {
      setState((prev) => ({ ...prev, loading: false }));
    }
  }, []);

  useEffect(() => {
    refreshEntitlements();
    const onStorage = (e) => {
      if (!e.key || e.key.includes('foodie_token') || e.key === 'foodie_restaurant_code') {
        refreshEntitlements();
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [refreshEntitlements]);

  const isFeatureEnabled = useCallback(
    (featureKey) => {
      if (!featureKey) return true;
      if (state.allEnabled || !state.tenantScoped) return true;
      if (Object.prototype.hasOwnProperty.call(state.features, featureKey)) {
        return Boolean(state.features[featureKey]);
      }
      return true;
    },
    [state.allEnabled, state.tenantScoped, state.features]
  );

  return (
    <TenantEntitlementContext.Provider
      value={{
        loading: state.loading,
        tenantScoped: state.tenantScoped,
        allEnabled: state.allEnabled,
        features: state.features,
        isFeatureEnabled,
        refreshEntitlements,
      }}
    >
      {children}
    </TenantEntitlementContext.Provider>
  );
};

export const useEntitlements = () => useContext(TenantEntitlementContext);
