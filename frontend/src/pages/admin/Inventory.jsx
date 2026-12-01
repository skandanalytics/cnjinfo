import React, { useEffect, useState, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import AdminLayout from '../../components/layout/AdminLayout';
import PageHeader from '../../components/layout/PageHeader';
import Badge from '../../components/common/Badge';
import Loader from '../../components/common/Loader';
import EmptyState from '../../components/common/EmptyState';
import BranchRequiredState from '../../components/common/BranchRequiredState';
import { useBranch } from '../../context/BranchContext';
import SearchBar from '../../components/common/SearchBar';
import Modal from '../../components/common/Modal';
import ConfirmModal from '../../components/common/ConfirmModal';
import Input from '../../components/common/Input';
import Button from '../../components/common/Button';
import { inventoryService } from '../../services/inventoryService';
import { menuService } from '../../services/menuService';
import { useAuth } from '../../hooks/useAuth';
import api from '../../services/api';
import { getFrontendCategoryName, normalizeCategoryName } from '../../utils/categoryUtils';
import { classifyStock } from '../../utils/stockStatus';
import { FiAlertCircle, FiAlertTriangle, FiCheckCircle, FiPackage } from 'react-icons/fi';

export const Inventory = () => {
  const { user } = useAuth();
  const { hasBranches, branchesLoading, workingBranchId, branches } = useBranch();
  const canManageStock = user?.role === 'admin' || user?.role === 'employee' || !user?.role;
  const [searchParams, setSearchParams] = useSearchParams();

  const getInitialStatus = () => {
    const s = (searchParams.get('status') || '').toLowerCase();
    if (s.includes('out')) return 'OUT_OF_STOCK';
    if (s.includes('low')) return 'LOW_STOCK';
    if (s.includes('in')) return 'IN_STOCK';
    return 'ALL';
  };

  const [allMenus, setAllMenus] = useState([]);
  const [stockItems, setStockItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [stockStatusFilter, setStockStatusFilter] = useState(getInitialStatus);


  // Restock modal state
  const [restockingItem, setRestockingItem] = useState(null);
  const [restockQuantity, setRestockQuantity] = useState('');
  
  const [validationError, setValidationError] = useState('');
  const [saveLoading, setSaveLoading] = useState(false);

  const isFetchingRef = React.useRef(false);
  const lastBranchRef = React.useRef(typeof window !== 'undefined' ? (localStorage.getItem('foodie_admin_selected_branch') || '') : '');

  useEffect(() => {
    const s = getInitialStatus();
    setStockStatusFilter(s);
  }, [searchParams]);

  const handleToggleStatus = (status) => {
    const nextStatus = stockStatusFilter === status ? 'ALL' : status;
    setStockStatusFilter(nextStatus);
    if (nextStatus === 'ALL') {
      searchParams.delete('status');
      setSearchParams(searchParams);
    } else {
      setSearchParams({ status: nextStatus.toLowerCase() });
    }
  };

  const fetchInventory = async (showLoading = true) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    if (showLoading) setLoading(true);
    try {
      const [menuData, stockData] = await Promise.all([
        menuService.getMenus(workingBranchId),
        inventoryService.getInventory(true, workingBranchId)
      ]);
      setAllMenus(menuData || []);
      setStockItems(stockData || []);
    } catch (e) {
      console.error("Error loading inventory:", e);
    } finally {
      if (showLoading) setLoading(false);
      isFetchingRef.current = false;
    }
  };

  const fetchInventorySilently = async () => {
    try {
      const [menuData, stockData] = await Promise.all([
        menuService.getMenus(workingBranchId),
        inventoryService.getInventory(true, workingBranchId)
      ]);
      setAllMenus(menuData || []);
      setStockItems(stockData || []);
    } catch (e) {
      console.error("Error silently refreshing inventory:", e);
    }
  };

  useEffect(() => {
    fetchInventory();

    const handleUpdateEvents = () => {
      fetchInventorySilently();
    };

    const handleStorageEvent = (e) => {
      if (
        e.key === 'foodie_inventory_sync_trigger' || 
        e.key === 'foodie_dish_stocks' ||
        e.key === 'foodie_data_sync'
      ) {
        fetchInventorySilently();
      }
    };

    const handleBranchSync = (e) => {
      const nextBranch = String(e?.detail?.branchId ?? localStorage.getItem('foodie_admin_selected_branch') ?? '');
      if (lastBranchRef.current === nextBranch) return;
      lastBranchRef.current = nextBranch;
      fetchInventory(true);
    };
    window.addEventListener('foodie_branch_selected', handleBranchSync);
    window.addEventListener('foodie_categories_updated', handleUpdateEvents);
    window.addEventListener('foodie_products_updated', handleUpdateEvents);
    window.addEventListener('foodie_inventory_updated', handleUpdateEvents);
    window.addEventListener('foodie_data_sync_refetch', handleUpdateEvents);
    window.addEventListener('storage', handleStorageEvent);
    window.addEventListener('focus', handleUpdateEvents);
    const handleVis = () => {
      if (document.visibilityState === 'visible') handleUpdateEvents();
    };
    document.addEventListener('visibilitychange', handleVis);

    return () => {
      window.removeEventListener('foodie_branch_selected', handleBranchSync);
      window.removeEventListener('foodie_categories_updated', handleUpdateEvents);
      window.removeEventListener('foodie_products_updated', handleUpdateEvents);
      window.removeEventListener('foodie_inventory_updated', handleUpdateEvents);
      window.removeEventListener('foodie_data_sync_refetch', handleUpdateEvents);
      window.removeEventListener('storage', handleStorageEvent);
      window.removeEventListener('focus', handleUpdateEvents);
      document.removeEventListener('visibilitychange', handleVis);
    };
  }, []);

  const handleStartRestock = (item) => {
    setRestockingItem(item);
    setRestockQuantity('');
    setValidationError('');
  };

  const handleSaveRestock = async (e) => {
    e.preventDefault();
    setValidationError('');

    if (!restockQuantity.trim()) {
      setValidationError('Quantity cannot be empty.');
      return;
    }

    const numericQty = Number(restockQuantity);
    if (!Number.isInteger(numericQty) || numericQty <= 0) {
      setValidationError('Enter a positive whole number.');
      return;
    }

    setSaveLoading(true);
    try {
      const { restockFood, explain } = await import('../../services/adminApi');
      try {
        await restockFood(restockingItem.id, numericQty);
      } catch (err) {
        throw new Error(explain(err));
      }
      setRestockingItem(null);
      await fetchInventorySilently();
    } catch (err) {
      setValidationError(err.message || 'Restock failed.');
    } finally {
      setSaveLoading(false);
    }
  };

  // Derive unique categories matching Edit Menu page exactly
  const allCategories = useMemo(() => {
    const map = new Map();
    (allMenus || []).forEach(m => {
      const feName = getFrontendCategoryName(m.name);
      const norm = normalizeCategoryName(feName);
      if (!map.has(norm)) {
        map.set(norm, feName);
      }
    });
    (stockItems || []).forEach(d => {
      const cat = d.category || 'Other';
      const feName = getFrontendCategoryName(cat);
      const norm = normalizeCategoryName(feName);
      if (!map.has(norm)) {
        map.set(norm, feName);
      }
    });
    return ['All', ...Array.from(map.values())];
  }, [allMenus, stockItems]);

  // Derived stock status statistics
  const isOutOfStockItem = (item) => classifyStock(item.stock) === 'Out of Stock';
  const isLowStockItem = (item) => classifyStock(item.stock) === 'Low Stock';

  const totalCount = stockItems.length;
  const outOfStockItems = useMemo(() => stockItems.filter(isOutOfStockItem), [stockItems]);
  const lowStockItems = useMemo(() => stockItems.filter(isLowStockItem), [stockItems]);
  const inStockItems = useMemo(() => stockItems.filter((item) => !isOutOfStockItem(item) && !isLowStockItem(item)), [stockItems]);

  // Combine search, category, and highlighted stock status toggle filter with search priority
  const filteredItems = useMemo(() => {
    const term = search.trim().toLowerCase();
    const list = stockItems.filter((item) => {
      const foodType = String(item.foodType || item.type || (item.is_veg === false ? 'non-veg' : 'veg')).toLowerCase();
      const matchesSearch = !term ||
        item.name.toLowerCase().includes(term) ||
        foodType.includes(term) ||
        (item.category && item.category.toLowerCase().includes(term));

      let matchesCategory = true;
      if (categoryFilter !== 'All') {
        const itemCatNorm = normalizeCategoryName(item.category || '');
        const filterCatNorm = normalizeCategoryName(categoryFilter);
        const itemFeCatNorm = normalizeCategoryName(getFrontendCategoryName(item.category || ''));
        const filterFeCatNorm = normalizeCategoryName(getFrontendCategoryName(categoryFilter));

        matchesCategory = 
          item.category === categoryFilter ||
          itemCatNorm === filterCatNorm ||
          itemFeCatNorm === filterCatNorm ||
          itemCatNorm === filterFeCatNorm ||
          itemFeCatNorm === filterFeCatNorm ||
          (itemCatNorm.includes(filterCatNorm) && filterCatNorm.length > 3) ||
          (filterCatNorm.includes(itemCatNorm) && itemCatNorm.length > 3);
      }

      const isOut = isOutOfStockItem(item);
      const isLow = isLowStockItem(item);
      const isIn = !isOut && !isLow;

      let matchesStatus = true;
      if (stockStatusFilter === 'OUT_OF_STOCK') {
        matchesStatus = isOut;
      } else if (stockStatusFilter === 'LOW_STOCK') {
        matchesStatus = isLow;
      } else if (stockStatusFilter === 'IN_STOCK') {
        matchesStatus = isIn;
      } else if (stockStatusFilter === 'ALERTS') {
        matchesStatus = isOut || isLow;
      }

      return matchesSearch && matchesCategory && matchesStatus;
    });

    if (term) {
      list.sort((a, b) => {
        const getPriority = (item) => {
          const name = String(item.name || '').toLowerCase();
          const foodType = String(item.foodType || item.type || (item.is_veg === false ? 'non-veg' : 'veg')).toLowerCase();
          const cat = String(item.category || '').toLowerCase();

          // Priority 1: Dish Name (starts with term first, then includes)
          if (name.startsWith(term)) return 1;
          if (name.includes(term)) return 2;
          // Priority 2: Food Type
          if (foodType.startsWith(term)) return 3;
          if (foodType.includes(term)) return 4;
          // Priority 3: Category Name
          if (cat.startsWith(term)) return 5;
          if (cat.includes(term)) return 6;
          return 7;
        };
        const pA = getPriority(a);
        const pB = getPriority(b);
        if (pA !== pB) return pA - pB;
        return (a.name || '').localeCompare(b.name || '');
      });
    }

    return list;
  }, [stockItems, search, categoryFilter, stockStatusFilter]);

  return (
    <AdminLayout>
      {loading || branchesLoading ? (
        <div className="py-5 text-center">
          <Loader />
        </div>
      ) : !hasBranches ? (
        <>
          <PageHeader title="Inventory Management" showBackButton />
          <BranchRequiredState />
        </>
      ) : stockItems.length === 0 ? (
        <>
          <PageHeader title="Inventory Management" showBackButton />
          <EmptyState
            icon="bi-box"
            title="No inventory items"
            description="Inventory appears after dishes are added to a branch menu."
          />
        </>
      ) : (
        <>
          <PageHeader 
            title="Inventory Management" 
            showBackButton
            actions={
              <div className="d-flex align-items-center gap-3 flex-wrap">
                <SearchBar 
                  placeholder="Search items..." 
                  value={search} 
                  onChange={setSearch}
                  records={stockItems.map((item) => ({
                    id: item.id,
                    label: item.name,
                    title: item.name,
                    subtitle: `${item.stock ?? 0} available · ${classifyStock(item.stock)}`,
                    searchText: [item.name, item.category, item.status].filter(Boolean).join(' '),
                  }))}
                  style={{ width: '220px' }}
                />
                <div className="d-flex align-items-center gap-2">
                  <label className="text-secondary small fw-bold mb-0">Category:</label>
                  <select 
                    className="form-select form-select-sm rounded-pill px-3 py-1.5 shadow-xs"
                    style={{ width: '160px', height: '38px', fontSize: '13px' }}
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                  >
                    {allCategories.map(cat => (
                      <option key={cat} value={cat}>{cat === 'All' ? 'All Categories' : cat}</option>
                    ))}
                  </select>
                </div>
              </div>
            }
          />

          {/* Interactive Stock Status Quick Toggle Cards */}
          <div className="row g-3 mb-4">
            {/* All Products Card */}
            <div className="col-12 col-sm-6 col-xl-3">
              <div 
                onClick={() => handleToggleStatus('ALL')}
                className={`card rounded-4 p-3 h-100 cursor-pointer inventory-summary-card ${
                  stockStatusFilter === 'ALL' 
                    ? 'shadow border border-2 border-dark bg-white' 
                    : 'shadow-sm bg-white'
                }`}
                style={{ cursor: 'pointer' }}
              >
                <div className="d-flex align-items-center justify-content-between">
                  <div>
                    <span className="small text-secondary fw-bold text-uppercase d-block mb-1">Total Products</span>
                    <h3 className="fw-bold text-dark mb-0">{totalCount}</h3>
                  </div>
                  <div className={`p-3 rounded-circle ${stockStatusFilter === 'ALL' ? 'bg-dark text-white' : 'bg-light text-secondary'}`}>
                    <FiPackage size={22} />
                  </div>
                </div>
                <div className="mt-2 small fw-bold text-secondary" style={{ fontSize: '11px' }}>
                  {stockStatusFilter === 'ALL' ? '● Showing all items' : 'Click to show all'}
                </div>
              </div>
            </div>

            {/* Out of Stock Card / Toggle (HIGHLIGHTED) */}
            <div className="col-12 col-sm-6 col-xl-3">
              <div 
                onClick={() => handleToggleStatus('OUT_OF_STOCK')}
                className={`card rounded-4 p-3 h-100 cursor-pointer inventory-summary-card ${
                  stockStatusFilter === 'OUT_OF_STOCK' 
                    ? 'shadow-lg border border-2 border-danger bg-danger text-white' 
                    : outOfStockItems.length > 0
                      ? 'shadow-sm bg-white border border-danger-subtle'
                      : 'shadow-sm bg-white'
                }`}
                style={{ cursor: 'pointer' }}
              >
                <div className="d-flex align-items-center justify-content-between">
                  <div>
                    <span className={`small fw-bold text-uppercase d-block mb-1 ${stockStatusFilter === 'OUT_OF_STOCK' ? 'text-white opacity-90' : 'text-danger'}`}>
                      Out of Stock
                    </span>
                    <h3 className={`fw-bold mb-0 ${stockStatusFilter === 'OUT_OF_STOCK' ? 'text-white' : 'text-danger'}`}>
                      {outOfStockItems.length}
                    </h3>
                  </div>
                  <div className={`p-3 rounded-circle ${stockStatusFilter === 'OUT_OF_STOCK' ? 'bg-white text-danger' : 'bg-danger-subtle text-danger'}`}>
                    <FiAlertCircle size={22} />
                  </div>
                </div>
                <div className={`mt-2 small fw-bold ${stockStatusFilter === 'OUT_OF_STOCK' ? 'text-white' : 'text-danger'}`} style={{ fontSize: '11px' }}>
                  {stockStatusFilter === 'OUT_OF_STOCK' ? 'Showing out of stock (click to clear)' : 'Click to view Out of Stock'}
                </div>
              </div>
            </div>

            <div className="col-12 col-sm-6 col-xl-3">
              <div
                onClick={() => handleToggleStatus('LOW_STOCK')}
                className={`card rounded-4 p-3 h-100 cursor-pointer inventory-summary-card ${
                  stockStatusFilter === 'LOW_STOCK'
                    ? 'shadow-lg border border-2 border-warning bg-warning text-dark'
                    : lowStockItems.length > 0
                      ? 'shadow-sm bg-white border border-warning-subtle'
                      : 'shadow-sm bg-white'
                }`}
                style={{ cursor: 'pointer' }}
              >
                <div className="d-flex align-items-center justify-content-between">
                  <div>
                    <span className={`small fw-bold text-uppercase d-block mb-1 ${stockStatusFilter === 'LOW_STOCK' ? 'text-dark opacity-90' : 'text-warning-emphasis'}`}>
                      Low Stock
                    </span>
                    <h3 className={`fw-bold mb-0 ${stockStatusFilter === 'LOW_STOCK' ? 'text-dark' : 'text-warning-emphasis'}`}>
                      {lowStockItems.length}
                    </h3>
                  </div>
                  <div className={`p-3 rounded-circle ${stockStatusFilter === 'LOW_STOCK' ? 'bg-dark text-warning' : 'bg-warning-subtle text-warning-emphasis'}`}>
                    <FiAlertTriangle size={22} />
                  </div>
                </div>
                <div className={`mt-2 small fw-bold ${stockStatusFilter === 'LOW_STOCK' ? 'text-dark' : 'text-warning-emphasis'}`} style={{ fontSize: '11px' }}>
                  {stockStatusFilter === 'LOW_STOCK' ? 'Showing low stock (click to clear)' : 'Click to view Low Stock'}
                </div>
              </div>
            </div>

            {/* In Stock Card */}
            <div className="col-12 col-sm-6 col-xl-3">
              <div 
                onClick={() => handleToggleStatus('IN_STOCK')}
                className={`card rounded-4 p-3 h-100 cursor-pointer inventory-summary-card ${
                  stockStatusFilter === 'IN_STOCK' 
                    ? 'shadow border border-2 border-success bg-success text-white' 
                    : 'shadow-sm bg-white'
                }`}
                style={{ cursor: 'pointer' }}
              >
                <div className="d-flex align-items-center justify-content-between">
                  <div>
                    <span className={`small fw-bold text-uppercase d-block mb-1 ${stockStatusFilter === 'IN_STOCK' ? 'text-white opacity-90' : 'text-success'}`}>
                      In Stock (6 or more)
                    </span>
                    <h3 className={`fw-bold mb-0 ${stockStatusFilter === 'IN_STOCK' ? 'text-white' : 'text-success'}`}>
                      {inStockItems.length}
                    </h3>
                  </div>
                  <div className={`p-3 rounded-circle ${stockStatusFilter === 'IN_STOCK' ? 'bg-white text-success' : 'bg-success-subtle text-success'}`}>
                    <FiCheckCircle size={22} />
                  </div>
                </div>
                <div className={`mt-2 small fw-bold ${stockStatusFilter === 'IN_STOCK' ? 'text-white' : 'text-success'}`} style={{ fontSize: '11px' }}>
                  {stockStatusFilter === 'IN_STOCK' ? '✓ Filter active (Click to clear)' : 'Click to view In Stock'}
                </div>
              </div>
            </div>
          </div>

          <div className="card border-0 shadow-sm rounded-3 p-4 bg-white">
            <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
              <div>
                <h5 className="fw-bold text-dark mb-0">Item Stock Inventory</h5>
                <span className="text-secondary small">
                  Showing {filteredItems.length} of {totalCount} items
                  {stockStatusFilter !== 'ALL' && ` (Filtered by ${stockStatusFilter.replace('_', ' ')})`}
                </span>
              </div>
            </div>
            
            {filteredItems.length === 0 ? (
              <EmptyState
                title={stockStatusFilter === 'OUT_OF_STOCK' ? 'No Out of Stock Items' : stockStatusFilter === 'LOW_STOCK' ? 'No Low Stock Items' : 'No Items Found'}
                description={stockStatusFilter === 'OUT_OF_STOCK'
                  ? 'No dishes are out of stock for the current branch.'
                  : stockStatusFilter === 'LOW_STOCK'
                    ? 'No dishes have between 1 and 5 units left.'
                    : 'There are no inventory items matching the selected search or category filters.'}
                icon="bi-box-seam"
              />
            ) : (
              <div className="table-responsive">
                <table className="table align-middle">
                  <thead>
                    <tr className="text-secondary small">
                      <th>PRODUCT</th>
                      <th>CATEGORY</th>
                      <th>STOCK LEVEL</th>
                      <th>STATUS</th>
                      {canManageStock && <th className="text-end">ACTIONS</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredItems.map((item) => (
                      <tr key={item.id} className="small">
                        <td className="fw-bold text-dark">
                          <div className="d-flex flex-column">
                            <div className="d-flex align-items-center gap-2 flex-wrap">
                              <span>{item.name}</span>
                              {(item.hasDiscount || item.discountPercent > 0 || (item.discountPrice > 0 && item.discountPrice < item.price)) && (
                                <span className="badge bg-danger-subtle text-danger border border-danger-subtle fw-bold rounded-pill px-2 py-0.5" style={{ fontSize: '10px' }}>
                                  🔥 {item.discountPercent > 0 ? `${item.discountPercent}% OFF` : 'OFFER'}
                                </span>
                              )}
                            </div>
                            <span className="small text-muted fw-normal" style={{ fontSize: '11px' }}>
                              Branch: {item.branch_name || branches?.find(b => String(b.id) === String(item.branch))?.name || (item.branch ? `Branch #${item.branch}` : 'KB Headquarters')}
                            </span>
                          </div>
                        </td>
                        <td>{item.category}</td>
                        <td className="fw-bold">
                          <span className={isOutOfStockItem(item) ? 'text-danger fw-bold' : isLowStockItem(item) ? 'text-warning-emphasis' : 'text-dark'}>
                            {item.stock <= 0 ? 'Out of Stock' : `${item.stock} Units`}
                          </span>
                        </td>
                        <td className="pe-4">
                          {(() => {
                            const isOut = isOutOfStockItem(item);
                            const isLow = isLowStockItem(item);
                            const dotColor = isOut ? '#DC2626' : isLow ? '#D97706' : '#16A34A';
                            const label = isOut ? 'Out of Stock' : isLow ? 'Low Stock' : 'In Stock';
                            return (
                              <div className="d-inline-flex align-items-center" style={{ gap: '6px' }}>
                                <span 
                                  style={{ 
                                    width: '7px', 
                                    height: '7px', 
                                    borderRadius: '50%', 
                                    backgroundColor: dotColor,
                                    flexShrink: 0 
                                  }} 
                                />
                                <span 
                                  className="fw-semibold small" 
                                  style={{ fontSize: '12px', color: dotColor }}
                                >
                                  {label}
                                </span>
                              </div>
                            );
                          })()}
                        </td>
                        {canManageStock && (
                          <td className="text-end ps-3">
                            <button 
                              onClick={() => handleStartRestock(item)}
                              className="btn btn-sm btn-outline-danger rounded-pill px-3 fw-bold"
                              style={{ fontSize: '11px' }}
                            >
                              Restock
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Restock Modal */}
      {canManageStock && restockingItem && (
        <Modal 
          isOpen={!!restockingItem} 
          title="Restock Item" 
          onClose={() => setRestockingItem(null)}
          footerActions={
            <div className="d-flex align-items-center justify-content-end gap-2 w-100">
              <Button variant="outline" onClick={() => setRestockingItem(null)} disabled={saveLoading} className="rounded-pill px-4">
                Cancel
              </Button>
              <Button variant="primary" onClick={handleSaveRestock} loading={saveLoading} className="rounded-pill px-4 fw-bold">
                Restock
              </Button>
            </div>
          }
        >
          <form onSubmit={handleSaveRestock}>
            <div className="mb-3">
              <label className="form-label small fw-semibold text-secondary">Product Name</label>
              <input type="text" className="form-control rounded-3 py-2 bg-light border-0" value={restockingItem.name} readOnly disabled />
            </div>
            
            <div className="mb-3">
              <label className="form-label small fw-semibold text-secondary">Current Stock</label>
              <input type="text" className="form-control rounded-3 py-2 bg-light border-0" value={restockingItem.stock} readOnly disabled />
            </div>

            <Input 
              label="Quantity to Add" 
              type="number"
              placeholder="e.g. 20" 
              value={restockQuantity} 
              onChange={(e) => {
                setRestockQuantity(e.target.value);
                setValidationError('');
              }} 
              required 
            />
            {validationError && (
              <div className="text-danger small fw-semibold mt-1 mb-2">{validationError}</div>
            )}
          </form>
        </Modal>
      )}
    </AdminLayout>
  );
};

export default Inventory;
