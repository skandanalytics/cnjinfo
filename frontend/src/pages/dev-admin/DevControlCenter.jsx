import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FiActivity, FiCheckCircle, FiDatabase, FiDollarSign, FiFileText, FiKey,
  FiLayers, FiLogOut, FiPlus, FiRefreshCw, FiSearch, FiServer, FiShield,
  FiSliders, FiTag, FiUserCheck, FiX
} from 'react-icons/fi';
import { clearDevSession, devAdminService, getDevToken, getDevUser } from '../../services/devAdminService';

const STATUS_BADGE = {
  DRAFT: 'bg-secondary-subtle text-secondary',
  TRIAL: 'bg-info-subtle text-info',
  ACTIVE: 'bg-success-subtle text-success',
  SUSPENDED: 'bg-warning-subtle text-warning',
  EXPIRED: 'bg-danger-subtle text-danger',
  ARCHIVED: 'bg-dark-subtle text-dark',
  CONFIGURED: 'bg-primary-subtle text-primary',
  READY_FOR_PROVISIONING: 'bg-info-subtle text-info',
  PROVISIONED: 'bg-success-subtle text-success',
  FAILED: 'bg-danger-subtle text-danger',
};

const TABS = [
  { key: 'details', label: 'Details', icon: FiLayers },
  { key: 'provisioning', label: 'Provisioning', icon: FiServer },
  { key: 'owner', label: 'Owner', icon: FiUserCheck },
  { key: 'features', label: 'Licensing', icon: FiSliders },
  { key: 'subscription', label: 'Subscription', icon: FiCheckCircle },
  { key: 'pricing', label: 'Pricing', icon: FiDollarSign },
  { key: 'limits', label: 'Limits', icon: FiActivity },
  { key: 'branding', label: 'Branding', icon: FiTag },
  { key: 'notes', label: 'Notes', icon: FiFileText },
  { key: 'audit', label: 'Audit Logs', icon: FiKey },
  { key: 'databases', label: 'Databases', icon: FiDatabase },
];

const CATEGORY_LABELS = {
  CORE_OPERATIONS: 'Core Operations',
  CUSTOMER_EXPERIENCE: 'Customer Experience',
  QR: 'QR Ecosystem',
  KITCHEN: 'Kitchen',
  WORKFORCE: 'Workforce',
  ENGAGEMENT: 'Engagement',
  REPORTING: 'Reporting',
  PLATFORM: 'Platform',
  FUTURE: 'Future Features',
};

const EMPTY_CREATE = {
  name: '',
  restaurant_code: '',
  restaurant_type: 'RESTAURANT',
  template_code: 'STARTER',
  billing_cycle: 'TRIAL',
  allowed_branches: 1,
  allowed_users: 10,
  allowed_pos_devices: 2,
  allowed_kitchen_devices: 2,
  owner_name: '',
  email: '',
  phone: '',
  address: '',
  city: '',
  gst_number: '',
  fssai_number: '',
  owner_username: '',
  owner_email: '',
  owner_mobile: '',
};

const WIZARD_STEPS = [
  'Restaurant Details',
  'Owner Account',
  'Restaurant Type',
  'Feature Template',
  'Subscription',
  'Limits',
  'Review',
];

