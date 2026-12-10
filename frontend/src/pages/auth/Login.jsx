import React, { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { useEntitlements } from '../../context/TenantEntitlementContext';
import Button from '../../components/common/Button';
import Input from '../../components/common/Input';
import api from '../../config/api';
import { sanitizeResetIdentifier, isValidResetIdentifier } from '../../utils/phoneUtils';

export const Login = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { login } = useAuth();
  const { refreshEntitlements } = useEntitlements();

  const [restaurantCode, setRestaurantCode] = useState(() => {
    const p = new URLSearchParams(location.search).get('restaurant');
    if (p) return p.trim().toUpperCase();
    return sessionStorage.getItem('foodie_restaurant_code') || localStorage.getItem('foodie_restaurant_code') || '';
  });
  const [email, setEmail] = useState(location.state?.employee_code || '');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [isForgotModalOpen, setIsForgotModalOpen] = useState(false);
  const [forgotStep, setForgotStep] = useState(1);
  const [forgotIdentifier, setForgotIdentifier] = useState('');
  const [resetOtp, setResetOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [forgotError, setForgotError] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [generatedOtp, setGeneratedOtp] = useState('');
  const [successNotice, setSuccessNotice] = useState(() => {
    if (location.state?.successMessage) return location.state.successMessage;
    const searchParams = new URLSearchParams(location.search);
    if (searchParams.get('expired') === '1') {
      return 'Your session has expired due to 60 minutes of inactivity. Please log in again.';
    }
    return '';
  });

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const rCode = params.get('restaurant');
    if (rCode) {
      const clean = rCode.trim().toUpperCase();
      sessionStorage.setItem('foodie_restaurant_code', clean);
      localStorage.setItem('foodie_restaurant_code', clean);
    }
    let active = true;
    api.get('/db/status/')
      .then((res) => {
        if (active && res.data?.setup_required) navigate('/db', { replace: true });
      })
      .catch(() => {});
    return () => { active = false; };
  }, [navigate, location.search]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!email.trim() || !password.trim()) {
      setError('Please enter your Admin ID / employee code and password.');
      return;
    }

    setLoading(true);
    try {
      const cleanCode = restaurantCode.trim().toUpperCase();
      if (cleanCode) {
        sessionStorage.setItem('foodie_restaurant_code', cleanCode);
        localStorage.setItem('foodie_restaurant_code', cleanCode);
      } else {
        sessionStorage.removeItem('foodie_restaurant_code');
        localStorage.removeItem('foodie_restaurant_code');
      }
      const userObj = await login(email, password);
      await refreshEntitlements().catch(() => {});
      try {
        sessionStorage.removeItem('foodie_auth_redirect');
      } catch (e) {}
      if (userObj.role === 'employee') {
        navigate('/employee/dashboard', { replace: true });
      } else if (userObj.role === 'admin') {
        navigate('/admin/dashboard', { replace: true });
      } else {
        navigate('/customer/home', { replace: true });
      }
    } catch (err) {
      setError(err.message || 'Invalid employee code or password.');
    } finally {
      setLoading(false);
    }
  };

  // Step 1: Send OTP / Reset Code via backend API
  const handleSendResetCode = async (e) => {
    e.preventDefault();
    setForgotError('');
    const id = forgotIdentifier.trim();
    if (!id) {
      setForgotError('Please enter your employee code, email, or registered phone number.');
      return;
    }
    setForgotLoading(true);
    try {
      const res = await api.post('/auth/staff/forgot-password/send-otp/', { identifier: id });
      setGeneratedOtp(res.data?.dev_otp ? String(res.data.dev_otp) : '');
      setForgotStep(2);
    } catch (err) {
      const msg =
        err?.response?.data?.detail ||
        err?.message ||
        'Failed to send reset OTP. Please check your identifier and try again.';
      setForgotError(msg);
    } finally {
      setForgotLoading(false);
    }
  };

  // Step 2: Verify OTP & Reset Password via backend API
  const handleResetPassword = async (e) => {
    e.preventDefault();
    setForgotError('');

    const cleanOtp = resetOtp.replace(/\D/g, '');
    if (!/^\d{6}$/.test(cleanOtp)) {
      setForgotError('Please enter the 6-digit numeric verification code.');
      return;
    }

    if (!newPassword || newPassword.length < 8) {
      setForgotError('Password must be at least 8 characters long.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setForgotError('Passwords do not match. Please re-type.');
      return;
    }

    setForgotLoading(true);
    try {
      await api.post('/auth/staff/forgot-password/reset/', {
        identifier: forgotIdentifier.trim(),
        otp: cleanOtp,
        new_password: newPassword,
        confirm_password: confirmPassword,
      });

      // Pre-populate login fields
      setEmail(forgotIdentifier.trim());
      setPassword('');
      setForgotStep(3);
    } catch (err) {
      const data = err?.response?.data;
      const msg =
        data?.detail ||
        (Array.isArray(data?.new_password) ? data.new_password[0] : null) ||
        (Array.isArray(data?.otp) ? data.otp[0] : null) ||
        (Array.isArray(data?.confirm_password) ? data.confirm_password[0] : null) ||
        err?.message ||
        'Failed to reset password.';
      setForgotError(msg);
    } finally {
      setForgotLoading(false);
    }
  };

  const handleCloseForgotModal = () => {
    setIsForgotModalOpen(false);
    setForgotStep(1);
    setForgotIdentifier('');
    setResetOtp('');
    setNewPassword('');
    setConfirmPassword('');
    setForgotError('');
  };

  return (
    <div className="min-vh-100 px-3 py-5 d-flex flex-column justify-content-center" style={{ background: 'linear-gradient(135deg, #fff5f5 0%, #ffffff 60%)' }}>
      <div style={{ width: '100%', maxWidth: '480px', margin: '0 auto' }}>
      <div className="text-center mb-4">
        <h2 className="fw-bold text-danger mb-1">Foodie</h2>
        <p className="text-muted small">Admin & Employee Portal</p>
      </div>

      <div className="card border-0 shadow-sm p-4 rounded-4 bg-light-subtle">
        {successNotice && <div className="alert alert-success small mb-3 text-start">{successNotice}</div>}
        <form onSubmit={handleSubmit}>
          <div className="text-start mb-3">
            <Input
              label="Restaurant Code (Optional for single-tenant)"
              type="text"
              placeholder="e.g. SPICE01"
              value={restaurantCode}
              onChange={(e) => {
                setRestaurantCode(e.target.value.toUpperCase());
                setError('');
              }}
            />
          </div>

          <div className="text-start mb-3">
            <Input
              label="Admin ID or Employee Code"
              type="text"
              placeholder="e.g. ADMIN, email, or mobile number"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError('');
              }}
              required
            />
          </div>

          <div className="text-start mb-3">
            <Input
              label="Password"
              type="password"
              placeholder="••••••"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setError('');
              }}
              required
            />
          </div>

          <div className="d-flex justify-content-end mb-2">
            <button
              type="button"
              onClick={() => setIsForgotModalOpen(true)}
              className="btn btn-link btn-sm p-0 text-danger fw-semibold text-decoration-none"
              style={{ fontSize: '12.5px' }}
              data-testid="admin-forgot-password-btn"
            >
              Forgot Password?
            </button>
          </div>

          {error && <div className="text-danger small mb-3 fw-semibold text-start">{error}</div>}

          <div className="d-grid gap-2 mt-3">
            <Button type="submit" variant="primary" className="py-2.5 fw-bold" loading={loading}>
              Login to Dashboard
            </Button>
          </div>
        </form>

        <p className="text-muted small mt-3 mb-0">Sign in with your Admin ID, employee code, email, or registered mobile number.</p>
      </div>
      </div>

      {isForgotModalOpen && (
        <div className="modal fade show d-block" tabIndex="-1" style={{ backgroundColor: 'rgba(15, 23, 42, 0.55)', zIndex: 1055 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content rounded-4 border-0 shadow-lg overflow-hidden">
              <div className="modal-header border-bottom px-4 py-3">
                <h5 className="modal-title fw-bold text-dark mb-0">Reset Admin Password</h5>
                <button type="button" className="btn-close" onClick={handleCloseForgotModal} aria-label="Close" />
              </div>
              <div className="modal-body p-4">
                {forgotError && <div className="alert alert-danger py-2 small fw-semibold mb-3">{forgotError}</div>}
                {forgotStep === 1 && (
                  <form onSubmit={handleSendResetCode}>
                    <Input
                      label="Email or Registered Phone"
                      type="text"
                      placeholder="Enter email or 10-digit mobile"
                      value={forgotIdentifier}
                      onChange={(e) => { setForgotIdentifier(sanitizeResetIdentifier(e.target.value)); setForgotError(''); }}
                      required
                    />
                    <div className="d-flex justify-content-end gap-2 mt-3">
                      <Button type="button" variant="outline-secondary" onClick={handleCloseForgotModal}>Cancel</Button>
                      <Button type="submit" variant="primary" loading={forgotLoading} disabled={!isValidResetIdentifier(forgotIdentifier)}>Send Reset Code</Button>
                    </div>
                  </form>
                )}
                {forgotStep === 2 && (
                  <form onSubmit={handleResetPassword}>
                    <div className="alert alert-info py-2 small mb-3">
                      Verification code sent to your registered phone.
                      {generatedOtp && (
                        <> (Dev OTP: <strong>{generatedOtp}</strong>)</>
                      )}
                    </div>
                    <Input
                      label="Verification Code"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      placeholder="6-digit numeric OTP"
                      value={resetOtp}
                      onChange={(e) => {
                        setResetOtp(e.target.value.replace(/\D/g, '').slice(0, 6));
                        setForgotError('');
                      }}
                      required
                    />
                    <Input
                      label="New Password"
                      type="password"
                      placeholder="Minimum 8 characters"
                      value={newPassword}
                      onChange={(e) => { setNewPassword(e.target.value); setForgotError(''); }}
                      required
                    />
                    <Input
                      label="Confirm Password"
                      type="password"
                      placeholder="Re-enter password"
                      value={confirmPassword}
                      onChange={(e) => { setConfirmPassword(e.target.value); setForgotError(''); }}
                      required
                    />
                    <div className="d-flex justify-content-end gap-2 mt-3">
                      <Button type="button" variant="outline-secondary" onClick={handleCloseForgotModal}>Cancel</Button>
                      <Button type="submit" variant="primary" loading={forgotLoading}>Reset Password</Button>
                    </div>
                  </form>
                )}
                {forgotStep === 3 && (
                  <div className="text-center py-2">
                    <div className="text-success fw-bold mb-2">Password Reset Successful</div>
                    <p className="text-muted small mb-3">Your login credentials have been updated.</p>
                    <Button type="button" variant="primary" onClick={handleCloseForgotModal}>Back to Login</Button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
export default Login;
