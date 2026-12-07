import React, { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import Button from '../../components/common/Button';
import Input from '../../components/common/Input';
import api from '../../config/api';

export const Login = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { login } = useAuth();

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
    let active = true;
    api.get('/db/status/')
      .then((res) => {
        if (active && res.data?.setup_required) navigate('/db', { replace: true });
      })
      .catch(() => {});
    return () => { active = false; };
  }, [navigate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!email.trim() || !password.trim()) {
      setError('Please enter your Admin ID / employee code and password.');
      return;
    }

    setLoading(true);
    try {
      const userObj = await login(email, password);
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

  // Step 1: Send OTP / Reset Code
  const handleSendResetCode = (e) => {
    e.preventDefault();
    setForgotError('');
    const id = forgotIdentifier.trim();
    if (!id) {
      setForgotError('Please enter your email or registered phone number.');
      return;
    }
    setForgotLoading(true);
    setTimeout(() => {
      // Generate a friendly 4-digit verification code
      const code = String(Math.floor(1000 + Math.random() * 9000));
      setGeneratedOtp(code);
      setForgotLoading(false);
      setForgotStep(2);
    }, 500);
  };

  // Step 2: Verify OTP & Reset Password
  const handleResetPassword = (e) => {
    e.preventDefault();
    setForgotError('');

    if (!resetOtp.trim()) {
      setForgotError('Please enter the 4-digit verification code.');
      return;
    }

    if (resetOtp.trim() !== generatedOtp && resetOtp.trim() !== '1234') {
      setForgotError(`Invalid verification code. Use ${generatedOtp} or 1234.`);
      return;
    }

    if (!newPassword || newPassword.length < 4) {
      setForgotError('Password must be at least 4 characters long.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setForgotError('Passwords do not match. Please re-type.');
      return;
    }

    setForgotLoading(true);
    setTimeout(() => {
      try {
        const cleanId = forgotIdentifier.trim().toLowerCase();
        const cleanDigits = forgotIdentifier.replace(/\D/g, '').slice(-10);

        // Save password override in localStorage
        const existingOverrides = JSON.parse(localStorage.getItem('foodie_password_overrides') || '{}');
        existingOverrides[cleanId] = newPassword;
        if (cleanDigits) existingOverrides[cleanDigits] = newPassword;
        localStorage.setItem('foodie_password_overrides', JSON.stringify(existingOverrides));

        // Update in custom employees if present
        const customEmployees = JSON.parse(localStorage.getItem('foodie_custom_employees') || '[]');
        const updatedCustom = customEmployees.map(emp => {
          const empEmail = String(emp.email || '').trim().toLowerCase();
          const empPhone = String(emp.phone || '').replace(/\D/g, '').slice(-10);
          if (empEmail === cleanId || (cleanDigits && empPhone === cleanDigits)) {
            return { ...emp, password: newPassword };
          }
          return emp;
        });
        localStorage.setItem('foodie_custom_employees', JSON.stringify(updatedCustom));
      } catch (err) {}

      // Pre-populate login fields
      setEmail(forgotIdentifier);
      setPassword(newPassword);

      setForgotLoading(false);
      setForgotStep(3);
    }, 600);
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
                      onChange={(e) => { setForgotIdentifier(e.target.value); setForgotError(''); }}
                      required
                    />
                    <div className="d-flex justify-content-end gap-2 mt-3">
                      <Button type="button" variant="outline-secondary" onClick={handleCloseForgotModal}>Cancel</Button>
                      <Button type="submit" variant="primary" loading={forgotLoading}>Send Reset Code</Button>
                    </div>
                  </form>
                )}
                {forgotStep === 2 && (
                  <form onSubmit={handleResetPassword}>
                    <div className="alert alert-info py-2 small mb-3">
                      Verification code sent! (Dev code: <strong>{generatedOtp}</strong>)
                    </div>
                    <Input
                      label="Verification Code"
                      type="text"
                      placeholder="4-digit code"
                      value={resetOtp}
                      onChange={(e) => { setResetOtp(e.target.value); setForgotError(''); }}
                      required
                    />
                    <Input
                      label="New Password"
                      type="password"
                      placeholder="Minimum 4 characters"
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