const DevControlCenter = ({ initialTab = 'details' }) => {
  const navigate = useNavigate();
  const devUser = getDevUser();

  const [restaurants, setRestaurants] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [activeTab, setActiveTab] = useState(initialTab);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [wizardStep, setWizardStep] = useState(0);
  const [createForm, setCreateForm] = useState(EMPTY_CREATE);
  const [creating, setCreating] = useState(false);

  // Per-tab data states
  const [detailForm, setDetailForm] = useState(null);
  const [ownerData, setOwnerData] = useState(null);
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [tempPasswordShown, setTempPasswordShown] = useState('');
  const [provPasswordInput, setProvPasswordInput] = useState('');
  const [provisionSummary, setProvisionSummary] = useState(null);
  const [validationResult, setValidationResult] = useState(null);

  const [catalog, setCatalog] = useState({ features: [], templates: [] });
  const [features, setFeatures] = useState([]);
  const [subscription, setSubscription] = useState(null);
  const [limits, setLimits] = useState(null);
  const [branding, setBranding] = useState(null);
  const [notes, setNotes] = useState([]);
  const [noteForm, setNoteForm] = useState({ tag: 'GENERAL', note: '' });
  const [auditLogs, setAuditLogs] = useState([]);
  const [databases, setDatabases] = useState([]);

  const notify = (msg, type = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 5000);
  };

  useEffect(() => {
    if (!getDevToken()) {
      navigate('/dev-admin/login', { replace: true });
    }
  }, [navigate]);

  const loadRestaurants = useCallback(async () => {
    setLoading(true);
    try {
      const [list, cat] = await Promise.all([
        devAdminService.listRestaurants({ search, status: statusFilter }),
        devAdminService.getCatalog(),
      ]);
      setRestaurants(list);
      setCatalog(cat);
      if (list.length > 0 && !list.some((r) => r.id === selectedId)) {
        setSelectedId(list[0].id);
      }
    } catch (err) {
      if (err.response?.status === 401) {
        clearDevSession();
        navigate('/dev-admin/login', { replace: true });
      } else {
        notify(err.response?.data?.detail || 'Failed to load restaurants.', 'danger');
      }
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, selectedId, navigate]);

  useEffect(() => {
    loadRestaurants();
  }, [loadRestaurants]);

  const selectedRestaurant = useMemo(
    () => restaurants.find((r) => r.id === selectedId) || null,
    [restaurants, selectedId]
  );

  const loadTabData = useCallback(async () => {
    if (activeTab === 'databases') {
      try {
        setDatabases(await devAdminService.listDatabases());
      } catch (err) {
        notify(err.response?.data?.detail || 'Failed to load databases.', 'danger');
      }
      return;
    }
    if (!selectedId) return;
    try {
      if (activeTab === 'details' || activeTab === 'provisioning') {
        const r = await devAdminService.getRestaurant(selectedId);
        setDetailForm(r);
      } else if (activeTab === 'owner') {
        setOwnerData(await devAdminService.getOwner(selectedId));
      } else if (activeTab === 'features') {
        const res = await devAdminService.getFeatures(selectedId);
        setFeatures(res.features || []);
      } else if (activeTab === 'subscription') {
        setSubscription(await devAdminService.getSubscription(selectedId));
      } else if (activeTab === 'pricing') {
        const [fRes, pRes] = await Promise.all([
          devAdminService.getFeatures(selectedId),
          devAdminService.getPricing(selectedId),
        ]);
        setFeatures(fRes.features || []);
        setSubscription(pRes);
      } else if (activeTab === 'limits') {
        setLimits(await devAdminService.getLimits(selectedId));
      } else if (activeTab === 'branding') {
        setBranding(await devAdminService.getBranding(selectedId));
      } else if (activeTab === 'notes') {
        setNotes(await devAdminService.getNotes(selectedId));
      } else if (activeTab === 'audit') {
        setAuditLogs(await devAdminService.getAuditLogs(selectedId));
      }
    } catch (err) {
      notify(err.response?.data?.detail || 'Failed to load tab data.', 'danger');
    }
  }, [activeTab, selectedId]);

  useEffect(() => {
    loadTabData();
  }, [loadTabData]);

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    setCreating(true);
    try {
      const created = await devAdminService.createRestaurant(createForm);
      setShowCreateModal(false);
      setWizardStep(0);
      setCreateForm(EMPTY_CREATE);
      notify(`Draft restaurant "${created.name}" (${created.restaurant_code}) created. Validate & Provision when ready.`);
      await loadRestaurants();
      setSelectedId(created.id);
      setActiveTab('provisioning');
    } catch (err) {
      notify(err.response?.data?.detail || 'Failed to create draft restaurant.', 'danger');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveDetails = async (e) => {
    e.preventDefault();
    try {
      const updated = await devAdminService.updateRestaurant(selectedId, detailForm);
      setDetailForm(updated);
      await loadRestaurants();
      notify('Restaurant details saved.');
    } catch (err) {
      notify(err.response?.data?.detail || 'Failed to save details.', 'danger');
    }
  };

  const handleToggleFeature = async (featureKey, nextEnabled) => {
    try {
      const res = await devAdminService.updateFeatures(selectedId, [
        { feature_key: featureKey, enabled: nextEnabled },
      ]);
      setFeatures(res.features || []);
      setSubscription(res.subscription);
      notify('Feature licensing updated & pricing recalculated.');
    } catch (err) {
      const errs = err.response?.data?.errors;
      notify(errs?.length ? errs.join(' ') : (err.response?.data?.detail || 'Feature update blocked.'), 'danger');
    }
  };

  const handleApplyTemplate = async (templateCode) => {
    try {
      const res = await devAdminService.applyTemplate(selectedId, templateCode);
      setFeatures(res.features || []);
      setSubscription(res.subscription);
      notify(`Template "${templateCode}" applied.`);
    } catch (err) {
      notify(err.response?.data?.detail || 'Failed to apply template.', 'danger');
    }
  };

  const groupedFeatures = useMemo(() => {
    const groups = {};
    for (const f of features) {
      if (!groups[f.category]) groups[f.category] = [];
      groups[f.category].push(f);
    }
    return groups;
  }, [features]);

  const handleLogout = () => {
    clearDevSession();
    navigate('/dev-admin/login', { replace: true });
  };

  return (
    <div className="min-vh-100 bg-light d-flex flex-column">
      {/* Top Navbar */}
      <header className="bg-dark text-white px-3 px-md-4 py-3 shadow-sm d-flex flex-wrap align-items-center justify-content-between gap-2">
        <div className="d-flex align-items-center gap-2">
          <span
            className="rounded-circle d-inline-flex align-items-center justify-content-center fw-bold text-white"
            style={{ width: '34px', height: '34px', backgroundColor: '#F20D2D' }}
          >
            <FiShield size={18} />
          </span>
          <div>
            <h5 className="mb-0 fw-bold">Foodie Developer Control Center</h5>
            <div className="text-white-50" style={{ fontSize: '12px' }}>
              Master SaaS Layer · Multi-Restaurant Database Architecture
            </div>
          </div>
        </div>

        <div className="d-flex flex-wrap align-items-center gap-2">
          <button
            type="button"
            className="btn btn-outline-light btn-sm d-flex align-items-center gap-1"
            onClick={() => setActiveTab('databases')}
          >
            <FiDatabase size={14} /> Database Management
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm d-flex align-items-center gap-1"
            style={{ backgroundColor: '#F20D2D', borderColor: '#F20D2D' }}
            onClick={() => {
              setWizardStep(0);
              setShowCreateModal(true);
            }}
          >
            <FiPlus size={14} /> Create Restaurant
          </button>
          <span className="badge bg-secondary-subtle text-dark px-2 py-2">
            {devUser?.username || 'devadmin'}
          </span>
          <button type="button" className="btn btn-outline-secondary btn-sm text-white" onClick={handleLogout} title="Logout">
            <FiLogOut size={14} />
          </button>
        </div>
      </header>

      {toast && (
        <div className="container-fluid px-3 px-md-4 mt-3">
          <div className={`alert alert-${toast.type} py-2 px-3 mb-0 d-flex justify-content-between align-items-center`}>
            <span className="small fw-medium">{toast.msg}</span>
            <button type="button" className="btn-close btn-sm" onClick={() => setToast(null)} />
          </div>
        </div>
      )}

      {/* Main Layout */}
      <div className="container-fluid px-3 px-md-4 py-3 flex-grow-1">
        <div className="row g-3">
          {/* Left Registry Sidebar */}
          <div className="col-12 col-lg-3">
            <div className="card border-0 shadow-sm rounded-4 h-100">
              <div className="card-body p-3">
                <div className="d-flex align-items-center justify-content-between mb-2">
                  <h6 className="fw-bold mb-0">Restaurants ({restaurants.length})</h6>
                  <button type="button" className="btn btn-light btn-sm" onClick={loadRestaurants} title="Refresh">
                    <FiRefreshCw size={13} />
                  </button>
                </div>

                <div className="input-group input-group-sm mb-2">
                  <span className="input-group-text bg-white"><FiSearch size={13} /></span>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Search name, code, city..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>

                <select
                  className="form-select form-select-sm mb-3"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="ALL">All Statuses</option>
                  <option value="DRAFT">Draft</option>
                  <option value="TRIAL">Trial</option>
                  <option value="ACTIVE">Active</option>
                  <option value="SUSPENDED">Suspended</option>
                  <option value="EXPIRED">Expired</option>
                  <option value="ARCHIVED">Archived</option>
                </select>

                <div className="d-flex flex-column gap-2" style={{ maxHeight: '62vh', overflowY: 'auto' }}>
                  {loading && <div className="text-muted small py-3 text-center">Loading registry...</div>}
                  {!loading && restaurants.length === 0 && (
                    <div className="text-muted small py-4 text-center">
                      No restaurants yet. Click <strong>New Restaurant (Draft)</strong> to onboard one.
                    </div>
                  )}
                  {restaurants.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(r.id);
                        if (activeTab === 'databases') setActiveTab('details');
                      }}
                      className={`text-start btn p-2 rounded-3 border ${
                        selectedId === r.id ? 'border-danger bg-danger-subtle bg-opacity-10' : 'bg-white border-light-subtle'
                      }`}
                    >
                      <div className="d-flex justify-content-between align-items-center gap-1">
                        <span className="fw-semibold text-dark text-truncate small">{r.name}</span>
                        <span className={`badge ${STATUS_BADGE[r.status] || 'bg-secondary'}`} style={{ fontSize: '10px' }}>
                          {r.status}
                        </span>
                      </div>
                      <div className="d-flex justify-content-between text-muted mt-1" style={{ fontSize: '11px' }}>
                        <span>{r.restaurant_code}</span>
                        <span>{r.provisioning_status}</span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Right Workspace */}
          <div className="col-12 col-lg-9">
            <div className="card border-0 shadow-sm rounded-4">
              <div className="card-header bg-white border-bottom p-2 p-md-3">
                <div className="d-flex flex-wrap gap-1">
                  {TABS.map((t) => {
                    const Icon = t.icon;
                    const active = activeTab === t.key;
                    return (
                      <button
                        key={t.key}
                        type="button"
                        onClick={() => setActiveTab(t.key)}
                        className={`btn btn-sm d-flex align-items-center gap-1 rounded-3 ${
                          active ? 'btn-danger text-white' : 'btn-light text-secondary'
                        }`}
                        style={active ? { backgroundColor: '#F20D2D', borderColor: '#F20D2D' } : undefined}
                      >
                        <Icon size={13} />
                        <span>{t.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="card-body p-3 p-md-4">
                {activeTab === 'databases' ? (
                  <div>
                    <div className="d-flex flex-wrap justify-content-between align-items-center mb-3 gap-2">
                      <div>
                        <h5 className="fw-bold mb-0">Database Management (Developer Only)</h5>
                        <p className="text-muted small mb-0">Independent tenant MySQL databases. Delete action is permanently disabled.</p>
                      </div>
                      <button type="button" className="btn btn-outline-secondary btn-sm" onClick={loadTabData}>
                        <FiRefreshCw size={13} /> Refresh Sizes
                      </button>
                    </div>
                    <div className="table-responsive">
                      <table className="table table-hover align-middle small">
                        <thead className="table-light">
                          <tr>
                            <th>Restaurant</th>
                            <th>Database Name</th>
                            <th>Status</th>
                            <th>Size / Storage</th>
                            <th>Last Backup</th>
                            <th>Backup Status</th>
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {databases.map((d) => (
                            <tr key={d.id}>
                              <td>
                                <div className="fw-semibold">{d.restaurant_name}</div>
                                <div className="text-muted" style={{ fontSize: '11px' }}>{d.restaurant_code}</div>
                              </td>
                              <td><code>{d.db_name}</code></td>
                              <td><span className={`badge ${STATUS_BADGE[d.db_status] || 'bg-secondary'}`}>{d.db_status}</span></td>
                              <td>{d.database_size_mb} MB / {d.storage_used_mb} MB</td>
                              <td>{d.last_backup_at ? new Date(d.last_backup_at).toLocaleString() : 'Never'}</td>
                              <td><span className="badge bg-light text-dark border">{d.backup_status}</span></td>
                              <td>
                                <div className="d-flex flex-wrap gap-1">
                                  <button
                                    type="button"
                                    className="btn btn-outline-primary btn-sm py-0 px-2"
                                    onClick={async () => {
                                      await devAdminService.backupDatabase(d.id);
                                      notify(`Backup metadata recorded for ${d.db_name}.`);
                                      loadTabData();
                                    }}
                                  >
                                    Backup
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-outline-secondary btn-sm py-0 px-2"
                                    onClick={async () => {
                                      await devAdminService.restoreDatabase(d.id);
                                      notify(`Restore request logged for ${d.db_name}.`);
                                    }}
                                  >
                                    Restore
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-outline-dark btn-sm py-0 px-2"
                                    onClick={async () => {
                                      await devAdminService.archiveDatabase(d.id);
                                      notify(`${d.db_name} archived.`);
                                      loadTabData();
                                    }}
                                  >
                                    Archive
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                          {databases.length === 0 && (
                            <tr><td colSpan={7} className="text-center text-muted py-4">No databases registered yet.</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : !selectedRestaurant ? (
                  <div className="text-center text-muted py-5">
                    Select a restaurant from the left registry or create a new Draft restaurant.
                  </div>
                ) : (
                  <>
                    {/* TAB 1: RESTAURANT DETAILS */}
                    {activeTab === 'details' && detailForm && (
                      <form onSubmit={handleSaveDetails}>
                        <div className="d-flex flex-wrap justify-content-between align-items-center mb-3 gap-2">
                          <div>
                            <h5 className="fw-bold mb-0">{detailForm.name}</h5>
                            <div className="text-muted small">
                              ID #{detailForm.id} · Created {new Date(detailForm.created_at).toLocaleDateString()} · Status:{' '}
                              <span className={`badge ${STATUS_BADGE[detailForm.status] || 'bg-secondary'}`}>{detailForm.status}</span>
                            </div>
                          </div>
                          <div className="d-flex flex-wrap gap-2">
                            <button
                              type="button"
                              className="btn btn-success btn-sm"
                              onClick={async () => {
                                const r = await devAdminService.activateRestaurant(selectedId);
                                setDetailForm(r);
                                loadRestaurants();
                                notify('Restaurant activated.');
                              }}
                            >
                              Activate
                            </button>
                            <button
                              type="button"
                              className="btn btn-warning btn-sm"
                              onClick={async () => {
                                const r = await devAdminService.suspendRestaurant(selectedId);
                                setDetailForm(r);
                                loadRestaurants();
                                notify('Restaurant suspended.');
                              }}
                            >
                              Suspend
                            </button>
                            <button type="submit" className="btn btn-danger btn-sm">Save Changes</button>
                          </div>
                        </div>

                        <div className="row g-3">
                          <div className="col-12 col-md-6">
                            <label className="form-label small fw-semibold">Restaurant Name</label>
                            <input className="form-control form-control-sm" value={detailForm.name || ''} onChange={(e) => setDetailForm({ ...detailForm, name: e.target.value })} />
                          </div>
                          <div className="col-12 col-md-6">
                            <label className="form-label small fw-semibold">
                              Restaurant Code {detailForm.is_code_immutable && <span className="badge bg-secondary ms-1">Immutable</span>}
                            </label>
                            <input
                              className="form-control form-control-sm"
                              value={detailForm.restaurant_code || ''}
                              disabled={detailForm.is_code_immutable}
                              onChange={(e) => setDetailForm({ ...detailForm, restaurant_code: e.target.value.toUpperCase() })}
                            />
                          </div>
                          <div className="col-12 col-md-4">
                            <label className="form-label small fw-semibold">Restaurant Type</label>
                            <select className="form-select form-select-sm" value={detailForm.restaurant_type || 'RESTAURANT'} onChange={(e) => setDetailForm({ ...detailForm, restaurant_type: e.target.value })}>
                              <option value="RESTAURANT">Restaurant</option>
                              <option value="CAFE">Cafe</option>
                              <option value="BAKERY">Bakery</option>
                              <option value="CLOUD_KITCHEN">Cloud Kitchen</option>
                              <option value="FOOD_COURT">Food Court</option>
                              <option value="BAR">Bar</option>
                            </select>
                          </div>
                          <div className="col-12 col-md-4">
                            <label className="form-label small fw-semibold">Owner Name</label>
                            <input className="form-control form-control-sm" value={detailForm.owner_name || ''} onChange={(e) => setDetailForm({ ...detailForm, owner_name: e.target.value })} />
                          </div>
                          <div className="col-12 col-md-4">
                            <label className="form-label small fw-semibold">Email</label>
                            <input className="form-control form-control-sm" value={detailForm.email || ''} onChange={(e) => setDetailForm({ ...detailForm, email: e.target.value })} />
                          </div>
                          <div className="col-12 col-md-4">
                            <label className="form-label small fw-semibold">Phone</label>
                            <input className="form-control form-control-sm" value={detailForm.phone || ''} onChange={(e) => setDetailForm({ ...detailForm, phone: e.target.value })} />
                          </div>
                          <div className="col-12 col-md-4">
                            <label className="form-label small fw-semibold">City</label>
                            <input className="form-control form-control-sm" value={detailForm.city || ''} onChange={(e) => setDetailForm({ ...detailForm, city: e.target.value })} />
                          </div>
                          <div className="col-12 col-md-4">
                            <label className="form-label small fw-semibold">GST</label>
                            <input className="form-control form-control-sm" value={detailForm.gst_number || ''} onChange={(e) => setDetailForm({ ...detailForm, gst_number: e.target.value })} />
                          </div>
                          <div className="col-12 col-md-4">
                            <label className="form-label small fw-semibold">FSSAI</label>
                            <input className="form-control form-control-sm" value={detailForm.fssai_number || ''} onChange={(e) => setDetailForm({ ...detailForm, fssai_number: e.target.value })} />
                          </div>
                          <div className="col-12 col-md-8">
                            <label className="form-label small fw-semibold">Address</label>
                            <input className="form-control form-control-sm" value={detailForm.address || ''} onChange={(e) => setDetailForm({ ...detailForm, address: e.target.value })} />
                          </div>
                        </div>
                      </form>
                    )}

                    {/* PROVISIONING TAB */}
                    {activeTab === 'provisioning' && detailForm && (
                      <div>
                        <h5 className="fw-bold mb-1">Database Provisioning Workflow</h5>
                        <p className="text-muted small mb-3">
                          Draft → Configuration Complete → Validate → Provision Database &amp; Run Migrations → Create Owner → Activate.
                        </p>
                        <div className="p-3 rounded-3 bg-light border mb-3 d-flex flex-wrap justify-content-between align-items-center gap-2">
                          <div>
                            <div className="small text-muted">Provisioning Status</div>
                            <span className={`badge ${STATUS_BADGE[detailForm.provisioning_status] || 'bg-secondary'} fs-6 mt-1`}>
                              {detailForm.provisioning_status}
                            </span>
                            {detailForm.database && (
                              <div className="small text-muted mt-1">
                                Target DB: <code>{detailForm.database.db_name}</code> ({detailForm.database.status})
                              </div>
                            )}
                          </div>
                          <div className="d-flex flex-wrap gap-2">
                            <button
                              type="button"
                              className="btn btn-outline-primary btn-sm"
                              onClick={async () => {
                                try {
                                  const res = await devAdminService.validateRestaurant(selectedId);
                                  setValidationResult(res);
                                  loadTabData();
                                  loadRestaurants();
                                  notify('Validation passed! Ready for provisioning.');
                                } catch (err) {
                                  setValidationResult(err.response?.data || { valid: false, errors: ['Validation failed'] });
                                }
                              }}
                            >
                              Validate
                            </button>
                            <button
                              type="button"
                              className="btn btn-success btn-sm"
                              disabled={detailForm.provisioning_status === 'PROVISIONED'}
                              onClick={async () => {
                                try {
                                  const res = await devAdminService.provisionRestaurant(selectedId, provPasswordInput);
                                  setTempPasswordShown(res.temporary_password || '');
                                  setProvisionSummary(res);
                                  loadTabData();
                                  loadRestaurants();
                                  notify(`Provisioned DB ${res.db_name} & activated restaurant!`);
                                } catch (err) {
                                  notify(err.response?.data?.detail || 'Provisioning failed.', 'danger');
                                  loadTabData();
                                }
                              }}
                            >
                              Provision
                            </button>
                            {detailForm.provisioning_status === 'FAILED' && (
                              <button
                                type="button"
                                className="btn btn-warning btn-sm"
                                onClick={async () => {
                                  try {
                                    const res = await devAdminService.retryProvision(selectedId, provPasswordInput);
                                    setTempPasswordShown(res.temporary_password || '');
                                    setProvisionSummary(res);
                                    loadTabData();
                                    loadRestaurants();
                                    notify(`Retry succeeded! DB ${res.db_name} active.`);
                                  } catch (err) {
                                    notify(err.response?.data?.detail || 'Retry failed.', 'danger');
                                  }
                                }}
                              >
                                Retry
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-outline-dark btn-sm"
                              onClick={async () => {
                                await devAdminService.archiveRestaurant(selectedId);
                                loadTabData();
                                loadRestaurants();
                                notify('Restaurant archived (database preserved).');
                              }}
                            >
                              Archive
                            </button>
                          </div>
                        </div>

                        <div className="mb-3" style={{ maxWidth: '360px' }}>
                          <label className="form-label small fw-semibold">Optional Initial Owner Password (auto-generated if blank)</label>
                          <input
                            type="text"
                            className="form-control form-control-sm"
                            placeholder="Leave blank to auto-generate"
                            value={provPasswordInput}
                            onChange={(e) => setProvPasswordInput(e.target.value)}
                          />
                        </div>

                        {provisionSummary && (
                          <div className="card border-success bg-success-subtle bg-opacity-10 rounded-4 p-3 mb-3">
                            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                              <h6 className="fw-bold text-success mb-0">Provisioning Complete — Setup Sheet</h6>
                              <div className="d-flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  className="btn btn-outline-dark btn-sm"
                                  onClick={() => {
                                    const text = [
                                      `Restaurant: ${provisionSummary.restaurant_name} (${provisionSummary.restaurant_code})`,
                                      `Database: ${provisionSummary.db_name}`,
                                      `Owner Username: ${provisionSummary.owner_username}`,
                                      provisionSummary.temporary_password ? `Temporary Password: ${provisionSummary.temporary_password}` : null,
                                      `Login URL: ${window.location.origin}${provisionSummary.login_url}`,
                                      `Plan: ${provisionSummary.subscription_plan}`,
                                    ].filter(Boolean).join('\n');
                                    navigator.clipboard?.writeText(text);
                                    notify('Credentials copied to clipboard.');
                                  }}
                                >
                                  Copy Credentials
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-outline-primary btn-sm"
                                  onClick={async () => {
                                    const res = await devAdminService.sendCredentialsEmail(selectedId, {
                                      temporary_password: provisionSummary.temporary_password || '',
                                      login_url: `${window.location.origin}${provisionSummary.login_url}`,
                                    });
                                    notify(res.sent ? `Credentials email sent to ${res.recipient}.` : `Email logged (SMTP: ${res.error || 'not configured'}).`);
                                  }}
                                >
                                  Send Credentials Email
                                </button>
                                <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => window.print()}>
                                  Print Setup Sheet
                                </button>
                              </div>
                            </div>
                            <div className="row g-2 small">
                              <div className="col-md-4"><strong>Restaurant:</strong> {provisionSummary.restaurant_name}</div>
                              <div className="col-md-4"><strong>Code:</strong> <code>{provisionSummary.restaurant_code}</code></div>
                              <div className="col-md-4"><strong>Database:</strong> <code>{provisionSummary.db_name}</code></div>
                              <div className="col-md-4"><strong>Owner Username:</strong> <code>{provisionSummary.owner_username}</code></div>
                              <div className="col-md-4"><strong>Temporary Password:</strong> <code>{provisionSummary.temporary_password || '(custom password set)'}</code></div>
                              <div className="col-md-4"><strong>Plan:</strong> {provisionSummary.subscription_plan}</div>
                              <div className="col-12"><strong>Login URL:</strong> <code>{window.location.origin}{provisionSummary.login_url}</code></div>
                              {Array.isArray(provisionSummary.enabled_features) && (
                                <div className="col-12">
                                  <strong>Enabled Features ({provisionSummary.enabled_features.length}):</strong>{' '}
                                  <span className="text-muted">{provisionSummary.enabled_features.join(', ')}</span>
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                        {tempPasswordShown && !provisionSummary && (
                          <div className="alert alert-info small">
                            <strong>Generated Owner Temporary Password:</strong> <code>{tempPasswordShown}</code> (save now — shown once)
                          </div>
                        )}
                        {validationResult && !validationResult.valid && (
                          <div className="alert alert-danger small">
                            <strong>Validation Errors:</strong>
                            <ul className="mb-0 mt-1">
                              {(validationResult.errors || []).map((er, i) => <li key={i}>{er}</li>)}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}

                    {/* TAB 2: OWNER ACCOUNT */}
                    {activeTab === 'owner' && ownerData && (
                      <div>
                        <h5 className="fw-bold mb-3">Owner Account Management</h5>
                        <div className="row g-3 mb-4">
                          <div className="col-md-4"><div className="p-3 bg-light rounded-3"><div className="small text-muted">Username</div><div className="fw-bold">{ownerData.owner_username}</div></div></div>
                          <div className="col-md-4"><div className="p-3 bg-light rounded-3"><div className="small text-muted">Email</div><div className="fw-bold">{ownerData.owner_email}</div></div></div>
                          <div className="col-md-4"><div className="p-3 bg-light rounded-3"><div className="small text-muted">Mobile</div><div className="fw-bold">{ownerData.owner_mobile}</div></div></div>
                          <div className="col-md-4"><div className="p-3 bg-light rounded-3"><div className="small text-muted">Account Status</div><div className="fw-bold">{ownerData.owner_status}</div></div></div>
                          <div className="col-md-4"><div className="p-3 bg-light rounded-3"><div className="small text-muted">Force Password Change</div><div className="fw-bold">{ownerData.force_password_change ? 'Required' : 'No'}</div></div></div>
                          <div className="col-md-4"><div className="p-3 bg-light rounded-3"><div className="small text-muted">Last Login</div><div className="fw-bold">{ownerData.owner_last_login ? new Date(ownerData.owner_last_login).toLocaleString() : 'Never'}</div></div></div>
                        </div>

                        <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
                          <input
                            type="password"
                            className="form-control form-control-sm"
                            style={{ maxWidth: '240px' }}
                            placeholder="New password (min 6 chars)"
                            value={newPasswordInput}
                            onChange={(e) => setNewPasswordInput(e.target.value)}
                          />
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={async () => {
                              try {
                                await devAdminService.resetOwnerPassword(selectedId, newPasswordInput);
                                setNewPasswordInput('');
                                notify('Owner password reset.');
                              } catch (err) {
                                notify(err.response?.data?.detail || 'Reset failed.', 'danger');
                              }
                            }}
                          >
                            Reset Password
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline-primary btn-sm"
                            onClick={async () => {
                              const res = await devAdminService.generateTempPassword(selectedId);
                              setTempPasswordShown(res.temporary_password || '');
                              loadTabData();
                              notify('Temporary password generated.');
                            }}
                          >
                            Generate Temporary Password
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline-warning btn-sm"
                            onClick={async () => {
                              await devAdminService.forcePasswordChange(selectedId);
                              loadTabData();
                              notify('Force password change enabled.');
                            }}
                          >
                            Force Password Change
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline-success btn-sm"
                            onClick={async () => {
                              await devAdminService.unlockOwner(selectedId);
                              loadTabData();
                              notify('Owner account unlocked.');
                            }}
                          >
                            Unlock Account
                          </button>
                        </div>

                        {provisionSummary && (
                          <div className="card border-success bg-success-subtle bg-opacity-10 rounded-4 p-3 mb-3">
                            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                              <h6 className="fw-bold text-success mb-0">Provisioning Complete — Setup Sheet</h6>
                              <div className="d-flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  className="btn btn-outline-dark btn-sm"
                                  onClick={() => {
                                    const text = [
                                      `Restaurant: ${provisionSummary.restaurant_name} (${provisionSummary.restaurant_code})`,
                                      `Database: ${provisionSummary.db_name}`,
                                      `Owner Username: ${provisionSummary.owner_username}`,
                                      provisionSummary.temporary_password ? `Temporary Password: ${provisionSummary.temporary_password}` : null,
                                      `Login URL: ${window.location.origin}${provisionSummary.login_url}`,
                                      `Plan: ${provisionSummary.subscription_plan}`,
                                    ].filter(Boolean).join('\n');
                                    navigator.clipboard?.writeText(text);
                                    notify('Credentials copied to clipboard.');
                                  }}
                                >
                                  Copy Credentials
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-outline-primary btn-sm"
                                  onClick={async () => {
                                    const res = await devAdminService.sendCredentialsEmail(selectedId, {
                                      temporary_password: provisionSummary.temporary_password || '',
                                      login_url: `${window.location.origin}${provisionSummary.login_url}`,
                                    });
                                    notify(res.sent ? `Credentials email sent to ${res.recipient}.` : `Email logged (SMTP: ${res.error || 'not configured'}).`);
                                  }}
                                >
                                  Send Credentials Email
                                </button>
                                <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => window.print()}>
                                  Print Setup Sheet
                                </button>
                              </div>
                            </div>
                            <div className="row g-2 small">
                              <div className="col-md-4"><strong>Restaurant:</strong> {provisionSummary.restaurant_name}</div>
                              <div className="col-md-4"><strong>Code:</strong> <code>{provisionSummary.restaurant_code}</code></div>
                              <div className="col-md-4"><strong>Database:</strong> <code>{provisionSummary.db_name}</code></div>
                              <div className="col-md-4"><strong>Owner Username:</strong> <code>{provisionSummary.owner_username}</code></div>
                              <div className="col-md-4"><strong>Temporary Password:</strong> <code>{provisionSummary.temporary_password || '(custom password set)'}</code></div>
                              <div className="col-md-4"><strong>Plan:</strong> {provisionSummary.subscription_plan}</div>
                              <div className="col-12"><strong>Login URL:</strong> <code>{window.location.origin}{provisionSummary.login_url}</code></div>
                              {Array.isArray(provisionSummary.enabled_features) && (
                                <div className="col-12">
                                  <strong>Enabled Features ({provisionSummary.enabled_features.length}):</strong>{' '}
                                  <span className="text-muted">{provisionSummary.enabled_features.join(', ')}</span>
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                        {tempPasswordShown && !provisionSummary && (
                          <div className="alert alert-info small">
                            <strong>Temporary Password:</strong> <code>{tempPasswordShown}</code>
                          </div>
                        )}
                      </div>
                    )}

                    {/* TAB 3: FEATURE LICENSING */}
                    {activeTab === 'features' && (
                      <div>
                        <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
                          <div>
                            <h5 className="fw-bold mb-0">Feature Licensing &amp; Dependencies</h5>
                            <p className="text-muted small mb-0">Toggle modules or apply Plan / Restaurant Type templates. Dependency rules are strictly enforced.</p>
                          </div>
                        </div>

                        <div className="p-3 bg-light rounded-3 mb-3 d-flex flex-wrap gap-3">
                          <div>
                            <div className="small fw-semibold text-secondary mb-1">Plan Templates</div>
                            <div className="d-flex flex-wrap gap-1">
                              {(catalog.templates || []).filter((t) => t.template_kind === 'PLAN').map((t) => (
                                <button key={t.code} type="button" className="btn btn-outline-dark btn-sm" onClick={() => handleApplyTemplate(t.code)}>
                                  {t.name}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div>
                            <div className="small fw-semibold text-secondary mb-1">Restaurant Type Templates</div>
                            <div className="d-flex flex-wrap gap-1">
                              {(catalog.templates || []).filter((t) => t.template_kind === 'RESTAURANT_TYPE').map((t) => (
                                <button key={t.code} type="button" className="btn btn-outline-primary btn-sm" onClick={() => handleApplyTemplate(t.code)}>
                                  {t.name}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>

                        <div className="d-flex flex-column gap-3">
                          {Object.entries(groupedFeatures).map(([cat, items]) => (
                            <div key={cat} className="border rounded-3 p-3">
                              <h6 className="fw-bold mb-2">{CATEGORY_LABELS[cat] || cat}</h6>
                              <div className="row g-2">
                                {items.map((f) => (
                                  <div key={f.feature_key} className="col-12 col-md-6">
                                    <div className="d-flex align-items-center justify-content-between p-2 rounded-2 bg-light">
                                      <div className="me-2">
                                        <div className="fw-semibold small d-flex align-items-center gap-1 flex-wrap">
                                          <span>{f.feature_name}</span>
                                          {f.future_feature && <span className="badge bg-info-subtle text-info" style={{ fontSize: '10px' }}>Future</span>}
                                        </div>
                                        {(f.depends_on || []).length > 0 && (
                                          <div className="text-muted" style={{ fontSize: '11px' }}>
                                            Requires: {f.depends_on.join(', ')}
                                          </div>
                                        )}
                                      </div>
                                      <div className="form-check form-switch mb-0">
                                        <input
                                          className="form-check-input"
                                          type="checkbox"
                                          checked={Boolean(f.enabled)}
                                          onChange={(e) => handleToggleFeature(f.feature_key, e.target.checked)}
                                        />
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* TAB 4: SUBSCRIPTION */}
                    {activeTab === 'subscription' && subscription && (
                      <div>
                        <h5 className="fw-bold mb-3">Subscription Management</h5>
                        <div className="row g-3 mb-3">
                          <div className="col-6 col-md-3"><div className="p-3 bg-light rounded-3"><div className="small text-muted">Plan</div><div className="fw-bold">{subscription.template_code}</div></div></div>
                          <div className="col-6 col-md-3"><div className="p-3 bg-light rounded-3"><div className="small text-muted">Billing Cycle</div><div className="fw-bold">{subscription.billing_cycle}</div></div></div>
                          <div className="col-6 col-md-3"><div className="p-3 bg-light rounded-3"><div className="small text-muted">Status</div><div className="fw-bold">{subscription.status}</div></div></div>
                          <div className="col-6 col-md-3"><div className="p-3 bg-light rounded-3"><div className="small text-muted">Days Remaining</div><div className="fw-bold">{subscription.days_remaining}</div></div></div>
                          <div className="col-6 col-md-4"><div className="p-3 bg-light rounded-3"><div className="small text-muted">Start Date</div><div className="fw-bold">{subscription.start_date}</div></div></div>
                          <div className="col-6 col-md-4"><div className="p-3 bg-light rounded-3"><div className="small text-muted">End Date</div><div className="fw-bold">{subscription.end_date || '-'}</div></div></div>
                          <div className="col-6 col-md-4"><div className="p-3 bg-light rounded-3"><div className="small text-muted">Expiry Date</div><div className="fw-bold">{subscription.expiry_date || '-'}</div></div></div>
                        </div>

                        <div className="d-flex flex-wrap gap-2">
                          <button type="button" className="btn btn-success btn-sm" onClick={async () => { setSubscription(await devAdminService.renewSubscription(selectedId, 'MONTHLY')); notify('Subscription renewed (Monthly).'); }}>Renew Monthly</button>
                          <button type="button" className="btn btn-success btn-sm" onClick={async () => { setSubscription(await devAdminService.renewSubscription(selectedId, 'YEARLY')); notify('Subscription renewed (Yearly).'); }}>Renew Yearly</button>
                          <button type="button" className="btn btn-outline-primary btn-sm" onClick={async () => { setSubscription(await devAdminService.extendSubscription(selectedId, 30)); notify('Extended by 30 days.'); }}>Extend +30 Days</button>
                          <button type="button" className="btn btn-outline-dark btn-sm" onClick={async () => { setSubscription(await devAdminService.upgradeSubscription(selectedId, 'ENTERPRISE')); notify('Upgraded to Enterprise.'); }}>Upgrade Enterprise</button>
                          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={async () => { setSubscription(await devAdminService.downgradeSubscription(selectedId, 'STARTER')); notify('Downgraded to Starter.'); }}>Downgrade Starter</button>
                        </div>
                      </div>
                    )}

                    {/* TAB 5: PRICING ENGINE */}
                    {activeTab === 'pricing' && subscription && (
                      <div>
                        <h5 className="fw-bold mb-3">Pricing Engine (Auto-Calculated)</h5>
                        <div className="row g-3 mb-4">
                          <div className="col-6 col-md-3"><div className="p-3 bg-light rounded-3"><div className="small text-muted">Base Plan (Monthly)</div><div className="fw-bold">₹{subscription.base_plan_monthly}</div></div></div>
                          <div className="col-6 col-md-3"><div className="p-3 bg-light rounded-3"><div className="small text-muted">Feature Addons (Mo)</div><div className="fw-bold">₹{subscription.feature_addons_monthly}</div></div></div>
                          <div className="col-6 col-md-3"><div className="p-3 bg-success-subtle rounded-3"><div className="small text-success">Monthly Total</div><div className="fw-bold text-success fs-5">₹{subscription.monthly_total}</div></div></div>
                          <div className="col-6 col-md-3"><div className="p-3 bg-primary-subtle rounded-3"><div className="small text-primary">Yearly Total</div><div className="fw-bold text-primary fs-5">₹{subscription.yearly_total}</div></div></div>
                        </div>

                        <div className="table-responsive" style={{ maxHeight: '420px', overflowY: 'auto' }}>
                          <table className="table table-sm align-middle small">
                            <thead className="table-light">
                              <tr>
                                <th>Feature</th>
                                <th>Enabled</th>
                                <th>Monthly Price (₹)</th>
                                <th>Yearly Price (₹)</th>
                              </tr>
                            </thead>
                            <tbody>
                              {features.map((f, idx) => (
                                <tr key={f.feature_key}>
                                  <td>{f.feature_name}</td>
                                  <td><span className={`badge ${f.enabled ? 'bg-success' : 'bg-secondary'}`}>{f.enabled ? 'ON' : 'OFF'}</span></td>
                                  <td style={{ width: '140px' }}>
                                    <input
                                      type="number"
                                      step="0.01"
                                      className="form-control form-control-sm"
                                      value={f.monthly_price}
                                      onChange={(e) => {
                                        const next = [...features];
                                        next[idx] = { ...f, monthly_price: e.target.value };
                                        setFeatures(next);
                                      }}
                                    />
                                  </td>
                                  <td style={{ width: '140px' }}>
                                    <input
                                      type="number"
                                      step="0.01"
                                      className="form-control form-control-sm"
                                      value={f.yearly_price}
                                      onChange={(e) => {
                                        const next = [...features];
                                        next[idx] = { ...f, yearly_price: e.target.value };
                                        setFeatures(next);
                                      }}
                                    />
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm mt-2"
                          onClick={async () => {
                            const updated = await devAdminService.updatePricing(selectedId, features);
                            setSubscription(updated);
                            notify('Pricing saved & totals recalculated.');
                          }}
                        >
                          Save &amp; Recalculate Pricing
                        </button>
                      </div>
                    )}

                    {/* TAB 6: LIMITS */}
                    {activeTab === 'limits' && limits && (
                      <div>
                        <h5 className="fw-bold mb-3">Resource Limits (Configuration Only)</h5>
                        <div className="row g-3 mb-3">
                          <div className="col-md-6">
                            <div className="p-3 border rounded-3">
                              <div className="d-flex justify-content-between small fw-semibold mb-1">
                                <span>Branches</span>
                                <span>{limits.current_branches} / {limits.allowed_branches} ({limits.branch_usage_pct}%)</span>
                              </div>
                              <div className="progress mb-2" style={{ height: '8px' }}>
                                <div className="progress-bar bg-danger" style={{ width: `${limits.branch_usage_pct}%` }} />
                              </div>
                              <div className="small text-muted">Remaining: {limits.remaining_branches}</div>
                            </div>
                          </div>
                          <div className="col-md-6">
                            <div className="p-3 border rounded-3">
                              <div className="d-flex justify-content-between small fw-semibold mb-1">
                                <span>Users</span>
                                <span>{limits.current_users} / {limits.allowed_users} ({limits.user_usage_pct}%)</span>
                              </div>
                              <div className="progress mb-2" style={{ height: '8px' }}>
                                <div className="progress-bar bg-primary" style={{ width: `${limits.user_usage_pct}%` }} />
                              </div>
                              <div className="small text-muted">Remaining: {limits.remaining_users}</div>
                            </div>
                          </div>
                        </div>

                        <div className="row g-3">
                          <div className="col-6 col-md-3">
                            <label className="form-label small fw-semibold">Allowed Branches</label>
                            <input type="number" className="form-control form-control-sm" value={limits.allowed_branches} onChange={(e) => setLimits({ ...limits, allowed_branches: e.target.value })} />
                          </div>
                          <div className="col-6 col-md-3">
                            <label className="form-label small fw-semibold">Allowed Users</label>
                            <input type="number" className="form-control form-control-sm" value={limits.allowed_users} onChange={(e) => setLimits({ ...limits, allowed_users: e.target.value })} />
                          </div>
                          <div className="col-6 col-md-3">
                            <label className="form-label small fw-semibold">Allowed POS Devices</label>
                            <input type="number" className="form-control form-control-sm" value={limits.allowed_pos_devices} onChange={(e) => setLimits({ ...limits, allowed_pos_devices: e.target.value })} />
                          </div>
                          <div className="col-6 col-md-3">
                            <label className="form-label small fw-semibold">Allowed Kitchen Devices</label>
                            <input type="number" className="form-control form-control-sm" value={limits.allowed_kitchen_devices} onChange={(e) => setLimits({ ...limits, allowed_kitchen_devices: e.target.value })} />
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm mt-3"
                          onClick={async () => {
                            setLimits(await devAdminService.updateLimits(selectedId, limits));
                            notify('Limits updated.');
                          }}
                        >
                          Save Limits
                        </button>
                      </div>
                    )}

                    {/* TAB 7: BRANDING */}
                    {activeTab === 'branding' && branding && (
                      <div>
                        <h5 className="fw-bold mb-1">Branding Configuration (Store Only)</h5>
                        <p className="text-muted small mb-3">Stored for white-label readiness; current Foodie UI branding remains unchanged.</p>
                        <div className="row g-3">
                          <div className="col-md-6">
                            <label className="form-label small fw-semibold">Application Name</label>
                            <input className="form-control form-control-sm" value={branding.application_name || ''} onChange={(e) => setBranding({ ...branding, application_name: e.target.value })} />
                          </div>
                          <div className="col-md-6">
                            <label className="form-label small fw-semibold">Logo URL</label>
                            <input className="form-control form-control-sm" value={branding.logo_url || ''} onChange={(e) => setBranding({ ...branding, logo_url: e.target.value })} />
                          </div>
                          <div className="col-md-3">
                            <label className="form-label small fw-semibold">Primary Color</label>
                            <input type="color" className="form-control form-control-color w-100" value={branding.primary_color || '#F20D2D'} onChange={(e) => setBranding({ ...branding, primary_color: e.target.value })} />
                          </div>
                          <div className="col-md-3">
                            <label className="form-label small fw-semibold">Secondary Color</label>
                            <input type="color" className="form-control form-control-color w-100" value={branding.secondary_color || '#101B29'} onChange={(e) => setBranding({ ...branding, secondary_color: e.target.value })} />
                          </div>
                          <div className="col-md-6">
                            <label className="form-label small fw-semibold">Email Header Logo URL</label>
                            <input className="form-control form-control-sm" value={branding.email_header_logo_url || ''} onChange={(e) => setBranding({ ...branding, email_header_logo_url: e.target.value })} />
                          </div>
                          <div className="col-12">
                            <label className="form-label small fw-semibold">Login Banner URL</label>
                            <input className="form-control form-control-sm" value={branding.login_banner_url || ''} onChange={(e) => setBranding({ ...branding, login_banner_url: e.target.value })} />
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm mt-3"
                          onClick={async () => {
                            setBranding(await devAdminService.updateBranding(selectedId, branding));
                            notify('Branding configuration saved.');
                          }}
                        >
                          Save Branding
                        </button>
                      </div>
                    )}

                    {/* TAB 8: INTERNAL NOTES */}
                    {activeTab === 'notes' && (
                      <div>
                        <h5 className="fw-bold mb-1">Internal Developer Notes</h5>
                        <p className="text-muted small mb-3">Developer-only records. Never visible to restaurant users.</p>
                        <div className="d-flex flex-wrap gap-2 mb-3">
                          <select
                            className="form-select form-select-sm"
                            style={{ maxWidth: '220px' }}
                            value={noteForm.tag}
                            onChange={(e) => setNoteForm({ ...noteForm, tag: e.target.value })}
                          >
                            <option value="TRAINING_COMPLETE">Training Complete</option>
                            <option value="RENEWAL_PENDING">Renewal Pending</option>
                            <option value="FEATURE_REQUESTED">Feature Requested</option>
                            <option value="FUTURE_UPGRADE_REQUESTED">Future Upgrade Requested</option>
                            <option value="GENERAL">General</option>
                          </select>
                          <input
                            className="form-control form-control-sm flex-grow-1"
                            placeholder="Add internal developer note..."
                            value={noteForm.note}
                            onChange={(e) => setNoteForm({ ...noteForm, note: e.target.value })}
                          />
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={async () => {
                              if (!noteForm.note.trim()) return;
                              await devAdminService.addNote(selectedId, noteForm.tag, noteForm.note);
                              setNoteForm({ ...noteForm, note: '' });
                              loadTabData();
                              notify('Note added.');
                            }}
                          >
                            Add Note
                          </button>
                        </div>
                        <div className="d-flex flex-column gap-2">
                          {notes.map((n) => (
                            <div key={n.id} className="p-3 bg-light rounded-3 border">
                              <div className="d-flex justify-content-between align-items-center mb-1">
                                <span className="badge bg-dark-subtle text-dark">{n.tag}</span>
                                <span className="text-muted small">{n.author} · {new Date(n.created_at).toLocaleString()}</span>
                              </div>
                              <div className="small">{n.note}</div>
                            </div>
                          ))}
                          {notes.length === 0 && <div className="text-muted small">No internal notes yet.</div>}
                        </div>
                      </div>
                    )}

                    {/* TAB 9: AUDIT LOGS */}
                    {activeTab === 'audit' && (
                      <div>
                        <h5 className="fw-bold mb-3">SaaS Audit Logs</h5>
                        <div className="table-responsive">
                          <table className="table table-sm align-middle small">
                            <thead className="table-light">
                              <tr>
                                <th>Timestamp</th>
                                <th>Action</th>
                                <th>Actor</th>
                                <th>Entity</th>
                                <th>Details</th>
                              </tr>
                            </thead>
                            <tbody>
                              {auditLogs.map((l) => (
                                <tr key={l.id}>
                                  <td>{new Date(l.created_at).toLocaleString()}</td>
                                  <td><span className="badge bg-light text-dark border">{l.action}</span></td>
                                  <td>{l.actor}</td>
                                  <td>{l.entity_type} #{l.entity_id}</td>
                                  <td><code style={{ fontSize: '11px' }}>{JSON.stringify(l.details)}</code></td>
                                </tr>
                              ))}
                              {auditLogs.length === 0 && <tr><td colSpan={5} className="text-center text-muted py-3">No audit events yet.</td></tr>}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Create Restaurant Wizard Modal */}
      {showCreateModal && (
        <div className="modal show d-block" style={{ backgroundColor: 'rgba(15,23,42,0.55)' }}>
          <div className="modal-dialog modal-lg modal-dialog-centered">
            <div className="modal-content rounded-4 border-0 shadow">
              <div className="modal-header">
                <div>
                  <h5 className="modal-title fw-bold mb-0">Create Restaurant Wizard</h5>
                  <div className="text-muted small">
                    Step {wizardStep + 1} of {WIZARD_STEPS.length}: {WIZARD_STEPS[wizardStep]}
                  </div>
                </div>
                <button type="button" className="btn-close" onClick={() => setShowCreateModal(false)} />
              </div>
              <form onSubmit={handleCreateSubmit}>
                <div className="modal-body">
                  <div className="d-flex flex-wrap gap-1 mb-3">
                    {WIZARD_STEPS.map((label, idx) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => setWizardStep(idx)}
                        className={`badge border-0 px-2 py-1 ${
                          idx === wizardStep
                            ? 'bg-danger text-white'
                            : idx < wizardStep
                              ? 'bg-success-subtle text-success'
                              : 'bg-light text-secondary'
                        }`}
                      >
                        {idx + 1}. {label}
                      </button>
                    ))}
                  </div>

                  {wizardStep === 0 && (
                    <div className="row g-2">
                      <div className="col-md-6">
                        <label className="form-label small fw-semibold">Restaurant Name *</label>
                        <input className="form-control form-control-sm" required value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} />
                      </div>
                      <div className="col-md-6">
                        <label className="form-label small fw-semibold">Restaurant Code *</label>
                        <input className="form-control form-control-sm" required placeholder="e.g. SPICE01" value={createForm.restaurant_code} onChange={(e) => setCreateForm({ ...createForm, restaurant_code: e.target.value.toUpperCase() })} />
                      </div>
                      <div className="col-md-6">
                        <label className="form-label small fw-semibold">Email *</label>
                        <input type="email" className="form-control form-control-sm" required value={createForm.email} onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })} />
                      </div>
                      <div className="col-md-6">
                        <label className="form-label small fw-semibold">Phone *</label>
                        <input className="form-control form-control-sm" required value={createForm.phone} onChange={(e) => setCreateForm({ ...createForm, phone: e.target.value })} />
                      </div>
                      <div className="col-md-4">
                        <label className="form-label small fw-semibold">City</label>
                        <input className="form-control form-control-sm" value={createForm.city} onChange={(e) => setCreateForm({ ...createForm, city: e.target.value })} />
                      </div>
                      <div className="col-md-4">
                        <label className="form-label small fw-semibold">GST</label>
                        <input className="form-control form-control-sm" value={createForm.gst_number} onChange={(e) => setCreateForm({ ...createForm, gst_number: e.target.value })} />
                      </div>
                      <div className="col-md-4">
                        <label className="form-label small fw-semibold">FSSAI</label>
                        <input className="form-control form-control-sm" value={createForm.fssai_number} onChange={(e) => setCreateForm({ ...createForm, fssai_number: e.target.value })} />
                      </div>
                      <div className="col-12">
                        <label className="form-label small fw-semibold">Address</label>
                        <input className="form-control form-control-sm" value={createForm.address} onChange={(e) => setCreateForm({ ...createForm, address: e.target.value })} />
                      </div>
                    </div>
                  )}

                  {wizardStep === 1 && (
                    <div className="row g-2">
                      <div className="col-md-6">
                        <label className="form-label small fw-semibold">Owner Name *</label>
                        <input className="form-control form-control-sm" required value={createForm.owner_name} onChange={(e) => setCreateForm({ ...createForm, owner_name: e.target.value })} />
                      </div>
                      <div className="col-md-6">
                        <label className="form-label small fw-semibold">Owner Username</label>
                        <input className="form-control form-control-sm" placeholder="Auto if blank (e.g. CODE_ADMIN)" value={createForm.owner_username} onChange={(e) => setCreateForm({ ...createForm, owner_username: e.target.value.toUpperCase() })} />
                      </div>
                      <div className="col-md-6">
                        <label className="form-label small fw-semibold">Owner Email</label>
                        <input type="email" className="form-control form-control-sm" placeholder="Defaults to restaurant email" value={createForm.owner_email} onChange={(e) => setCreateForm({ ...createForm, owner_email: e.target.value })} />
                      </div>
                      <div className="col-md-6">
                        <label className="form-label small fw-semibold">Owner Mobile</label>
                        <input className="form-control form-control-sm" placeholder="Defaults to restaurant phone" value={createForm.owner_mobile} onChange={(e) => setCreateForm({ ...createForm, owner_mobile: e.target.value })} />
                      </div>
                    </div>
                  )}

                  {wizardStep === 2 && (
                    <div>
                      <label className="form-label small fw-semibold">Select Restaurant Type</label>
                      <select className="form-select form-select-sm" value={createForm.restaurant_type} onChange={(e) => setCreateForm({ ...createForm, restaurant_type: e.target.value })}>
                        <option value="RESTAURANT">Restaurant</option>
                        <option value="CAFE">Cafe</option>
                        <option value="BAKERY">Bakery</option>
                        <option value="CLOUD_KITCHEN">Cloud Kitchen</option>
                        <option value="FOOD_COURT">Food Court</option>
                        <option value="BAR">Bar</option>
                      </select>
                    </div>
                  )}

                  {wizardStep === 3 && (
                    <div>
                      <label className="form-label small fw-semibold">Select Feature Template</label>
                      <select className="form-select form-select-sm" value={createForm.template_code} onChange={(e) => setCreateForm({ ...createForm, template_code: e.target.value })}>
                        <option value="STARTER">Starter</option>
                        <option value="PROFESSIONAL">Professional</option>
                        <option value="ENTERPRISE">Enterprise</option>
                        <option value="CUSTOM">Custom</option>
                      </select>
                    </div>
                  )}

                  {wizardStep === 4 && (
                    <div>
                      <label className="form-label small fw-semibold">Select Subscription Billing Cycle</label>
                      <select className="form-select form-select-sm" value={createForm.billing_cycle} onChange={(e) => setCreateForm({ ...createForm, billing_cycle: e.target.value })}>
                        <option value="TRIAL">Trial (14 Days)</option>
                        <option value="MONTHLY">Monthly</option>
                        <option value="QUARTERLY">Quarterly</option>
                        <option value="HALF_YEARLY">Half Yearly</option>
                        <option value="YEARLY">Yearly</option>
                      </select>
                    </div>
                  )}

                  {wizardStep === 5 && (
                    <div className="row g-2">
                      <div className="col-6 col-md-3">
                        <label className="form-label small fw-semibold">Allowed Branches</label>
                        <input type="number" min="1" className="form-control form-control-sm" value={createForm.allowed_branches} onChange={(e) => setCreateForm({ ...createForm, allowed_branches: e.target.value })} />
                      </div>
                      <div className="col-6 col-md-3">
                        <label className="form-label small fw-semibold">Allowed Users</label>
                        <input type="number" min="1" className="form-control form-control-sm" value={createForm.allowed_users} onChange={(e) => setCreateForm({ ...createForm, allowed_users: e.target.value })} />
                      </div>
                      <div className="col-6 col-md-3">
                        <label className="form-label small fw-semibold">POS Devices</label>
                        <input type="number" min="1" className="form-control form-control-sm" value={createForm.allowed_pos_devices} onChange={(e) => setCreateForm({ ...createForm, allowed_pos_devices: e.target.value })} />
                      </div>
                      <div className="col-6 col-md-3">
                        <label className="form-label small fw-semibold">Kitchen Devices</label>
                        <input type="number" min="1" className="form-control form-control-sm" value={createForm.allowed_kitchen_devices} onChange={(e) => setCreateForm({ ...createForm, allowed_kitchen_devices: e.target.value })} />
                      </div>
                    </div>
                  )}

                  {wizardStep === 6 && (
                    <div className="p-3 bg-light rounded-3 small">
                      <div className="fw-bold mb-2">Review Draft Configuration (No database created yet)</div>
                      <div className="row g-2">
                        <div className="col-md-6"><strong>Restaurant:</strong> {createForm.name} ({createForm.restaurant_code})</div>
                        <div className="col-md-6"><strong>Owner:</strong> {createForm.owner_name} ({createForm.owner_username || `${createForm.restaurant_code}_ADMIN`})</div>
                        <div className="col-md-6"><strong>Type / Plan:</strong> {createForm.restaurant_type} / {createForm.template_code}</div>
                        <div className="col-md-6"><strong>Subscription:</strong> {createForm.billing_cycle}</div>
                        <div className="col-12"><strong>Limits:</strong> {createForm.allowed_branches} Branches, {createForm.allowed_users} Users, {createForm.allowed_pos_devices} POS, {createForm.allowed_kitchen_devices} Kitchen</div>
                      </div>
                    </div>
                  )}
                </div>
                <div className="modal-footer justify-content-between">
                  <button type="button" className="btn btn-light btn-sm" onClick={() => setShowCreateModal(false)}>Cancel</button>
                  <div className="d-flex gap-2">
                    {wizardStep > 0 && (
                      <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setWizardStep((s) => s - 1)}>
                        Back
                      </button>
                    )}
                    {wizardStep < WIZARD_STEPS.length - 1 ? (
                      <button key="wizard-next-btn" type="button" className="btn btn-primary btn-sm" onClick={() => setWizardStep((s) => s + 1)}>
                        Next
                      </button>
                    ) : (
                      <button key="wizard-submit-btn" type="submit" disabled={creating} className="btn btn-danger btn-sm">
                        {creating ? 'Saving Draft...' : 'Save As Draft'}
                      </button>
                    )}
                  </div>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DevControlCenter;
