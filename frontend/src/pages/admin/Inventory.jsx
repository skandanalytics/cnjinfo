import React, { useEffect, useState, useMemo } from 'react';
import AdminLayout from '../../components/layout/AdminLayout';
import PageHeader from '../../components/layout/PageHeader';
import Loader from '../../components/common/Loader';
import EmptyState from '../../components/common/EmptyState';
import BranchRequiredState from '../../components/common/BranchRequiredState';
import Modal from '../../components/common/Modal';
import Toggle from '../../components/common/Toggle';
import Button from '../../components/common/Button';
import { useBranch } from '../../context/BranchContext';
import { useAuth } from '../../hooks/useAuth';
import { menuService } from '../../services/menuService';
import { productService, clearStaticProductCache } from '../../services/productService';
import { FiClock, FiEdit2, FiLayers, FiCheckCircle, FiAlertCircle, FiChevronDown, FiChevronRight } from 'react-icons/fi';

function formatTime12h(hhmm) {
  if (!hhmm) return '';
  const [hStr, mStr] = String(hhmm).slice(0, 5).split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return hhmm;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export const Inventory = () => {
  const { user } = useAuth();
  const { hasBranches, branchesLoading, selectedBranch, workingBranchId, branches } = useBranch();
  const isAdmin = user?.role === 'admin';

  const [categories, setCategories] = useState([]);
  const [dishes, setDishes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState('ALL');
  const [currentTimeLabel, setCurrentTimeLabel] = useState(() =>
    new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  );
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Timing edit modal state (Category-level control only)
  const [editingCategory, setEditingCategory] = useState(null);
  const [timingEnabled, setTimingEnabled] = useState(false);
  const [availableFrom, setAvailableFrom] = useState('');
  const [availableTo, setAvailableTo] = useState('');
  const [savingTiming, setSavingTiming] = useState(false);
  const [timingError, setTimingError] = useState('');
  const [expandedBranches, setExpandedBranches] = useState({});

  useEffect(() => {
    const timer = setInterval(() => {
      const now = new Date();
      setCurrentTimeLabel(now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
      setNowTick(now.getTime());
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  const handleToggleDishAvailability = async (dish, currentlyDisplayedOn) => {
    if (!isAdmin || !dish?.id) return;
    const currentlyAvailable = currentlyDisplayedOn !== undefined ? Boolean(currentlyDisplayedOn) : (dish.menu_available !== false);
    const nextMenuAvailable = !currentlyAvailable;
    setDishes((prev) =>
      (prev || []).map((d) =>
        String(d.id) === String(dish.id)
          ? {
              ...d,
              menu_available: nextMenuAvailable,
              manual_override: nextMenuAvailable ? true : false,
              is_orderable: nextMenuAvailable && d.is_sold_out !== true,
            }
          : d
      )
    );
    try {
      const { staffJson } = await import('../../services/adminApi');
      await staffJson(`/foods/${dish.id}/`, {
        method: 'PATCH',
        body: JSON.stringify({ menu_available: nextMenuAvailable }),
      });
      clearStaticProductCache();
      window.dispatchEvent(new CustomEvent('foodie_products_updated'));
    } catch (err) {
      console.error('Failed to toggle dish availability:', err);
      loadCategoryAvailability(false);
    }
  };

  const targetBranch = useMemo(() => {
    if (selectedBranch === 'ALL') return 'ALL';
    return workingBranchId || selectedBranch || 'ALL';
  }, [selectedBranch, workingBranchId]);

  const targetBranchRef = React.useRef(targetBranch);
  targetBranchRef.current = targetBranch;

  const loadCategoryAvailability = async (showLoader = true, branchOverride = undefined) => {
    const activeBranch = branchOverride !== undefined ? branchOverride : targetBranchRef.current;
    if (showLoader) setLoading(true);
    try {
      clearStaticProductCache();
      const [cats, prods] = await Promise.all([
        menuService.getMenus(activeBranch),
        productService.getProducts(true, activeBranch),
      ]);
      const catList = Array.isArray(cats) ? cats : [];
      setCategories(catList);
      setDishes(Array.isArray(prods) ? prods : []);
    } catch (err) {
      console.error('Error loading menu availability:', err);
    } finally {
      if (showLoader) setLoading(false);
    }
  };

  useEffect(() => {
    setSelectedCategoryFilter('ALL');
    loadCategoryAvailability(true, targetBranch);
    const handleSync = () => loadCategoryAvailability(false);
    const handleBranchSync = (e) => {
      const nextBranch = e?.detail?.branchId ?? localStorage.getItem('foodie_admin_selected_branch');
      if (nextBranch) {
        targetBranchRef.current = String(nextBranch);
      }
      setSelectedCategoryFilter('ALL');
      loadCategoryAvailability(true, nextBranch || targetBranchRef.current);
    };
    window.addEventListener('foodie_branch_selected', handleBranchSync);
    window.addEventListener('foodie_categories_updated', handleSync);
    window.addEventListener('foodie_products_updated', handleSync);
    const intervalId = setInterval(() => {
      loadCategoryAvailability(false);
    }, 15000);
    return () => {
      clearInterval(intervalId);
      window.removeEventListener('foodie_branch_selected', handleBranchSync);
      window.removeEventListener('foodie_categories_updated', handleSync);
      window.removeEventListener('foodie_products_updated', handleSync);
    };
  }, [targetBranch]);

  // Sort Active Categories first, Inactive Categories at bottom (scoped to targetBranch when selected)
  const sortedCategories = useMemo(() => {
    const scopedCats = (targetBranch && targetBranch !== 'ALL')
      ? (categories || []).filter((cat) => !cat.branch || String(cat.branch) === String(targetBranch))
      : (categories || []);
    const scopedDishes = (targetBranch && targetBranch !== 'ALL')
      ? (dishes || []).filter((d) => {
          const bId = d?.branch?.id || d?.branch_id || d?.branchId || d?.branch;
          return !bId || String(bId) === String(targetBranch);
        })
      : (dishes || []);

    return scopedCats
      .map((cat) => {
        const catDishes = scopedDishes.filter(
          (d) => String(d.categoryId) === String(cat.id) ||
            (String(d.category || '').trim().toLowerCase() === String(cat.name || '').trim().toLowerCase() &&
              (!cat.branch || !d.branch || String(d.branch) === String(cat.branch)))
        );
        const nowDate = new Date(nowTick);
        let catAvailableNow = cat.is_available_now !== false && cat.status !== 'Inactive';
        if (cat.status !== 'Inactive' && cat.timing_enabled && cat.available_from && cat.available_to) {
          const [fh, fm] = String(cat.available_from).split(':').map(Number);
          const [th, tm] = String(cat.available_to).split(':').map(Number);
          if (!Number.isNaN(fh) && !Number.isNaN(fm) && !Number.isNaN(th) && !Number.isNaN(tm)) {
            const curMin = nowDate.getHours() * 60 + nowDate.getMinutes();
            const startMin = fh * 60 + fm;
            const endMin = th * 60 + tm;
            if (startMin === endMin) {
              catAvailableNow = true;
            } else if (startMin < endMin) {
              catAvailableNow = curMin >= startMin && curMin <= endMin;
            } else {
              catAvailableNow = curMin >= startMin || curMin <= endMin;
            }
          }
        }
        const branchObj = (branches || []).find((b) => String(b.id) === String(cat.branch));
        const branchName = branchObj?.name || (cat.branch ? `Branch #${cat.branch}` : 'Main Branch');
        return {
          ...cat,
          branchName,
          catAvailableNow,
          dishes: catDishes,
        };
      })
      .sort((a, b) => (a.catAvailableNow === b.catAvailableNow ? 0 : a.catAvailableNow ? -1 : 1));
  }, [categories, dishes, branches, targetBranch, nowTick]);

  // Unique Category Names for Top Filter Chips (Category Name Only, no branch name)
  const categoryChips = useMemo(() => {
    const seen = new Set();
    const list = [];
    for (const c of sortedCategories) {
      const key = String(c.name || '').trim().toLowerCase();
      if (key && !seen.has(key)) {
        seen.add(key);
        list.push({ name: c.name, key, catAvailableNow: c.catAvailableNow });
      }
    }
    return list;
  }, [sortedCategories]);

  const visibleCategories = useMemo(() => {
    if (selectedCategoryFilter === 'ALL') return sortedCategories;
    const targetKey = String(selectedCategoryFilter).trim().toLowerCase();
    return sortedCategories.filter((c) => String(c.name || '').trim().toLowerCase() === targetKey);
  }, [sortedCategories, selectedCategoryFilter]);

  const openTimingModal = (cat) => {
    setEditingCategory(cat);
    setTimingEnabled(Boolean(cat.timing_enabled));
    setAvailableFrom(cat.available_from ? String(cat.available_from).slice(0, 5) : '');
    setAvailableTo(cat.available_to ? String(cat.available_to).slice(0, 5) : '');
    setTimingError('');
  };

  const branchGroups = useMemo(() => {
    const map = new Map();
    for (const cat of visibleCategories) {
      const bKey = String(cat.branch || 'main');
      if (!map.has(bKey)) {
        map.set(bKey, { branchId: bKey, branchName: cat.branchName, categories: [] });
      }
      map.get(bKey).categories.push(cat);
    }
    return Array.from(map.values());
  }, [visibleCategories]);

  useEffect(() => {
    if (branchGroups.length > 0) {
      setExpandedBranches((prev) => {
        if (Object.keys(prev).length > 0) return prev;
        return { [branchGroups[0].branchId]: true };
      });
    }
  }, [branchGroups]);

  const toggleBranchAccordion = (branchId) => {
    setExpandedBranches((prev) => ({ ...prev, [branchId]: !prev[branchId] }));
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
        <BranchRequiredState title="Menu Availability" description="Create a restaurant branch before managing category timing and dish availability." />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout>
      <div className="container-fluid py-3 px-2 px-md-3">
        <PageHeader
          title="Menu Availability"
          subtitle="What customers can order right now"
          showBackButton
          backUrl="/admin/dashboard"
          actions={
            <div className="d-inline-flex align-items-center gap-2 px-3 py-2 rounded-pill bg-white border shadow-2xs" style={{ fontSize: '13px' }}>
              <FiClock className="text-danger" size={15} />
              <span className="text-secondary fw-medium">Current Time:</span>
              <strong className="text-dark">{currentTimeLabel}</strong>
            </div>
          }
        />

        {loading ? (
          <div className="py-5 text-center"><Loader /></div>
        ) : sortedCategories.length === 0 ? (
          <EmptyState
            title="No Categories Found"
            description="Create menu categories in Menu Management to configure availability timing."
            icon="bi-clock-history"
          />
        ) : (
          <div className="d-flex flex-column gap-3">
            {/* TOP FILTER BAR: Always includes All + Category Name Only chips */}
            <div className="d-flex align-items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setSelectedCategoryFilter('ALL')}
                className={`btn btn-sm rounded-pill px-3.5 py-2 fw-semibold transition-all ${
                  selectedCategoryFilter === 'ALL'
                    ? 'btn-danger text-white shadow-xs'
                    : 'bg-white border text-dark'
                }`}
                style={{ fontSize: '13px' }}
              >
                All
              </button>
              {categoryChips.map((chip) => {
                const isSelected = String(selectedCategoryFilter).toLowerCase() === chip.key;
                return (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={() => setSelectedCategoryFilter(chip.name)}
                    className={`btn btn-sm rounded-pill px-3.5 py-2 fw-semibold d-inline-flex align-items-center gap-2 transition-all ${
                      isSelected
                        ? 'btn-danger text-white shadow-xs'
                        : chip.catAvailableNow
                          ? 'bg-white border text-dark'
                          : 'bg-light border text-secondary opacity-75'
                    }`}
                    style={{ fontSize: '13px' }}
                  >
                    <span
                      className="rounded-circle d-inline-block"
                      style={{
                        width: '7px',
                        height: '7px',
                        backgroundColor: isSelected ? '#FFFFFF' : (chip.catAvailableNow ? '#16A34A' : '#94A3B8')
                      }}
                    />
                    <span>{chip.name}</span>
                  </button>
                );
              })}
            </div>

            {/* CATEGORY DETAIL CARDS (Branch Accordion in All-Branches mode, flat in Single-Branch mode) */}
            {targetBranch === 'ALL' && branchGroups.length > 0 ? (
              <div className="d-flex flex-column gap-3">
                {branchGroups.map((group) => {
                  const isExpanded = Boolean(expandedBranches[group.branchId]);
                  const totalDishes = group.categories.reduce((acc, c) => acc + c.dishes.length, 0);
                  return (
                    <div key={group.branchId} className="card border shadow-sm rounded-4 bg-white overflow-hidden" style={{ borderColor: '#E2E8F0' }}>
                      <button
                        type="button"
                        onClick={() => toggleBranchAccordion(group.branchId)}
                        className="w-100 btn bg-white border-0 px-4 py-3 d-flex align-items-center justify-content-between text-start"
                        aria-expanded={isExpanded}
                      >
                        <div className="d-flex align-items-center gap-2.5 flex-wrap">
                          {isExpanded ? <FiChevronDown size={18} className="text-danger" /> : <FiChevronRight size={18} className="text-secondary" />}
                          <span className="fw-bold text-dark fs-6">{group.branchName}</span>
                          <span className="badge bg-light text-dark border rounded-pill px-2.5 py-1 fw-semibold" style={{ fontSize: '11.5px' }}>
                            {group.categories.length} Categories · {totalDishes} Dishes
                          </span>
                        </div>
                        <span className="small text-secondary fw-semibold">
                          {isExpanded ? 'Collapse' : 'Expand'}
                        </span>
                      </button>
                      {isExpanded && (
                        <div className="px-4 pb-4 pt-2 border-top d-flex flex-column gap-3" style={{ backgroundColor: '#F8FAFC' }}>
                          {group.categories.map((cat) => (
                            <div key={cat.id} className="card border shadow-xs rounded-4 bg-white overflow-hidden" style={{ borderColor: '#E2E8F0' }}>
                              <div className="card-body p-4 d-flex flex-column gap-3 text-start">
                                <div className="d-flex align-items-start justify-content-between flex-wrap gap-3 pb-3 border-bottom">
                                  <div>
                                    <div className="d-flex align-items-center gap-2.5 flex-wrap">
                                      <FiLayers className="text-danger" size={20} />
                                      <h4 className="fw-bold text-dark mb-0">{cat.name}</h4>
                                      <span className="badge bg-light text-dark border rounded-pill px-2.5 py-1 fw-semibold" style={{ fontSize: '11.5px' }}>
                                        Branch: {cat.branchName}
                                      </span>
                                      {cat.dishes.length > 0 && (
                                        <span className={`small fw-semibold ${cat.catAvailableNow ? 'text-success' : 'text-secondary'}`} style={{ fontSize: '12.5px' }}>
                                          {cat.catAvailableNow ? 'Open right now' : 'Closed right now'}
                                        </span>
                                      )}
                                    </div>
                                    {cat.dishes.length > 0 && (
                                      <div className="mt-2 d-flex flex-column gap-1" style={{ fontSize: '13.5px' }}>
                                        {!cat.catAvailableNow && cat.available_from && (
                                          <div className="text-danger fw-semibold">Opens at {formatTime12h(cat.available_from)}</div>
                                        )}
                                        <div className="text-secondary d-flex align-items-center gap-1.5">
                                          <FiClock size={14} className="text-danger" />
                                          <span>
                                            Served:{' '}
                                            <strong className="text-dark">
                                              {cat.timing_enabled && cat.available_from && cat.available_to
                                                ? `${formatTime12h(cat.available_from)} to ${formatTime12h(cat.available_to)}`
                                                : 'All Day'}
                                            </strong>
                                          </span>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                  {isAdmin && cat.dishes.length > 0 && (
                                    <div className="d-flex align-items-center gap-2 flex-wrap">
                                      <button
                                        type="button"
                                        onClick={() => handleQuickToggleTiming(cat)}
                                        className={`btn btn-sm rounded-pill px-3 py-1.5 fw-semibold ${cat.timing_enabled ? 'btn-outline-secondary' : 'btn-outline-danger'}`}
                                        style={{ fontSize: '12.5px' }}
                                      >
                                        {cat.timing_enabled ? 'Disable Timing' : 'Enable Timing'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => openTimingModal(cat)}
                                        className="btn btn-sm btn-danger rounded-pill px-3 py-1.5 fw-semibold d-inline-flex align-items-center gap-1.5"
                                        style={{ fontSize: '12.5px' }}
                                      >
                                        <FiEdit2 size={13} /> Change Hours
                                      </button>
                                    </div>
                                  )}
                                </div>
                                <div>
                                  <div className="d-flex align-items-center justify-content-between mb-2.5">
                                    <h6 className="fw-bold text-dark mb-0">Items ({cat.dishes.length})</h6>
                                    {cat.dishes.length > 0 && (
                                      <span className={`small fw-semibold d-inline-flex align-items-center gap-1 ${cat.catAvailableNow ? 'text-success' : 'text-secondary'}`}>
                                        {cat.catAvailableNow ? <FiCheckCircle size={14} /> : <FiAlertCircle size={14} />}
                                        <span>{cat.catAvailableNow ? 'Available Now' : 'Not Available Now'}</span>
                                      </span>
                                    )}
                                  </div>
                                  {cat.dishes.length === 0 ? (
                                    <div className="p-4 text-center bg-light rounded-3 text-secondary small">No dishes available in this category.</div>
                                  ) : (
                                    <div className="row g-2">
                                      {cat.dishes.map((dish) => {
                                        const isDishOn = dish.menu_available !== false;
                                        const dishAvail = isDishOn && (cat.catAvailableNow || Boolean(dish.manual_override));
                                        return (
                                          <div key={dish.id} className="col-12 col-sm-6 col-md-4 col-lg-3">
                                            <div className={`px-3 py-2.5 rounded-3 border d-inline-flex w-100 align-items-center gap-3 ${dishAvail ? 'bg-white' : 'bg-light opacity-75'}`}>
                                              <div className="d-flex flex-column min-w-0 flex-grow-1">
                                                <span className="fw-semibold text-dark text-truncate" style={{ fontSize: '13.5px' }}>{dish.name}</span>
                                                <span className={`small fw-semibold ${dishAvail ? 'text-success' : 'text-secondary'}`} style={{ fontSize: '11px' }}>
                                                  {dishAvail ? 'Available' : 'Unavailable'}
                                                </span>
                                              </div>
                                              {isAdmin ? (
                                                <div className="flex-shrink-0">
                                                  <Toggle
                                                    checked={dishAvail}
                                                    onChange={() => handleToggleDishAvailability(dish, dishAvail)}
                                                    className="mb-0"
                                                    aria-label={`Toggle availability for ${dish.name}`}
                                                  />
                                                </div>
                                              ) : (
                                                <span className={`small fw-semibold flex-shrink-0 ${dishAvail ? 'text-success' : 'text-secondary'}`} style={{ fontSize: '11px' }}>
                                                  {dishAvail ? 'ON' : 'OFF'}
                                                </span>
                                              )}
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
            <div className="d-flex flex-column gap-3">
              {visibleCategories.map((cat) => (
                <div key={cat.id} className="card border shadow-sm rounded-4 bg-white overflow-hidden" style={{ borderColor: '#E2E8F0' }}>
                  <div className="card-body p-4 d-flex flex-column gap-3 text-start">
                    <div className="d-flex align-items-start justify-content-between flex-wrap gap-3 pb-3 border-bottom">
                      <div>
                        <div className="d-flex align-items-center gap-2.5 flex-wrap">
                          <FiLayers className="text-danger" size={20} />
                          <h4 className="fw-bold text-dark mb-0">{cat.name}</h4>
                          <span
                            className="badge bg-light text-dark border rounded-pill px-2.5 py-1 fw-semibold"
                            style={{ fontSize: '11.5px' }}
                          >
                            Branch: {cat.branchName}
                          </span>
                          {cat.dishes.length > 0 && (
                            <span
                              className={`small fw-semibold ${
                                cat.catAvailableNow ? 'text-success' : 'text-secondary'
                              }`}
                              style={{ fontSize: '12.5px' }}
                            >
                              {cat.catAvailableNow ? 'Open right now' : 'Closed right now'}
                            </span>
                          )}
                        </div>

                        {cat.dishes.length > 0 && (
                          <div className="mt-2 d-flex flex-column gap-1" style={{ fontSize: '13.5px' }}>
                            {!cat.catAvailableNow && cat.available_from && (
                              <div className="text-danger fw-semibold">
                                Opens at {formatTime12h(cat.available_from)}
                              </div>
                            )}
                            <div className="text-secondary d-flex align-items-center gap-1.5">
                              <FiClock size={14} className="text-danger" />
                              <span>
                                Served:{' '}
                                <strong className="text-dark">
                                  {cat.timing_enabled && cat.available_from && cat.available_to
                                    ? `${formatTime12h(cat.available_from)} to ${formatTime12h(cat.available_to)}`
                                    : 'All Day'}
                                </strong>
                              </span>
                            </div>
                          </div>
                        )}
                      </div>

                      {isAdmin && cat.dishes.length > 0 && (
                        <div className="d-flex align-items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() => handleQuickToggleTiming(cat)}
                            className={`btn btn-sm rounded-pill px-3 py-1.5 fw-semibold ${
                              cat.timing_enabled ? 'btn-outline-secondary' : 'btn-outline-danger'
                            }`}
                            style={{ fontSize: '12.5px' }}
                          >
                            {cat.timing_enabled ? 'Disable Timing' : 'Enable Timing'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openTimingModal(cat)}
                            className="btn btn-sm btn-danger rounded-pill px-3 py-1.5 fw-semibold d-inline-flex align-items-center gap-1.5"
                            style={{ fontSize: '12.5px' }}
                          >
                            <FiEdit2 size={13} /> Change Hours
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Items List */}
                    <div>
                      <div className="d-flex align-items-center justify-content-between mb-2.5">
                        <h6 className="fw-bold text-dark mb-0">
                          Items ({cat.dishes.length})
                        </h6>
                        {cat.dishes.length > 0 && (
                          <span
                            className={`small fw-semibold d-inline-flex align-items-center gap-1 ${
                              cat.catAvailableNow ? 'text-success' : 'text-secondary'
                            }`}
                          >
                            {cat.catAvailableNow ? <FiCheckCircle size={14} /> : <FiAlertCircle size={14} />}
                            <span>{cat.catAvailableNow ? 'Available Now' : 'Not Available Now'}</span>
                          </span>
                        )}
                      </div>

                      {cat.dishes.length === 0 ? (
                        <div className="p-4 text-center bg-light rounded-3 text-secondary small">
                          No dishes available in this category.
                        </div>
                      ) : (
                        <div className="row g-2">
                          {cat.dishes.map((dish) => {
                            const isDishOn = dish.menu_available !== false;
                            const dishAvail = isDishOn && (cat.catAvailableNow || Boolean(dish.manual_override));
                            return (
                              <div key={dish.id} className="col-12 col-sm-6 col-md-4 col-lg-3">
                                <div
                                  className={`px-3 py-2.5 rounded-3 border d-flex align-items-center gap-3 ${
                                    dishAvail ? 'bg-white' : 'bg-light opacity-75'
                                  }`}
                                >
                                  <div className="d-flex flex-column min-w-0 flex-grow-1">
                                    <span className="fw-semibold text-dark text-truncate" style={{ fontSize: '13.5px' }}>
                                      {dish.name}
                                    </span>
                                    <span
                                      className={`small fw-semibold ${dishAvail ? 'text-success' : 'text-secondary'}`}
                                      style={{ fontSize: '11px' }}
                                    >
                                      {dishAvail ? 'Available' : 'Unavailable'}
                                    </span>
                                  </div>
                                  {isAdmin ? (
                                    <div className="flex-shrink-0">
                                      <Toggle
                                        checked={dishAvail}
                                        onChange={() => handleToggleDishAvailability(dish, dishAvail)}
                                        className="mb-0"
                                        aria-label={`Toggle availability for ${dish.name}`}
                                      />
                                    </div>
                                  ) : (
                                    <span
                                      className={`small fw-semibold flex-shrink-0 ${
                                        dishAvail ? 'text-success' : 'text-secondary'
                                      }`}
                                      style={{ fontSize: '11px' }}
                                    >
                                      {dishAvail ? 'ON' : 'OFF'}
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
            )}
          </div>
        )}
      </div>

      <Modal
        isOpen={Boolean(editingCategory)}
        onClose={() => !savingTiming && setEditingCategory(null)}
        title={`Change Hours: ${editingCategory?.name || ''}`}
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
            <Button
              variant="outline"
              type="button"
              onClick={() => setEditingCategory(null)}
              disabled={savingTiming}
              className="rounded-pill px-4 d-inline-flex align-items-center justify-content-center"
              style={{ minWidth: '132px', height: '38px' }}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              loading={savingTiming}
              className="rounded-pill px-4 d-inline-flex align-items-center justify-content-center"
              style={{ minWidth: '132px', height: '38px' }}
            >
              Save Timing
            </Button>
          </div>
        </form>
      </Modal>
    </AdminLayout>
  );
};

export default Inventory;
