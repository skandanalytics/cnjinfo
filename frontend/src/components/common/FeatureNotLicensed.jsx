import React from 'react';
import { Link } from 'react-router-dom';
import { FiLock } from 'react-icons/fi';

const FeatureNotLicensed = ({ featureName = 'This module' }) => {
  return (
    <div className="min-vh-75 d-flex align-items-center justify-content-center p-4">
      <div className="card border-0 shadow-sm rounded-4 p-4 p-md-5 text-center" style={{ maxWidth: '480px' }}>
        <div
          className="mx-auto mb-3 rounded-circle d-flex align-items-center justify-content-center text-danger bg-danger-subtle"
          style={{ width: '60px', height: '60px' }}
        >
          <FiLock size={26} />
        </div>
        <h4 className="fw-bold text-dark mb-2">Feature Not Licensed</h4>
        <p className="text-muted small mb-4">
          <strong>{featureName}</strong> is not enabled under your restaurant&apos;s current subscription plan.
          Contact your platform administrator to upgrade or enable this module.
        </p>
        <Link to="/admin/dashboard" className="btn btn-danger btn-sm px-4 rounded-pill">
          Return to Dashboard
        </Link>
      </div>
    </div>
  );
};

export default FeatureNotLicensed;
