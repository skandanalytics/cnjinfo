import React, { useEffect, useState, useMemo } from 'react';
import AdminLayout from '../../components/layout/AdminLayout';
import PageHeader from '../../components/layout/PageHeader';
import Loader from '../../components/common/Loader';
import EmptyState from '../../components/common/EmptyState';
import BranchRequiredState from '../../components/common/BranchRequiredState';
import SearchBar from '../../components/common/SearchBar';
import Modal from '../../components/common/Modal';
import Toggle from '../../components/common/Toggle';
import Button from '../../components/common/Button';
import { useBranch } from '../../context/BranchContext';
import { useAuth } from '../../hooks/useAuth';
import { menuService } from '../../services/menuService';
import { productService, clearStaticProductCache } from '../../services/productService';
import { FiClock, FiEdit2, FiLayers, FiCheckCircle, FiAlertCircle } from 'react-icons/fi';

export const Inventory = () => {
  const { user } = useAuth();
  const { hasBranches, branchesLoading, selectedBranch, workingBranchId } = useBranch();
  const isAdmin = user?.role === 'admin';

  const [categories, setCategories] = useState([]);
  const [dishes, setDishes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // Timing edit modal state (Category-level control only)
  const [editingCategory, setEditingCategory] = useState(null);
  const [timingEnabled, setTimingEnabled] = useState(false);
  const [availableFrom, setAvailableFrom] = useState('06:00');
  const [availableTo, setAvailableTo] = useState('11:00');
  const [savingTiming, setSavingTiming] = useState(false);
  const [timingError, setTimingError] = useState('');

  const targetBranch = useMemo(() => {
    if (selectedBranch === 'ALL') return 'ALL';
    return workingBranchId || selectedBranch || 'ALL';
  }, [selectedBranch, workingBranchId]);

  const loadCategoryAvailability = async (showLoader = true) => {
    if (showLoader) setLoading(true);
    try {
      const [cats, prods] = await Promise.all([
        menuService.getMenus(targetBranch),
        productService.getProducts(true, targetBranch),
      ]);
      setCategories(Array.isArray(cats) ? cats : []);
      setDishes(Array.isArray(prods) ? prods : []);
    } catch (err) {
      console.error('Error loading category availability:', err);
    } finally {
      if (showLoader) setLoading(false);
    }
  };

  useEffect(() => {
    loadCategoryAvailability(true);
    const handleSync = () => loadCategoryAvailability(false);
    window.addEventListener('foodie_branch_selected', handleSync);
    window.addEventListener('foodie_categories_updated', handleSync);
    window.addEventListener('foodie_products_updated', handleSync);
    return () => {
      window.removeEventListener('foodie_branch_selected', handleSync);
      window.removeEventListener('foodie_categories_updated', handleSync);
      window.removeEventListener('foodie_products_updated', handleSync);
    };
  }, [targetBranch]);

  const categoryRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (categories || [])
      .map((cat) => {
        const catDishes = (dishes || []).filter(
          (d) => String(d.categoryId) === String(cat.id) ||
            (String(d.category || '').trim().toLowerCase() === String(cat.name || '').trim().toLowerCase() &&
              (!cat.branch || !d.branch || String(d.branch) === String(cat.branch)))
        );
        const catAvailableNow = cat.is_available_now !== false && cat.status !== 'Inactive';
        const availableDishes = catDishes.filter((d) => catAvailableNow && d.is_orderable !== false && !d.is_sold_out && d.status !== 'Out of Stock');
        const unavailableDishes = catDishes.filter((d) => !availableDishes.includes(d));
        return {
          ...cat,
          catAvailableNow,
          availableDishes,
          unavailableDishes,
          totalDishes: catDishes.length,
        };
      })
      .filter((row) => {
        if (!q) return true;
        return String(row.name || '').toLowerCase().includes(q) ||
          row.availableDishes.some((d) => String(d.name || '').toLowerCase().includes(q)) ||
          row.unavailableDishes.some((d) => String(d.name || '').toLowerCase().includes(q));
      });
  }, [categories, dishes, search]);

  const openTimingModal = (cat) => {
    setEditingCategory(cat);
    setTimingEnabled(Boolean(cat.timing_enabled));
    setAvailableFrom(cat.available_from ? String(cat.available_from).slice(0, 5) : '06:00');
    setAvailableTo(cat.available_to ? String(cat.available_to).slice(0, 5) : '11:00');
    setTimingError('');
  };

  const handleSaveTiming = async (e) => {
    if (e) e.preventDefault();
    if (!editingCategory || savingTiming) return;
    if (timingEnabled && (!availableFrom || !availableTo)) {
      setTimingError('Please select both Available From and Available To times.');
      return;
    }
    if (timingEnabled && availableFrom === availableTo) {
      setTimingError('Available From and Available To times cannot be identical.');
      return;
    }
    setSavingTiming(true);
    setTimingError('');
    try {
      await menuService.updateMenu(editingCategory.id, {
        timing_enabled: timingEnabled,
        available_from: timingEnabled ? availableFrom : null,
        available_to: timingEnabled ? availableTo : null,
      });
      clearStaticProductCache();
      window.dispatchEvent(new CustomEvent('foodie_categories_updated'));
      setEditingCategory(null);
      await loadCategoryAvailability(false);
    } catch (err) {
      setTimingError(err?.message || 'Could not update category timing.');
    } finally {
      setSavingTiming(false);
    }
  };

  const handleQuickToggleTiming = async (cat) => {
    if (!isAdmin) return;
    if (!cat.timing_enabled && (!cat.available_from || !cat.available_to)) {
      openTimingModal({ ...cat, timing_enabled: true });
      return;
    }
    try {
      await menuService.updateMenu(cat.id, {
        timing_enabled: !cat.timing_enabled,
        available_from: !cat.timing_enabled ? String(cat.available_from).slice(0, 5) : null,
        available_to: !cat.timing_enabled ? String(cat.available_to).slice(0, 5) : null,
      });
      clearStaticProductCache();
      window.dispatchEvent(new CustomEvent('foodie_categories_updated'));
      await loadCategoryAvailability(false);
    } catch (err) {
      openTimingModal(cat);
    }
  };

  if (!branchesLoading && !hasBranches) {
    return (
      <AdminLayout>
        <BranchRequiredState title="Category Availability" description="Create a restaurant branch before managing category timing and dish availability." />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout>
      <div className="container-fluid py-3 px-2 px-md-3">
        <PageHeader
          title="Category Availability"
          subtitle="Manage category timing windows and view available vs. unavailable dishes"
          showBackButton
          backUrl="/admin/dashboard"
          actions={
            <SearchBar
              placeholder="Search category or dish..."
              value={search}
              onChange={setSearch}
              records={categories.map((c) => ({ id: c.id, label: c.name, title: c.name, subtitle: c.timing_label || 'All Day' }))}
              style={{ width: 'min(300px, 100%)', minHeight: '40px' }}
            />
          }
        />

        {loading ? (
          <div className="py-5 text-center"><Loader /></div>
        ) : categoryRows.length === 0 ? (
          <EmptyState
            title="No Categories Found"
            description="Create menu categories in Menu Management to configure availability timing."
            icon="bi-clock-history"
          />
        ) : (
          <div className="row g-3">
            {categoryRows.map((cat) => (
              <div key={cat.id} className="col-12 col-lg-6">
                <div className="card border shadow-xs rounded-4 h-100 bg-white overflow-hidden" style={{ borderColor: '#E2E8F0' }}>
                  <div className="card-body p-3.5 d-flex flex-column gap-3 text-start">
                    <div className="d-flex align-items-start justify-content-between gap-2">
                      <div>
                        <div className="d-flex align-items-center gap-2 flex-wrap">
                          <FiLayers className="text-danger" size={16} />
                          <h6 className="fw-bold text-dark mb-0">{cat.name}</h6>
                          <span
                            className={`badge rounded-pill px-2.5 py-1 fw-semibold ${
                              cat.catAvailableNow
                                ? 'bg-success-subtle text-success border border-success-subtle'
                                : 'bg-secondary-subtle text-secondary border border-secondary-subtle'
                            }`}
                            style={{ fontSize: '11px' }}
                          >
                            {cat.catAvailableNow ? 'Active Now' : 'Outside Window'}
                          </span>
                        </div>
                        <div className="d-flex align-items-center gap-1.5 text-secondary small mt-1.5" style={{ fontSize: '12.5px' }}>
                          <FiClock size={13} className="text-danger" />
                          <span className="fw-medium">
                            Category Timing: <strong className="text-dark">{cat.timing_enabled ? cat.timing_label : 'All Day (No Timing Limit)'}</strong>
                          </span>
                        </div>
                      </div>

                      {isAdmin && (
                        <div className="d-flex align-items-center gap-2 flex-shrink-0">
                          <button
                            type="button"
                            onClick={() => handleQuickToggleTiming(cat)}
                            className={`btn btn-sm rounded-pill px-2.5 py-1 fw-semibold ${
                              cat.timing_enabled ? 'btn-outline-secondary' : 'btn-outline-danger'
                            }`}
                            style={{ fontSize: '11.5px' }}
                          >
                            {cat.timing_enabled ? 'Disable Timing' : 'Enable Timing'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openTimingModal(cat)}
                            className="btn btn-sm btn-light border rounded-pill px-2.5 py-1 fw-semibold d-inline-flex align-items-center gap-1"
                            style={{ fontSize: '11.5px' }}
                            title="Edit Category Timing"
                          >
                            <FiEdit2 size={12} /> Edit
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="row g-2 pt-2 border-top">
                      <div className="col-12 col-sm-6">
                        <div className="p-2.5 rounded-3 bg-success-subtle bg-opacity-50 border border-success-subtle h-100">
                          <div className="d-flex align-items-center gap-1.5 fw-bold text-success small mb-1.5" style={{ fontSize: '12px' }}>
                            <FiCheckCircle size={13} />
                            <span>Available Dishes ({cat.availableDishes.length})</span>
                          </div>
                          {cat.availableDishes.length === 0 ? (
                            <div className="text-muted small" style={{ fontSize: '11.5px' }}>No available dishes</div>
                          ) : (
                            <div className="d-flex flex-wrap gap-1">
                              {cat.availableDishes.map((d) => (
                                <span key={d.id} className="badge bg-white text-dark border fw-medium" style={{ fontSize: '11px' }}>
                                  {d.name}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="col-12 col-sm-6">
                        <div className="p-2.5 rounded-3 bg-light border h-100">
                          <div className="d-flex align-items-center gap-1.5 fw-bold text-secondary small mb-1.5" style={{ fontSize: '12px' }}>
                            <FiAlertCircle size={13} />
                            <span>Unavailable Dishes ({cat.unavailableDishes.length})</span>
                          </div>
                          {cat.unavailableDishes.length === 0 ? (
                            <div className="text-muted small" style={{ fontSize: '11.5px' }}>None</div>
                          ) : (
                            <div className="d-flex flex-wrap gap-1">
                              {cat.unavailableDishes.map((d) => (
                                <span key={d.id} className="badge bg-secondary-subtle text-secondary border fw-medium" style={{ fontSize: '11px' }}>
                                  {d.name}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <Modal
        isOpen={Boolean(editingCategory)}
        onClose={() => !savingTiming && setEditingCategory(null)}
        title={`Category Timing: ${editingCategory?.name || ''}`}
      >
        <form onSubmit={handleSaveTiming}>
          {timingError && <div className="alert alert-danger py-2 small mb-3">{timingError}</div>}
          <Toggle
            label="Enable Category Timing"
            checked={timingEnabled}
            onChange={() => setTimingEnabled(!timingEnabled)}
          />
          {timingEnabled && (
            <div className="row g-3 mt-2">
              <div className="col-6">
                <label className="form-label small fw-semibold text-secondary mb-1">Available From</label>
                <input
                  type="time"
                  className="form-control rounded-3"
                  value={availableFrom}
                  onChange={(e) => setAvailableFrom(e.target.value)}
                  required
                />
              </div>
              <div className="col-6">
                <label className="form-label small fw-semibold text-secondary mb-1">Available To</label>
                <input
                  type="time"
                  className="form-control rounded-3"
                  value={availableTo}
                  onChange={(e) => setAvailableTo(e.target.value)}
                  required
                />
              </div>
            </div>
          )}
          <div className="d-flex justify-content-end gap-2 mt-4">
            <Button variant="outline" type="button" onClick={() => setEditingCategory(null)} disabled={savingTiming} className="rounded-pill px-4">
              Cancel
            </Button>
            <Button variant="primary" type="submit" loading={savingTiming} className="rounded-pill px-4">
              Save Timing
            </Button>
          </div>
        </form>
      </Modal>
    </AdminLayout>
  );
};

export default Inventory;
