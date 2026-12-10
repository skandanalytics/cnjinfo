import React from 'react';
import { useEntitlements } from '../context/TenantEntitlementContext';
import FeatureNotLicensed from '../components/common/FeatureNotLicensed';

const FeatureProtectedRoute = ({ featureKey, featureName, children }) => {
  const { isFeatureEnabled } = useEntitlements();

  if (!isFeatureEnabled(featureKey)) {
    return <FeatureNotLicensed featureName={featureName} />;
  }

  return children;
};

export default FeatureProtectedRoute;
