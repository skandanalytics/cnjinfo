import React, { useState, useEffect } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import AdminLayout from '../../components/layout/AdminLayout';
import PageHeader from '../../components/layout/PageHeader';
import Button from '../../components/common/Button';
import Input from '../../components/common/Input';
import Modal from '../../components/common/Modal';
import Loader from '../../components/common/Loader';
import EmptyState from '../../components/common/EmptyState';
import SearchBar from '../../components/common/SearchBar';
import {
  FiPlus,
  FiEdit2,
  FiTrash2,
  FiMapPin,
  FiPhone,
  FiMail,
  FiUser,
  FiClock,
  FiLayers,
  FiAlertCircle,
  FiCheckCircle,
  FiCheck,
  FiStar,
  FiHome
} from 'react-icons/fi';
import { branchService } from '../../services/branchService';
import { useAuth } from '../../hooks/useAuth';
import { useBranch } from '../../context/BranchContext';

// Helper: Generate 15-minute interval options in 12-hour format (e.g. "10:00 AM")
const TIME_OPTIONS = (() => {
  const times = [];
  for (let h = 0; h < 24; h++) {
    for (let m = 0; m < 60; m += 15) {
      const period = h < 12 ? 'AM' : 'PM';
      const displayH = h % 12 === 0 ? 12 : h % 12;
      const displayM = m < 10 ? '0' + m : m;
      times.push(`${displayH < 10 ? '0' + displayH : displayH}:${displayM} ${period}`);
    }
  }
  return times;
})();

