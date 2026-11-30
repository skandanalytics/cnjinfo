import React, { useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';

/**
 * Welcome screen redirects directly to Customer Home for QR or direct table visits.
 * Preserves all query parameters (qr, table, etc.).
 */
export const Welcome = () => {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    navigate(`/customer/home${location.search || ''}`, { replace: true });
  }, [navigate, location.search]);

  return null;
};

export default Welcome;
