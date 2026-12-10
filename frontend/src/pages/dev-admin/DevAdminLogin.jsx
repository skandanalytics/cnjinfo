import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiLock, FiShield, FiUser } from 'react-icons/fi';
import { devAdminService } from '../../services/devAdminService';

const DevAdminLogin = () => {
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await devAdminService.login(username, password);
      navigate('/dev-admin', { replace: true });
    } catch (err) {
      setError(err.response?.data?.detail || 'Unable to sign in to Developer Control Center.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="min-vh-100 d-flex align-items-center justify-content-center p-3"
      style={{ background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)' }}
    >
      <div className="card border-0 shadow-lg rounded-4 p-4 p-md-5 w-100" style={{ maxWidth: '430px' }}>
        <div className="text-center mb-4">
          <div
            className="mx-auto mb-3 rounded-circle d-flex align-items-center justify-content-center text-white"
            style={{ width: '54px', height: '54px', backgroundColor: '#F20D2D' }}
          >
            <FiShield size={24} />
          </div>
          <h4 className="fw-bold text-dark mb-1">Developer Control Center</h4>
          <p className="text-muted small mb-0">Foodie Multi-Restaurant SaaS Management</p>
        </div>

        {error && (
          <div className="alert alert-danger py-2 px-3 small rounded-3" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="d-flex flex-column gap-3">
          <div>
            <label className="form-label small fw-semibold text-secondary">Developer Username / Email</label>
            <div className="input-group">
              <span className="input-group-text bg-light border-end-0 text-muted">
                <FiUser size={16} />
              </span>
              <input
                type="text"
                className="form-control border-start-0"
                placeholder="devadmin"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                autoFocus
              />
            </div>
          </div>

          <div>
            <label className="form-label small fw-semibold text-secondary">Password</label>
            <div className="input-group">
              <span className="input-group-text bg-light border-end-0 text-muted">
                <FiLock size={16} />
              </span>
              <input
                type="password"
                className="form-control border-start-0"
                placeholder="Enter developer password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="btn btn-danger fw-semibold py-2 rounded-3 mt-1"
            style={{ backgroundColor: '#F20D2D', borderColor: '#F20D2D' }}
          >
            {loading ? 'Signing in...' : 'Sign In to Control Center'}
          </button>
        </form>
      </div>
    </div>
  );
};

export default DevAdminLogin;