export const Branches = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [searchParams, setSearchParams] = useSearchParams();

  const {
    branches,
    branchesLoading: loading,
    selectedBranch: selectedBranchId,
    setSelectedBranch,
    refreshBranches,
  } = useBranch();

  const [search, setSearch] = useState('');
  const [showLocationDropdown, setShowLocationDropdown] = useState(false);

  const navigate = useNavigate();
  const isSuperAdmin = Boolean(
    user?.backendRole === 'SUPER_ADMIN' ||
    user?.role === 'SUPER_ADMIN' ||
    user?.is_superuser === true ||
    (user?.employeeCode?.toUpperCase() === 'ADMIN' && (!user?.branchId || user?.branchId === 'null' || user?.branchId === 'undefined'))
  );

  const handleSelectBranch = (branch) => {
    if (!isSuperAdmin) return;
    const isCurrentSelected = String(selectedBranchId) === String(branch.id);
    if (isCurrentSelected) {
      setSelectedBranch('ALL');
    } else {
      setSelectedBranch(String(branch.id));
      navigate('/admin/dashboard');
    }
  };

  // Modal states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingBranch, setEditingBranch] = useState(null);
  const [createdSuccessBranch, setCreatedSuccessBranch] = useState(null);
  const [deletingBranch, setDeletingBranch] = useState(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [saveLoading, setSaveLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  // Form State
  const [formData, setFormData] = useState({
    name: '',
    restaurantName: '',
    code: '',
    city: '',
    address: '',
    phone: '',
    email: '',
    managerName: '',
    openingHours: '',
    openTime: '10:00 AM',
    closeTime: '11:00 PM',
    tablesCount: 0,
    status: 'Active',
    isMainBranch: false,
    image: ''
  });

  const handleOpenAdd = () => {
    setEditingBranch(null);
    setFormData({
      name: '',
      restaurantName: '',
      code: '',
      city: '',
      address: '',
      phone: '',
      email: '',
      managerName: '',
      openingHours: '',
      openTime: '10:00 AM',
      closeTime: '11:00 PM',
      tablesCount: 0,
      status: 'Active',
      isMainBranch: branches.length === 0,
      image: ''
    });
    setErrorMessage('');
    setIsModalOpen(true);
  };

  useEffect(() => {
    if (searchParams.get('add') === '1' && isAdmin && !loading) {
      handleOpenAdd();
      const next = new URLSearchParams(searchParams);
      next.delete('add');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, isAdmin, loading]);

  const handleOpenEdit = (branch) => {
    setEditingBranch(branch);
    setFormData({
      name: branch.name || '',
      restaurantName: branch.restaurantName || branch.restaurant_name || 'Foodie Restaurant',
      code: branch.code || '',
      city: branch.city || '',
      address: branch.address || '',
      phone: branch.phone || '',
      email: branch.email || '',
      managerName: branch.managerName || '',
      openingHours: branch.openingHours || '',
      openTime: (() => {
        const parts = (branch.openingHours || '').split(' - ');
        return parts[0]?.trim() || '10:00 AM';
      })(),
      closeTime: (() => {
        const parts = (branch.openingHours || '').split(' - ');
        return parts[1]?.trim() || '11:00 PM';
      })(),
      tablesCount: (branch.tablesCount > 0 ? branch.tablesCount : (branch.liveTables ?? 0)),
      status: branch.status || 'Active',
      isMainBranch: Boolean(branch.isMainBranch),
      image: branch.image || ''
    });
    setErrorMessage('');
    setIsModalOpen(true);
  };

  const handleFormChange = (e) => {
    const { name, value, type, checked } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value
    }));
  };

  const handleSubmit = async (e) => {
    if (e) e.preventDefault();
    if (!editingBranch && !formData.restaurantName?.trim()) {
      setErrorMessage('Restaurant is required.');
      return;
    }
    if (!formData.name?.trim()) {
      setErrorMessage('Branch name is required.');
      return;
    }
    if (formData.name.trim().length > 30) {
      setErrorMessage('Branch name cannot exceed 30 characters.');
      return;
    }
    if (!/^[A-Za-z0-9 ]+$/.test(formData.name.trim())) {
      setErrorMessage('Branch name can only contain letters, numbers, and spaces.');
      return;
    }
    if (!formData.city?.trim()) {
      setErrorMessage('Location is required.');
      return;
    }
    if (!formData.address?.trim()) {
      setErrorMessage('Branch address is required.');
      return;
    }
    const normalizedAddr = formData.address.trim().toLowerCase();
    const duplicateAddr = (branches || []).some(
      (b) => (!editingBranch || String(b.id) !== String(editingBranch.id)) &&
        String(b.address || '').trim().toLowerCase() === normalizedAddr
    );
    if (duplicateAddr) {
      setErrorMessage('Address already exists.');
      return;
    }
    if (!formData.phone?.trim()) {
      setErrorMessage('Contact phone number is required.');
      return;
    }
    const normalizedPhone = String(formData.phone || '').replace(/\D/g, '').slice(-10);
    const duplicatePhone = normalizedPhone && (branches || []).some(
      (b) => (!editingBranch || String(b.id) !== String(editingBranch.id)) &&
        String(b.phone || b.contact_number || '').replace(/\D/g, '').slice(-10) === normalizedPhone
    );
    if (duplicatePhone) {
      setErrorMessage('Phone number already exists.');
      return;
    }
    if (formData.email?.trim()) {
      const normalizedEmail = formData.email.trim().toLowerCase();
      const duplicateEmail = (branches || []).some(
        (b) => (!editingBranch || String(b.id) !== String(editingBranch.id)) &&
          String(b.email || '').trim().toLowerCase() === normalizedEmail
      );
      if (duplicateEmail) {
        setErrorMessage('Email already exists.');
        return;
      }
    }
    if (!formData.managerName?.trim()) {
      setErrorMessage('Branch manager name is required.');
      return;
    }
    if (formData.managerName && /\d/.test(formData.managerName)) {
      setErrorMessage('Branch manager name cannot contain numbers.');
      return;
    }
    const computedHours = (formData.openTime && formData.closeTime)
      ? `${formData.openTime} - ${formData.closeTime}`
      : (formData.openingHours || '').trim();
    if (!computedHours) {
      setErrorMessage('Opening and closing times are mandatory.');
      return;
    }
    if (formData.openTime && formData.closeTime && formData.openTime === formData.closeTime) {
      setErrorMessage('Opening time and closing time cannot be identical.');
      return;
    }
    if (!formData.image?.trim()) {
      setErrorMessage('Branch image is mandatory. Please provide a valid image URL.');
      return;
    }

    setSaveLoading(true);
    setErrorMessage('');

    try {
      const payload = {
        ...formData,
        openingHours: computedHours
      };
      if (editingBranch) {
        await branchService.updateBranch(editingBranch.id, payload);
      } else {
        const created = await branchService.createBranch(payload);
        if (created) {
          setCreatedSuccessBranch(created);
        }
      }
      setIsModalOpen(false);
      setEditingBranch(null);
      await refreshBranches();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('foodie_branches_updated'));
      }
    } catch (err) {
      setErrorMessage(err.message || 'Failed to save branch.');
    } finally {
      setSaveLoading(false);
    }
  };

  const openDelete = (branch) => {
    setDeletingBranch(branch);
    setDeleteError('');
  };

  const closeDelete = () => {
    if (deleteLoading) return;
    setDeletingBranch(null);
    setDeleteError('');
  };

  const handleDeleteConfirm = async () => {
    if (!deletingBranch || deleteLoading) return;
    setDeleteLoading(true);
    setDeleteError('');
    try {
      await branchService.deleteBranch(deletingBranch.id);
      setDeletingBranch(null);
      await refreshBranches();
    } catch (err) {
      setDeleteError(err.message || 'The branch could not be deleted.');
    } finally {
      setDeleteLoading(false);
    }
  };

  // Filtered branches
  const filteredBranches = branches.filter(branch => {
    // When a specific branch is selected in global branch selector, only show that branch
    if (selectedBranchId && selectedBranchId !== 'ALL') {
      if (String(branch.id) !== String(selectedBranchId)) {
        return false;
      }
    }

    const term = search.trim().toLowerCase();
    const matchesSearch = !term ||
      branch.name.toLowerCase().includes(term) ||
      branch.code.toLowerCase().includes(term) ||
      branch.city.toLowerCase().includes(term) ||
      (branch.managerName && branch.managerName.toLowerCase().includes(term)) ||
      (branch.email && branch.email.toLowerCase().includes(term)) ||
      (branch.phone && branch.phone.toLowerCase().includes(term)) ||
      (branch.address && branch.address.toLowerCase().includes(term));

    return matchesSearch;
  });

  const getStatusBadge = (status) => {
    if (status === 'Under Renovation') {
      return (
        <span className="px-2 py-0.5 rounded-2 fw-semibold d-inline-flex align-items-center" style={{ fontSize: '11px', gap: '6px', backgroundColor: 'rgba(255, 255, 255, 0.92)', color: '#B45309', cursor: 'default' }}>
          <span className="rounded-circle d-inline-block flex-shrink-0" style={{ width: '6px', height: '6px', backgroundColor: '#D97706' }}></span> Under Renovation
        </span>
      );
    }
    const isAct = status === 'Active';
    if (isAct) {
      return (
        <span className="px-2 py-0.5 rounded-2 fw-semibold d-inline-flex align-items-center bg-success-subtle text-success border border-success-subtle" style={{ fontSize: '11px', gap: '6px', cursor: 'default', userSelect: 'none' }}>
          <span className="rounded-circle d-inline-block flex-shrink-0" style={{ width: '6px', height: '6px', backgroundColor: '#16A34A' }}></span> Active
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded-2 fw-semibold d-inline-flex align-items-center" style={{ fontSize: '11px', gap: '6px', backgroundColor: 'rgba(255, 255, 255, 0.92)', color: '#B91C1C', cursor: 'default' }}>
        <span className="rounded-circle d-inline-block flex-shrink-0" style={{ width: '6px', height: '6px', backgroundColor: '#DC2626' }}></span> Inactive
      </span>
    );
  };

  const modalFooter = (
    <div className="d-flex align-items-center gap-3 w-100 pt-2">
      <button
        type="button"
        onClick={() => setIsModalOpen(false)}
        disabled={saveLoading}
        className="btn rounded-pill fw-bold flex-grow-1"
        style={{
          height: '44px',
          backgroundColor: '#FFFFFF',
          color: 'var(--primary-color, #F20D2D)',
          border: '1.5px solid var(--primary-color, #F20D2D)',
          fontSize: '14px'
        }}
      >
        Cancel
      </button>
      <button
        type="button"
        onClick={handleSubmit}
        disabled={saveLoading}
        className="btn btn-danger rounded-pill fw-bold flex-grow-1 shadow-sm border-0"
        style={{
          height: '44px',
          backgroundColor: 'var(--primary-color, #F20D2D)',
          fontSize: '14px'
        }}
      >
        {saveLoading ? 'Saving...' : editingBranch ? 'Update Branch' : 'Add Branch'}
      </button>
    </div>
  );

  const renderBranchModal = () => (
    isModalOpen && (
      <Modal
        isOpen={isModalOpen}
        title={editingBranch ? `Edit Branch: ${editingBranch.name}` : "Add New Branch"}
        onClose={() => setIsModalOpen(false)}
        footerActions={modalFooter}
        size="lg"
      >
        <form onSubmit={handleSubmit}>
          {errorMessage && (
            <div className="alert alert-danger py-2 small mb-3 d-flex align-items-center gap-2">
              <FiAlertCircle /> {errorMessage}
            </div>
          )}

          <div className="row g-3">
            {/* Row 1: Restaurant * (LEFT) | Branch Name * (RIGHT) when creating */}
            {!editingBranch ? (
              <>
                <div className="col-12 col-md-6">
                  <label className="form-label text-dark fw-normal small mb-1" style={{ fontSize: '13px' }}>
                    Restaurant <span className="text-danger">*</span>
                  </label>
                  <input
                    type="text"
                    name="restaurantName"
                    list="restaurant-name-options"
                    className="form-control rounded-3 text-dark fw-medium"
                    style={{ height: '42px', border: '1.5px solid #CBD5E1', fontSize: '14px' }}
                    placeholder="Select or enter restaurant"
                    value={formData.restaurantName}
                    onChange={handleFormChange}
                    required
                  />
                  <datalist id="restaurant-name-options">
                    {Array.from(
                      new Set(
                        (branches || [])
                          .map((b) => String(b.restaurantName || b.restaurant_name || '').trim())
                          .filter(Boolean)
                      )
                    ).map((rName) => (
                      <option key={rName} value={rName} />
                    ))}
                  </datalist>
                </div>

                <div className="col-12 col-md-6">
                  <label className="form-label text-dark fw-normal small mb-1" style={{ fontSize: '13px' }}>
                    Branch Name <span className="text-danger">*</span>
                  </label>
                  <input
                    type="text"
                    name="name"
                    maxLength={30}
                    className="form-control rounded-3"
                    style={{ height: '42px', border: '1.5px solid #CBD5E1', fontSize: '14px' }}
                    placeholder="Branch Name"
                    value={formData.name}
                    onChange={handleFormChange}
                    required
                  />
                  <span className="text-muted" style={{ fontSize: '11px' }}>Maximum 30 characters</span>
                </div>
              </>
            ) : (
              <>
                <div className="col-12 col-md-6">
                  <label className="form-label text-dark fw-normal small mb-1" style={{ fontSize: '13px' }}>
                    Branch Name <span className="text-danger">*</span>
                  </label>
                  <input
                    type="text"
                    name="name"
                    maxLength={30}
                    className="form-control rounded-3"
                    style={{ height: '42px', border: '1.5px solid #CBD5E1', fontSize: '14px' }}
                    placeholder="Branch Name"
                    value={formData.name}
                    onChange={handleFormChange}
                    required
                  />
                  <span className="text-muted" style={{ fontSize: '11px' }}>Maximum 30 characters</span>
                </div>

                <div className="col-12 col-md-6">
                  <label className="form-label text-dark fw-normal small mb-1" style={{ fontSize: '13px' }}>
                    Branch Code (System Generated)
                  </label>
                  <input
                    type="text"
                    className="form-control bg-light rounded-3"
                    value={formData.code}
                    disabled
                    readOnly
                    style={{ height: '42px', border: '1.5px solid #CBD5E1', fontSize: '14px' }}
                  />
                </div>
              </>
            )}

            {/* Row 2: Location * | Status * */}
            <div className="col-12 col-md-6 position-relative">
              <label className="form-label text-dark fw-normal small mb-1" style={{ fontSize: '13px' }}>
                Location <span className="text-danger">*</span>
              </label>
              <input
                type="text"
                name="city"
                autoComplete="off"
                className="form-control rounded-3"
                style={{ minHeight: '42px', border: '1.5px solid #CBD5E1', fontSize: '14px' }}
                placeholder="Enter city name"
                value={formData.city}
                onFocus={() => setShowLocationDropdown(true)}
                onBlur={() => setTimeout(() => setShowLocationDropdown(false), 150)}
                onChange={(e) => {
                  handleFormChange(e);
                  setShowLocationDropdown(true);
                }}
                required
              />
              {showLocationDropdown && (() => {
                const CITY_SUGGESTIONS = [
                  'Bengaluru', 'Tumakuru', 'Mysuru', 'Mangalore', 'Hyderabad',
                  'Chennai', 'Mumbai', 'Delhi', 'Pune', 'Kolkata',
                  'Ahmedabad', 'Jaipur', 'Kochi', 'Madurai', 'Coimbatore',
                ];
                const q = String(formData.city || '').trim().toLowerCase();
                const startsWith = [];
                const contains = [];
                for (const city of CITY_SUGGESTIONS) {
                  const lc = city.toLowerCase();
                  if (!q || lc.startsWith(q)) {
                    startsWith.push(city);
                  } else if (lc.includes(q)) {
                    contains.push(city);
                  }
                }
                const ranked = [...startsWith, ...contains];
                if (ranked.length === 0) return null;
                return (
                  <div
                    className="position-absolute start-0 end-0 bg-white border rounded-3 shadow-sm mt-1 overflow-auto"
                    style={{ zIndex: 1060, maxHeight: '180px' }}
                    data-testid="location-suggestions-dropdown"
                  >
                    {ranked.map((city) => (
                      <button
                        key={city}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setFormData((prev) => ({ ...prev, city }));
                          setShowLocationDropdown(false);
                        }}
                        className="w-100 text-start btn btn-sm btn-link text-decoration-none text-dark px-3 py-2 border-bottom border-light-subtle rounded-0"
                        style={{ fontSize: '13.5px' }}
                      >
                        {city}
                      </button>
                    ))}
                  </div>
                );
              })()}
            </div>

            <div className="col-12 col-md-6">
              <label className="form-label text-dark fw-normal small mb-1" style={{ fontSize: '13px' }}>
                Status <span className="text-danger">*</span>
              </label>
              <select
                className="form-select rounded-3"
                style={{ minHeight: '42px', border: '1.5px solid #CBD5E1', fontSize: '14px' }}
                name="status"
                value={formData.status}
                onChange={handleFormChange}
                required
              >
                <option value="Active">Open (Active)</option>
                <option value="Inactive">Closed (Inactive)</option>
                {editingBranch && (
                  <option value="Under Renovation">Under Renovation</option>
                )}
              </select>
            </div>



            <div className="col-12">
              <label className="form-label text-secondary fw-semibold small">
                Full Address / Landmark <span className="text-danger">*</span>
              </label>
              <textarea
                className="form-control rounded-3"
                rows={3}
                name="address"
                style={{ resize: 'none' }}
                placeholder="e.g. Ground Floor, Cyber Towers, Hitech City, Hyderabad - 500081"
                value={formData.address}
                onChange={handleFormChange}
                required
              />
            </div>

            <div className="col-12 col-md-6">
              <Input
                label="Contact Phone Number"
                name="phone"
                type="tel"
                inputMode="numeric"
                maxLength={10}
                placeholder="e.g. 9876543210"
                value={formData.phone}
                onKeyDown={(e) => {
                  if (['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab', 'Enter'].includes(e.key) || e.ctrlKey || e.metaKey) {
                    return;
                  }
                  if (!/^[0-9]$/.test(e.key)) {
                    e.preventDefault();
                    return;
                  }
                  const start = e.target.selectionStart ?? 0;
                  const end = e.target.selectionEnd ?? 0;
                  if (start === end && String(formData.phone || '').length >= 10) {
                    e.preventDefault();
                  }
                }}
                onChange={(e) => {
                  const val = e.target.value.replace(/\D/g, '').slice(0, 10);
                  setFormData(prev => ({ ...prev, phone: val }));
                }}
                required
              />
            </div>

            <div className="col-12 col-md-6">
              <Input
                label="Branch Email"
                name="email"
                type="email"
                placeholder="e.g. branch@foodierestaurant.com"
                value={formData.email}
                onChange={handleFormChange}
              />
            </div>

            <div className="col-12 col-md-6">
              <Input
                label="Branch Manager Name"
                name="managerName"
                placeholder="e.g. Rajesh Sharma"
                value={formData.managerName}
                onKeyDown={(e) => {
                  if (['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab', 'Enter', 'Home', 'End'].includes(e.key) || e.ctrlKey || e.metaKey) {
                    return;
                  }
                  if (!/^[a-zA-Z\s]$/.test(e.key)) {
                    e.preventDefault();
                  }
                }}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/[^a-zA-Z\s]/g, '');
                  setFormData(prev => ({ ...prev, managerName: cleaned }));
                }}
                required
              />
            </div>

            <div className="col-12 col-md-3">
              <div className="mb-3 w-100">
                <label className="form-label small fw-normal text-dark mb-1 text-nowrap">
                  Opening Time&nbsp;<span className="text-danger">*</span>
                </label>
                <select
                  name="openTime"
                  value={formData.openTime}
                  onChange={handleFormChange}
                  className="form-select rounded-3 border bg-light text-dark shadow-2xs w-100 px-3 py-2"
                  style={{ height: '42px', padding: '10px 16px', fontSize: '13.5px', borderColor: '#CBD5E1', cursor: 'pointer' }}
                  required
                >
                  {TIME_OPTIONS.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="col-12 col-md-3">
              <div className="mb-3 w-100">
                <label className="form-label small fw-normal text-dark mb-1 text-nowrap">
                  Closing Time&nbsp;<span className="text-danger">*</span>
                </label>
                <select
                  name="closeTime"
                  value={formData.closeTime}
                  onChange={handleFormChange}
                  className="form-select rounded-3 border bg-light text-dark shadow-2xs w-100 px-3 py-2"
                  style={{ height: '42px', padding: '10px 16px', fontSize: '13.5px', borderColor: '#CBD5E1', cursor: 'pointer' }}
                  required
                >
                  {TIME_OPTIONS.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="col-12">
              <Input
                label="Cover Image URL"
                name="image"
                placeholder="https://images.unsplash.com/photo-..."
                value={formData.image}
                onChange={handleFormChange}
                required
              />
              {!formData.image && (
                <div className="form-text text-danger small">Branch image upload or URL is mandatory.</div>
              )}
            </div>

            <div className="col-12">
              <div className="form-check form-switch mt-1">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="isMainBranchCheck"
                  name="isMainBranch"
                  checked={formData.isMainBranch}
                  onChange={handleFormChange}
                  disabled={Boolean(editingBranch?.isMainBranch)}
                />
                <label className="form-check-label small fw-semibold text-dark" htmlFor="isMainBranchCheck">
                  Set as Primary / Main Headquarters Branch
                </label>
              </div>
              {editingBranch?.isMainBranch && (
                <div className="form-text small">
                  This is the primary branch. To change it, mark another branch as primary.
                </div>
              )}
            </div>
          </div>
        </form>
      </Modal>
    )
  );

  if (loading && branches.length === 0) {
    return (
      <AdminLayout>
        <div className="py-5 text-center">
          <Loader />
        </div>
      </AdminLayout>
    );
  }

  if (!loading && branches.length === 0) {
    return (
      <AdminLayout>
        <PageHeader
          title="Manage Branches"
          showBackButton
          backUrl="/admin/dashboard"
          actions={
            isSuperAdmin && (
              <Button onClick={handleOpenAdd} variant="primary" className="d-flex align-items-center gap-2">
                <FiPlus /> Add Branch
              </Button>
            )
          }
        />
        <EmptyState
          icon={<FiHome size={48} className="text-secondary" />}
          title="No Branches Available"
          description="Create your first restaurant branch to get started."
          actionText="Add Branch"
          onAction={handleOpenAdd}
        />
        {renderBranchModal()}
      </AdminLayout>
    );
  }

  return (
    <AdminLayout>
      <PageHeader
        title="Manage Branches"
        showBackButton
        backUrl="/admin/dashboard"
        actions={
          <div className="directory-toolbar">
            {branches.length > 1 && (
              <>
                <SearchBar
                  placeholder="Search branch name, code, city..."
                  value={search}
                  onChange={setSearch}
                  onSelectSuggestion={(item) => {
                    const target = branches.find((b) => String(b.id) === String(item?.id));
                    if (target) {
                      setSelectedBranch(String(target.id));
                      navigate('/admin/dashboard');
                    }
                  }}
                  records={branches.map((branch) => ({
                    id: branch.id,
                    label: branch.name,
                    title: branch.name,
                    subtitle: [branch.code, branch.city || branch.status].filter(Boolean).join(' · '),
                    searchText: [branch.name, branch.code, branch.city, branch.status, branch.address].filter(Boolean).join(' '),
                  }))}
                  className="directory-search"
                />
              </>
            )}

            {isSuperAdmin && (
              <Button
                onClick={handleOpenAdd}
                variant="primary"
                className="d-flex align-items-center justify-content-center gap-2 px-3.5 shadow-sm rounded-pill fw-bold text-nowrap"
                style={{ height: "38px", fontSize: "13px" }}
              >
                <FiPlus /> Add Branch
              </Button>
            )}
          </div>
        }
      />

      {loading ? (
        <div className="py-5 text-center">
          <Loader />
        </div>
      ) : filteredBranches.length === 0 ? (
        <EmptyState
          icon={<FiHome size={48} className="text-secondary" />}
          title="No Branches Found"
          description="No restaurant branches match your search criteria."
        />
      ) : (
        <div className="row g-4">
          {filteredBranches.map((branch) => {
            const isInactive = branch.status !== 'Active';
            const isCurrentSelected = String(selectedBranchId) === String(branch.id);
            return (
              <div key={branch.id} className="col-12 col-md-6 col-xl-4">
                <div
                  className={`card h-100 shadow-sm rounded-4 overflow-hidden foodie-card transition-all position-relative ${isInactive ? 'bg-light-subtle opacity-75' : 'bg-white'}`}
                  onClick={() => isSuperAdmin && handleSelectBranch(branch)}
                  role={isSuperAdmin ? 'button' : undefined}
                  tabIndex={isSuperAdmin ? 0 : undefined}
                  onKeyDown={(e) => {
                    if (isSuperAdmin && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      handleSelectBranch(branch);
                    }
                  }}
                  style={{
                    border: isCurrentSelected ? '2px solid var(--primary-color, #F20D2D)' : '1px solid #E2E8F0',
                    boxShadow: isCurrentSelected ? '0 4px 14px rgba(242, 13, 45, 0.15)' : undefined,
                    cursor: isSuperAdmin ? 'pointer' : 'default',
                    userSelect: 'none'
                  }}
                >
                  {/* Branch Image Cover */}
                  <div className="position-relative" style={{ height: '160px' }}>
                    {branch.image ? (
                      <img
                        src={branch.image}
                        alt={branch.name}
                        className="w-100 h-100"
                        style={{ objectFit: 'cover', filter: isInactive ? 'grayscale(40%)' : 'none' }}
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    ) : (
                      <div className="w-100 h-100 bg-secondary d-flex align-items-center justify-content-center text-white-50">
                        <FiHome size={40} />
                      </div>
                    )}
                    <div
                      className="position-absolute top-0 start-0 w-100 h-100"
                      style={{ background: 'linear-gradient(180deg, rgba(0,0,0,0.3) 0%, rgba(0,0,0,0.7) 100%)' }}
                    />

                    {/* Main Branch & Selected Pills */}
                    <div className="position-absolute top-0 start-0 m-3 d-flex flex-column align-items-start" style={{ gap: '8px' }}>
                      {isCurrentSelected && (
                        <span className="badge bg-light text-danger border border-danger-subtle fw-semibold rounded-2 px-2 py-0.5 d-inline-flex align-items-center gap-1" style={{ fontSize: '11px', cursor: 'default', userSelect: 'none' }}>
                          <FiCheck size={12} /> Active Branch
                        </span>
                      )}
                      {branch.isMainBranch && (
                        <span className="badge bg-warning text-dark fw-bold rounded-pill px-2.5 py-1 shadow-sm d-flex align-items-center gap-1" style={{ fontSize: '11px' }}>
                          <FiStar className="fill-current" /> Main HQ Branch
                        </span>
                      )}
                    </div>

                    {/* Status Badge */}
                    <div className="position-absolute top-0 end-0 m-3">
                      {getStatusBadge(branch.status)}
                    </div>

                    {/* Branch Name & Code Overlay */}
                    <div className="position-absolute bottom-0 start-0 p-3 text-white w-100">
                      <span className="badge bg-danger bg-opacity-75 rounded-pill px-2 py-0.5 mb-1" style={{ fontSize: '10px' }}>
                        {branch.code}
                      </span>
                      <h5 className="fw-bold text-white mb-0" style={{ wordBreak: 'break-word', fontSize: '1.05rem', lineHeight: '1.3' }} title={branch.name}>
                        {branch.name}
                      </h5>
                    </div>
                  </div>

                  {/* Branch Details Body */}
                  <div className="card-body p-3.5 d-flex flex-column gap-2">
                    <div className="d-flex align-items-start text-secondary small">
                      <FiMapPin className="text-danger mt-1 flex-shrink-0 me-2" size={15} />
                      <span className="text-dark fw-medium text-truncate d-inline-block w-100" style={{ fontSize: '12.5px' }} title={branch.address}>
                        {branch.address}
                      </span>
                    </div>

                    <div className="row g-2 pt-2 border-top border-light mt-1">
                      <div className="col-6">
                        <div className="d-flex align-items-center text-secondary small">
                          <FiUser className="text-primary flex-shrink-0 me-2" size={14} />
                          <span className="text-truncate fw-semibold" title={branch.managerName} style={{ fontSize: '12px' }}>
                            {branch.managerName || 'Manager: N/A'}
                          </span>
                        </div>
                      </div>
                      <div className="col-6">
                        <div className="d-flex align-items-center text-secondary small">
                          <FiLayers className="text-info flex-shrink-0 me-2" size={14} />
                          <span className="fw-semibold text-dark" style={{ fontSize: '12px' }}>
                            {(branch.tablesCount > 0 ? branch.tablesCount : (branch.liveTables ?? 0))} Tables
                          </span>
                        </div>
                      </div>
                      <div className="col-6">
                        <div className="d-flex align-items-center text-secondary small">
                          <FiClock className="text-warning flex-shrink-0 me-2" size={14} />
                          <span className="text-truncate" title={branch.openingHours} style={{ fontSize: '11.5px' }}>
                            {branch.openingHours || 'N/A'}
                          </span>
                        </div>
                      </div>
                      <div className="col-6">
                        <div className="d-flex align-items-center text-secondary small">
                          <FiPhone className="text-success flex-shrink-0 me-2" size={14} />
                          <span className="text-truncate" title={branch.phone} style={{ fontSize: '11.5px' }}>
                            {branch.phone || 'N/A'}
                          </span>
                        </div>
                      </div>
                      <div className="col-12">
                        <div className="d-flex align-items-center text-secondary small">
                          <FiMail className="text-primary flex-shrink-0 me-2" size={14} />
                          <a
                            href={branch.email ? `mailto:${branch.email}` : undefined}
                            onClick={(e) => e.stopPropagation()}
                            className="text-secondary text-decoration-none fw-medium"
                            title={branch.email}
                            style={{ fontSize: '11.5px', wordBreak: 'break-all' }}
                          >
                            {branch.email || 'Email: N/A'}
                          </a>
                        </div>
                      </div>
                    </div>

                    {/* Actions Footer */}
                    {isAdmin && (
                      <div className="d-flex align-items-center justify-content-between pt-3 border-top border-light mt-auto gap-2">
                        {isSuperAdmin ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSelectBranch(branch);
                            }}
                            className={`btn btn-sm rounded-pill px-3 py-1 fw-bold d-flex align-items-center gap-1.5 shadow-2xs transition-all ${isCurrentSelected
                              ? 'btn-danger text-white'
                              : 'btn-outline-danger'
                              }`}
                            style={{ fontSize: '12px' }}
                            title={isCurrentSelected ? 'Click to Deselect (Reset to All Branches)' : `Select ${branch.name} and open Dashboard`}
                          >
                            {isCurrentSelected ? (
                              <>
                                <FiCheck size={13} /> Selected
                              </>
                            ) : (
                              'Select Branch'
                            )}
                          </button>
                        ) : (
                          <div />
                        )}

                        <div className="d-flex align-items-center gap-2">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenEdit(branch);
                            }}
                            className="btn btn-sm btn-outline-secondary rounded-circle p-0 d-inline-flex align-items-center justify-content-center shadow-xs transition-all"
                            style={{ width: '32px', height: '32px' }}
                            title={`Edit ${branch.name}`}
                            aria-label={`Edit ${branch.name}`}
                          >
                            <FiEdit2 size={14} />
                          </button>

                          {/* Bug 9: Delete button removed from Branch Card */}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {renderBranchModal()}

      {/* Success Modal Showing Generated Branch Code */}
      {createdSuccessBranch && (
        <Modal
          isOpen={!!createdSuccessBranch}
          title=""
          onClose={() => setCreatedSuccessBranch(null)}
          size="lg"
          footerActions={
            <Button variant="primary" onClick={() => setCreatedSuccessBranch(null)} className="rounded-pill px-4 fw-bold">
              Done
            </Button>
          }
        >
          <div className="p-2">
            {/* Top Green Banner */}
            <div
              className="d-flex align-items-center gap-3 p-3 rounded-4 mb-4"
              style={{ backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0' }}
            >
              <div
                className="rounded-circle d-flex align-items-center justify-content-center text-white flex-shrink-0 shadow-xs"
                style={{ width: '44px', height: '44px', backgroundColor: '#10B981' }}
              >
                <FiCheckCircle size={26} />
              </div>
              <div>
                <h6 className="fw-bold mb-0" style={{ color: '#065F46', fontSize: '16px' }}>
                  Branch Created Successfully!
                </h6>
                <p className="mb-0 small" style={{ color: '#047857', fontSize: '13px' }}>
                  The new branch has been added to your system.
                </p>
              </div>
            </div>

            {/* 2-Column Metrics Grid */}
            <div className="row g-3 px-2 py-2">
              <div className="col-6">
                <span className="text-secondary small d-block mb-1" style={{ fontSize: '13px', color: '#64748B' }}>
                  Branch Code
                </span>
                <span className="fw-bold text-dark d-block" style={{ fontSize: '24px', letterSpacing: '-0.5px' }}>
                  {createdSuccessBranch.code || 'BR-003'}
                </span>
              </div>
              <div className="col-6">
                <span className="text-secondary small d-block mb-1" style={{ fontSize: '13px', color: '#64748B' }}>
                  Branch Name
                </span>
                <span className="fw-bold text-dark d-block" style={{ fontSize: '18px' }}>
                  {createdSuccessBranch.name || 'Tumakuru Main'}
                </span>
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* Delete Confirmation Modal */}
      {deletingBranch && (
        <Modal
          isOpen={Boolean(deletingBranch)}
          title={`Delete Branch: ${deletingBranch.name}`}
          onClose={closeDelete}
          size="lg"
          footerActions={
            <div className="d-flex justify-content-end gap-2">
              <Button variant="light" onClick={closeDelete} disabled={deleteLoading}>
                Cancel
              </Button>
              <Button variant="danger" onClick={handleDeleteConfirm} loading={deleteLoading}>
                Delete Branch
              </Button>
            </div>
          }
        >
          {deleteError && (
            <div className="alert alert-danger py-2 small mb-3 d-flex align-items-center gap-2">
              <FiAlertCircle /> {deleteError}
            </div>
          )}

          <p className="text-secondary small mb-3">
            Are you sure you want to delete <strong>{deletingBranch.name}</strong> ({deletingBranch.code})?
          </p>

          {deletingBranch.isMainBranch && (
            <div className="alert alert-warning py-2 small mb-3">
              <strong>Notice:</strong> This is currently marked as the Main HQ branch. Deleting it will permanently remove it. Another branch will not be automatically promoted as the main branch.
            </div>
          )}

          <div className="alert alert-danger bg-danger-subtle border-0 text-danger py-2 small mb-0">
            <strong>Warning:</strong> All tables, meal associations, and branch configuration tied to this branch will be permanently removed.
          </div>
        </Modal>
      )}
    </AdminLayout>
  );
};

export default Branches;
