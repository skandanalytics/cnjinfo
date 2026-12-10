import React, { useEffect, useState, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import AdminLayout from '../../components/layout/AdminLayout';
import PageHeader from '../../components/layout/PageHeader';
import DishCard from '../../components/menu/DishCard';
import AddDishModal from '../../components/menu/AddDishModal';
import AddCategoryModal from '../../components/menu/AddCategoryModal';
import EditDishModal from '../../components/menu/EditDishModal';
import RenameCategoryModal from '../../components/menu/RenameCategoryModal';
import ConfirmModal from '../../components/common/ConfirmModal';
import Button from '../../components/common/Button';
import Loader from '../../components/common/Loader';
import EmptyState from '../../components/common/EmptyState';
import BranchRequiredState from '../../components/common/BranchRequiredState';
import { useBranch } from '../../context/BranchContext';
import SearchBar from '../../components/common/SearchBar';
import Pagination from '../../components/common/Pagination';
import { productService, clearStaticProductCache } from '../../services/productService';
import { menuService } from '../../services/menuService';
import { useAuth } from '../../hooks/useAuth';
import formatCurrency from '../../utils/formatCurrency';
import { FiPlus, FiArrowLeft, FiGrid, FiList, FiLayers, FiEdit2, FiTrash2, FiCheckCircle, FiSearch, FiX, FiChevronDown, FiChevronRight } from 'react-icons/fi';
import { getFrontendCategoryName, normalizeCategoryName, isDishInCategory } from '../../utils/categoryUtils';

const ITEMS_PER_PAGE = 8;

export const MenuEditor = () => {
  const { menuId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const { hasBranches, branchesLoading, branches, selectedBranch, setSelectedBranch, isBranchReadOnly, isSelectedBranchReadOnly } = useBranch();

  const [allMenus, setAllMenus] = useState([]);
  const [menu, setMenu] = useState(null);
  const [selectedCategories, setSelectedCategories] = useState(() => (menuId && menuId !== 'all' ? [menuId] : []));
  const [dishes, setDishes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [selectedFoodTypes, setSelectedFoodTypes] = useState([]); // array of 'veg' | 'non-veg' | 'vegan'
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'in_stock' | 'low_stock' | 'out_of_stock'
  const [viewMode, setViewMode] = useState('grid'); // 'grid' | 'list'
  const [offersOnly, setOffersOnly] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);

  // Modals
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [comboMode, setComboMode] = useState(false);
  const [isAddCategoryOpen, setIsAddCategoryOpen] = useState(false);
  const [editingDish, setEditingDish] = useState(null);
  const [deletingDishId, setDeletingDishId] = useState(null);
  const [isRenameOpen, setIsRenameOpen] = useState(false);
  const [selectedBranchForModal, setSelectedBranchForModal] = useState(null);
  const [branchSearch, setBranchSearch] = useState({});
  const [branchSelectedCategory, setBranchSelectedCategory] = useState({});
  const [branchFoodTypes, setBranchFoodTypes] = useState({});
  const [branchStatusFilter, setBranchStatusFilter] = useState({});
  const [targetCategoryToRename, setTargetCategoryToRename] = useState(null);
  const [deletingCategory, setDeletingCategory] = useState(null);
  const [categoryDeleteBusy, setCategoryDeleteBusy] = useState(false);
  const [categoryDeleteError, setCategoryDeleteError] = useState('');
  const [dishDeleteBusy, setDishDeleteBusy] = useState(false);
  const [dishDeleteError, setDishDeleteError] = useState('');

  // Reset to page 1 on filter changes
  useEffect(() => {
    setCurrentPage(1);
  }, [search, selectedFoodTypes, statusFilter, offersOnly, selectedCategories]);

  const isAllBranchesMode = Boolean(selectedBranch === 'ALL');
  const selectedBranchRef = React.useRef(selectedBranch);
  selectedBranchRef.current = selectedBranch;
  const activeBranchObj = (branches || []).find(b => String(b.id) === String(selectedBranch));
  const [expandedBranches, setExpandedBranches] = useState({});

  const toggleBranchAccordion = (bId) => {
    const isOpening = !expandedBranches[String(bId)];
    setExpandedBranches({ [String(bId)]: isOpening });
    if (isOpening && typeof setSelectedBranch === 'function') {
      setSelectedBranch(String(bId));
    }
  };

  const isBranchExpanded = (bId) => {
    return Boolean(expandedBranches[String(bId)]);
  };

  // Show ALL branches (including empty branches with 0 categories / 0 dishes) sorted alphabetically A-Z in All Branches mode
  const allMenuBranches = useMemo(() => {
    if (!isAllBranchesMode) return [];
    return [...(branches || [])].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [isAllBranchesMode, branches]);

  // Auto-expand first alphabetical branch in All Branches mode
  useEffect(() => {
    if (!isAllBranchesMode || allMenuBranches.length === 0) return;
    setExpandedBranches(prev => {
      const hasAnyExpanded = Object.values(prev).some(Boolean);
      if (!hasAnyExpanded && allMenuBranches[0]) {
        return { [String(allMenuBranches[0].id)]: true };
      }
      return prev;
    });
  }, [isAllBranchesMode, allMenuBranches]);

  const fetchDetails = async (showLoading = true) => {
    if (showLoading) setLoading(true);
    try {
      const currentBranch = selectedBranchRef.current;
      const branchToPass = currentBranch === 'ALL' ? 'ALL' : currentBranch;
      const [menuData, dishData] = await Promise.all([
        menuService.getMenus(branchToPass || true),
        productService.getProducts(true, branchToPass)
      ]);
      const filterByBranch = (items) => {
        if (!branchToPass || branchToPass === 'ALL') return items || [];
        return (items || []).filter((item) => {
          const bId = item?.branch?.id || item?.branch_id || item?.branchId || item?.branch;
          return !bId || String(bId) === String(branchToPass);
        });
      };
      setAllMenus(filterByBranch(menuData));
      setDishes(filterByBranch(dishData));

      if (menuId && menuId !== 'all') {
        const matchedMenu = (menuData || []).find((m) =>
          String(m.id) === String(menuId) ||
          normalizeCategoryName(m.name) === normalizeCategoryName(menuId)
        );
        if (matchedMenu) {
          setMenu(matchedMenu);
          setSelectedCategories([matchedMenu.name]);
        } else {
          setSelectedCategories([menuId]);
        }
      } else {
        setMenu(null);
      }
    } catch (e) {
      console.error("Error loading menu details:", e);
    }
    if (showLoading) setLoading(false);
  };

  const fetchDetailsSilently = async () => {
    try {
      const currentBranch = selectedBranchRef.current;
      const branchToPass = currentBranch === 'ALL' ? 'ALL' : currentBranch;
      const [menuData, dishData] = await Promise.all([
        menuService.getMenus(branchToPass || true),
        productService.getProducts(true, branchToPass)
      ]);
      const filterByBranch = (items) => {
        if (!branchToPass || branchToPass === 'ALL') return items || [];
        return (items || []).filter((item) => {
          const bId = item?.branch?.id || item?.branch_id || item?.branchId || item?.branch;
          return !bId || String(bId) === String(branchToPass);
        });
      };
      setAllMenus(filterByBranch(menuData));
      setDishes(filterByBranch(dishData));
    } catch (e) {
      console.error("Error polling menu details:", e);
    }
  };

  useEffect(() => {
    setSelectedCategories([]);
    fetchDetails(false);
  }, [selectedBranch]);

  useEffect(() => {
    fetchDetails();

    const handleSync = () => {
      fetchDetailsSilently();
    };

    const handleStorage = (e) => {
      if (
        e.key === 'foodie_inventory_sync_trigger' || 
        e.key === 'foodie_dish_stocks' ||
        e.key === 'foodie_products_updated' ||
        e.key === 'foodie_categories_updated' ||
        e.key === 'foodie_data_sync'
      ) {
        fetchDetailsSilently();
      }
    };

    const handleBranchSync = (e) => {
      const nextBranch = e?.detail?.branchId ?? localStorage.getItem('foodie_admin_selected_branch');
      if (nextBranch) {
        selectedBranchRef.current = String(nextBranch);
      }
      setSelectedCategories([]);
      fetchDetails(true);
    };
    window.addEventListener('foodie_branch_selected', handleBranchSync);
    window.addEventListener('foodie_products_updated', handleSync);
    window.addEventListener('foodie_inventory_updated', handleSync);
    window.addEventListener('foodie_categories_updated', handleSync);
    window.addEventListener('storage', handleStorage);

    return () => {
      window.removeEventListener('foodie_branch_selected', handleBranchSync);
      window.removeEventListener('foodie_products_updated', handleSync);
      window.removeEventListener('foodie_inventory_updated', handleSync);
      window.removeEventListener('foodie_categories_updated', handleSync);
      window.removeEventListener('storage', handleStorage);
    };
  }, [menuId]);

  const handleAddCategory = async (categoryData) => {
    if (!isAdmin) return;
    const targetBranch = selectedBranchForModal || (!isAllBranchesMode && selectedBranch && selectedBranch !== 'ALL' ? selectedBranch : null);
    if (isAllBranchesMode && !targetBranch) {
      throw new Error('Please expand a branch and add the category inside that branch.');
    }
    const dataWithBranch = {
      ...categoryData,
      ...(targetBranch ? { branch: targetBranch } : {})
    };
    const created = await menuService.createMenu(dataWithBranch);
    if (created && created.name) {
      setAllMenus(prev => {
        const norm = normalizeCategoryName(getFrontendCategoryName(created.name));
        const filtered = prev.filter(m => normalizeCategoryName(getFrontendCategoryName(m.name)) !== norm);
        return [...filtered, created];
      });
      setSelectedCategories([created.name]);
    }
    await fetchDetails();
  };

  const handleAddDish = async (dishData) => {
    if (!isAdmin) return;
    const finalData = { ...dishData };
    const targetBranch = selectedBranchForModal || (!isAllBranchesMode && selectedBranch && selectedBranch !== 'ALL' ? selectedBranch : null);
    if (isAllBranchesMode && !targetBranch) {
      throw new Error('Please expand a branch and add the dish inside that branch.');
    }
    if (targetBranch) {
      finalData.branch = targetBranch;
    }
    if (comboMode || finalData.category === 'Combo Offer' || finalData.category === 'Combo Offers') {
      finalData.category = 'Combo Offer';
      try {
        const hasComboCat = (allMenus || []).some(m => {
          const norm = normalizeCategoryName(getFrontendCategoryName(m.name));
          return norm === 'combooffer' || norm === 'combooffers' || norm === 'combo';
        });
        if (!hasComboCat) {
          await menuService.createMenu({
            name: 'Combo Offer',
            description: 'Special Combo Offers & Deals',
            status: 'Active',
            ...(finalData.branch ? { branch: finalData.branch } : {})
          });
        }
      } catch (e) {
        console.warn("Could not auto-create Combo Offer category:", e);
      }
    }
    try {
      await productService.createProduct(finalData);
    } finally {
      clearStaticProductCache();
      await fetchDetails();
    }
  };

  const handleEditDish = async (id, dishData) => {
    if (!isAdmin) return;
    await productService.updateProduct(id, dishData);
    clearStaticProductCache();
    await fetchDetails();
  };

  const handleDeleteConfirm = async () => {
    if (!isAdmin || !deletingDishId || dishDeleteBusy) return;
    setDishDeleteBusy(true);
    setDishDeleteError('');
    try {
      await productService.deleteProduct(deletingDishId);
      setDeletingDishId(null);
      clearStaticProductCache();
      await fetchDetails(false);
    } catch (err) {
      setDishDeleteError(err.message || 'The dish could not be deleted.');
    } finally {
      setDishDeleteBusy(false);
    }
  };

  const handleRenameCategory = async (newName, newDescription, status, timingData = {}) => {
    if (!isAdmin) return;
    const catToRename = targetCategoryToRename || currentCategoryObj;
    if (!catToRename?.id || Number.isNaN(Number(catToRename.id))) {
      throw new Error('This category is not saved yet. Refresh the page and try again.');
    }
    const updated = await menuService.updateMenu(catToRename.id, {
      name: newName.trim(),
      description: newDescription ?? '',
      status,
      ...(timingData || {}),
    });
    if (updated) setMenu(updated);
    clearStaticProductCache();
    window.dispatchEvent(new CustomEvent('foodie_categories_updated'));
    await fetchDetails();
    setSelectedCategories([updated?.name || newName.trim()]);
    navigate(`/admin/menus/${catToRename.id}`);
  };

  const handleDeleteCategoryConfirm = async () => {
    if (!isAdmin || !deletingCategory || categoryDeleteBusy) return;
    if (!deletingCategory.id || Number.isNaN(Number(deletingCategory.id))) {
      setCategoryDeleteError('This category is not saved yet. Refresh the page and try again.');
      return;
    }
    setCategoryDeleteBusy(true);
    setCategoryDeleteError('');
    try {
      await menuService.deleteMenu(deletingCategory.id);
      setDeletingCategory(null);
      clearStaticProductCache();
      window.dispatchEvent(new CustomEvent('foodie_categories_updated'));
      setSelectedCategories([]);
      await fetchDetails();
      navigate('/admin/menus');
    } catch (e) {
      setCategoryDeleteError(e.message || 'The category could not be deleted.');
    } finally {
      setCategoryDeleteBusy(false);
    }
  };

  // Derive unique categories from both menus and dishes (scoped to active branch when not in ALL mode)
  const scopedMenus = React.useMemo(() => {
    if (isAllBranchesMode || !selectedBranch || selectedBranch === 'ALL') return allMenus || [];
    return (allMenus || []).filter((m) => {
      const bId = m?.branch?.id || m?.branch_id || m?.branchId || m?.branch;
      return !bId || String(bId) === String(selectedBranch);
    });
  }, [allMenus, isAllBranchesMode, selectedBranch]);

  const scopedDishes = React.useMemo(() => {
    if (isAllBranchesMode || !selectedBranch || selectedBranch === 'ALL') return dishes || [];
    return (dishes || []).filter((d) => {
      const bId = d?.branch?.id || d?.branch_id || d?.branchId || d?.branch;
      return !bId || String(bId) === String(selectedBranch);
    });
  }, [dishes, isAllBranchesMode, selectedBranch]);

  const categoriesList = React.useMemo(() => {
    const map = new Map();
    scopedMenus.forEach(m => {
      const feName = getFrontendCategoryName(m.name);
      const norm = normalizeCategoryName(feName);
      if (!map.has(norm)) {
        map.set(norm, { id: m.id, name: feName, originalName: m.name, description: m.description || '', status: m.status });
      }
    });
    scopedDishes.forEach(d => {
      const cat = d.category || 'Other';
      const feName = getFrontendCategoryName(cat);
      const norm = normalizeCategoryName(feName);
      if (!map.has(norm)) {
        map.set(norm, { id: norm, name: feName, originalName: cat });
      }
    });
    return Array.from(map.values());
  }, [scopedMenus, scopedDishes]);

  const isAllSelected = selectedCategories.length === 0;

  // Selected category objects
  const selectedCategoryObjs = React.useMemo(() => {
    if (isAllSelected) return [];
    return categoriesList.filter(c =>
      selectedCategories.some(sc =>
        String(c.id) === String(sc) ||
        normalizeCategoryName(c.name) === normalizeCategoryName(sc) ||
        normalizeCategoryName(c.originalName) === normalizeCategoryName(sc)
      )
    );
  }, [categoriesList, selectedCategories, isAllSelected]);

  // When exactly one category is selected, keep reference for single-category actions (rename, delete banner)
  const currentCategoryObj = selectedCategoryObjs.length === 1 ? selectedCategoryObjs[0] : null;
  const currentCategoryName = isAllSelected
    ? 'All Categories'
    : selectedCategoryObjs.length === 1
    ? selectedCategoryObjs[0].name
    : `${selectedCategoryObjs.length} Categories Selected`;

  // 1. Filter dishes that belong to ANY of the selected categories (or all if isAllSelected)
  const menuDishes = scopedDishes.filter((dish) => {
    if (isAllSelected) return true;
    return selectedCategoryObjs.some(cat => isDishInCategory(dish, cat));
  });

  // Food type presence in current menu dishes
  const hasVegDishes = menuDishes.some(d => {
    const t = (d.foodType || d.type || 'veg').toLowerCase();
    return t === 'veg' || t === 'vegetarian';
  });

  const hasNonVegDishes = menuDishes.some(d => {
    const t = (d.foodType || d.type || '').toLowerCase();
    return t === 'non-veg' || t === 'nonveg' || t === 'non-vegetarian';
  });

  const hasVeganDishes = menuDishes.some(d => {
    const t = (d.foodType || d.type || '').toLowerCase();
    return t === 'vegan';
  });

  const hasOffersDishes = menuDishes.some(d => {
    return Boolean(d.hasDiscount || d.discountPercent > 0 || (d.discountPrice > 0 && d.discountPrice < d.price));
  });

  useEffect(() => {
    setSelectedFoodTypes(prev => prev.filter(t => {
      if (t === 'veg' && !hasVegDishes) return false;
      if (t === 'non-veg' && !hasNonVegDishes) return false;
      if (t === 'vegan' && !hasVeganDishes) return false;
      return true;
    }));
  }, [hasVegDishes, hasNonVegDishes, hasVeganDishes]);

  const handleFoodTypeToggle = (type) => {
    setSelectedFoodTypes((prev) =>
      prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]
    );
  };

  // 2. Filter within menu dishes by Food Type / Offer, Status, and Search Term
  const filteredDishes = menuDishes.filter((dish) => {
    const rawType = (dish.foodType || dish.type || 'veg').toLowerCase();
    const dishFoodType = (rawType === 'nonveg' || rawType === 'nonvegetarian') ? 'non-veg' : rawType;
    let matchesFoodType = true;
    if (selectedFoodTypes.length > 0) {
      matchesFoodType = selectedFoodTypes.includes(dishFoodType);
    }
    if (offersOnly) {
      matchesFoodType = matchesFoodType && Boolean(dish.hasDiscount || dish.discountPercent > 0 || (dish.discountPrice > 0 && dish.discountPrice < dish.price));
    }

    let matchesStatus = true;
    if (statusFilter === 'in_stock') {
      matchesStatus = Number(dish.stock) >= 6 && !dish.is_sold_out && dish.status !== 'Out of Stock';
    } else if (statusFilter === 'low_stock') {
      matchesStatus = Number(dish.stock) > 0 && Number(dish.stock) < 6 && !dish.is_sold_out;
    } else if (statusFilter === 'out_of_stock') {
      matchesStatus = Number(dish.stock) <= 0 || dish.status === 'Out of Stock' || Boolean(dish.is_sold_out);
    }

    const term = search.trim().toLowerCase();
    const matchesSearch = !term ||
      (dish.name && dish.name.toLowerCase().includes(term)) ||
      (dish.description && dish.description.toLowerCase().includes(term));

    return matchesFoodType && matchesStatus && matchesSearch;
  });

  const totalPages = Math.ceil(filteredDishes.length / ITEMS_PER_PAGE);
  const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
  const paginatedDishes = filteredDishes.slice(startIndex, startIndex + ITEMS_PER_PAGE);

  const handlePageChange = (page) => {
    setCurrentPage(page);
    window.scrollTo({ top: 150, behavior: 'smooth' });
  };

  const handleCategorySelect = (cat) => {
    if (cat === 'all') {
      setSelectedCategories([]);
      return;
    }

    const catKey = cat.name || cat;
    const catNorm = normalizeCategoryName(catKey);

    setSelectedCategories((prev) => {
      const isAlreadySelected = prev.some(
        c => normalizeCategoryName(c) === catNorm || String(c) === String(cat.id)
      );

      // A dish can belong to ONE category only; clicking selected category resets to all
      if (isAlreadySelected) {
        return [];
      } else {
        return [catKey];
      }
    });
  };

  const handleRestock = async (item, qty) => {
    const { restockFood, explain } = await import('../../services/adminApi');
    try {
      await restockFood(item.id, qty);
    } catch (err) {
      throw new Error(explain(err));
    }
    clearStaticProductCache();
    await fetchDetailsSilently();
  };

  const handleToggleOutOfStock = async (dish) => {
    const currentlyOutOfStock =
      dish.is_sold_out === true ||
      dish.is_orderable === false ||
      dish.status === 'Out of Stock' ||
      dish.status === 'OUT_OF_STOCK' ||
      dish.stock_status === 'OUT_OF_STOCK' ||
      (dish.stock !== undefined && dish.stock !== null && dish.stock !== '' && Number.isFinite(Number(dish.stock)) && Number(dish.stock) <= 0);
    try {
      await productService.updateProduct(dish.id, {
        is_sold_out: !currentlyOutOfStock,
        is_orderable: currentlyOutOfStock,
        status: currentlyOutOfStock ? 'In Stock' : 'Out of Stock',
        stock: currentlyOutOfStock ? Math.max(Number(dish.stock) || 0, 50) : 0,
      });
      clearStaticProductCache();
      await fetchDetailsSilently();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('foodie_inventory_updated'));
      }
    } catch (err) {
      console.error('Failed to toggle out of stock status:', err);
    }
  };

  const renderMenuDishRow = (dish, branchName, branchId) => {
    const foodType = String(dish.foodType || dish.type || 'veg').toLowerCase();
    const isVeg = !foodType.includes('non') && foodType !== 'non-veg';
    const isVegan = foodType === 'vegan';

    const baseOriginalPrice = parseFloat(dish.originalPrice || dish.price || 0);
    const discPct = parseFloat(dish.discountPercent || dish.discount_percent || dish.offer_percentage || dish.discount || 0);
    const discPriceProp = parseFloat(dish.discountPrice || dish.discount_price || dish.sellingPrice || 0);

    let oldPrice = baseOriginalPrice;
    let finalPrice = baseOriginalPrice;
    let hasDiscount = Boolean(dish.hasDiscount);

    if (discPriceProp > 0 && discPriceProp < baseOriginalPrice) {
      hasDiscount = true;
      finalPrice = discPriceProp;
    } else if (discPct > 0 && discPct < 100) {
      hasDiscount = true;
      finalPrice = Math.round(baseOriginalPrice * (1 - discPct / 100));
    }

    const isConfirmedOutOfStock =
      dish.is_sold_out === true ||
      dish.is_orderable === false ||
      dish.status === 'Out of Stock' ||
      dish.status === 'OUT_OF_STOCK' ||
      dish.stock_status === 'OUT_OF_STOCK' ||
      (dish.stock !== undefined && dish.stock !== null && dish.stock !== '' && Number.isFinite(Number(dish.stock)) && Number(dish.stock) <= 0);

    const currentStock = dish.stock !== undefined && dish.stock !== null && dish.stock !== '' ? Number(dish.stock) : 10;
    const isOutOfStock = isConfirmedOutOfStock;
    const isLowStock = !isOutOfStock && currentStock > 0 && currentStock <= 5;

    return (
      <tr key={dish.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
        <td className="ps-3 py-2.5">
          <div className="d-flex align-items-center gap-2">
            <span
              className={`flex-shrink-0 ${isVegan ? 'vegan-badge' : isVeg ? 'veg-badge' : 'non-veg-badge'}`}
              style={{ width: '15px', height: '15px' }}
              title={foodType}
            />
            <div className="min-w-0">
              <div className="fw-bold text-dark text-truncate" style={{ fontSize: '13.5px', maxWidth: '240px' }} title={dish.name}>
                {dish.name}
              </div>
              <div className="text-secondary small text-truncate" style={{ fontSize: '11px', maxWidth: '240px' }}>
                {branchName ? `${dish.category_name || dish.category || 'General'} • ${branchName}` : (dish.description || dish.category_name || dish.category || 'General')}
              </div>
            </div>
          </div>
        </td>

        <td className="py-2.5">
          <span className="text-secondary fw-medium small" style={{ fontSize: '12.5px' }}>
            {dish.category_name || dish.category || 'General'}
          </span>
        </td>

        <td className="py-2.5" style={{ fontSize: '13px' }}>
          {hasDiscount ? (
            <div className="d-flex flex-column">
              <span className="text-muted text-decoration-line-through small">
                {formatCurrency(oldPrice)}
              </span>
              <span className="badge bg-success-subtle text-success rounded-pill px-1.5 py-0.5 fw-semibold" style={{ fontSize: '10px', width: 'fit-content' }}>
                {discPct > 0 ? `${discPct}% OFF` : 'Offer'}
              </span>
            </div>
          ) : (
            <span className="text-secondary">
              {formatCurrency(baseOriginalPrice)}
            </span>
          )}
        </td>

        <td className="py-2.5">
          <span className="fw-bold" style={{ color: '#F20D2D', fontSize: '14px' }}>
            {formatCurrency(finalPrice)}
          </span>
        </td>

        {/* Temporary Inventory Disable Mode: Stock Status column hidden
        <td className="py-2.5">
          {isOutOfStock ? (
            <span className="badge bg-dark text-white rounded-pill px-2.5 py-1 fw-bold" style={{ fontSize: '11px' }}>
              Out of Stock
            </span>
          ) : isLowStock ? (
            <span className="badge bg-warning-subtle text-warning-emphasis rounded-pill px-2.5 py-1 fw-semibold" style={{ fontSize: '11px' }}>
              {currentStock} Left
            </span>
          ) : (
            <span className="badge bg-success-subtle text-success rounded-pill px-2.5 py-1 fw-semibold" style={{ fontSize: '11px' }}>
              In Stock ({currentStock})
            </span>
          )}
        </td>
        */}

        <td className="text-end pe-3 py-2.5">
          <div className="d-flex align-items-center justify-content-end gap-2 gap-2.5" style={{ gap: '10px' }}>
            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (branchId) setSelectedBranchForModal(branchId);
                    setEditingDish(dish);
                  }}
                  className="btn btn-sm btn-light rounded-circle shadow-xs d-inline-flex align-items-center justify-content-center p-0 text-secondary"
                  style={{ width: '30px', height: '30px', border: '1px solid #CBD5E1' }}
                  title="Edit Dish"
                  aria-label="Edit Dish"
                >
                  <FiEdit2 size={13} style={{ color: '#475569' }} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (branchId) setSelectedBranchForModal(branchId);
                    setDishDeleteError('');
                    setDeletingDishId(dish.id);
                  }}
                  className="btn btn-sm btn-light rounded-circle shadow-xs d-inline-flex align-items-center justify-content-center p-0 text-danger"
                  style={{ width: '30px', height: '30px', border: '1px solid #FECDD3' }}
                  title="Delete Dish"
                  aria-label="Delete Dish"
                >
                  <FiTrash2 size={13} style={{ color: '#E11D48' }} />
                </button>
              </>
            )}
          </div>
        </td>
      </tr>
    );
  };

  if ((loading && dishes.length === 0) || branchesLoading) {
    return (
      <AdminLayout>
        <Loader />
      </AdminLayout>
    );
  }

  if (!hasBranches) {
    return (
      <AdminLayout>
        <PageHeader title="Add Menu" showBackButton backUrl="/admin/dashboard" />
        <BranchRequiredState />
      </AdminLayout>
    );
  }

  const hasCategories = categoriesList.length > 0;

  return (
    <AdminLayout>
      <PageHeader
        title="Menu Management"
        showBackButton
        backUrl="/admin/dashboard"
        actions={
          isAdmin && !isAllBranchesMode && !isSelectedBranchReadOnly && (
            <div className="d-flex align-items-center gap-2">
              <Button
                onClick={() => { if (hasBranches) setIsAddCategoryOpen(true); }}
                variant="primary"
                className="d-flex align-items-center gap-2 py-2 px-3 shadow-sm rounded-pill fw-bold"
                style={{ backgroundColor: 'var(--primary-color, #C8102E)', borderColor: 'var(--primary-color, #C8102E)', color: '#FFFFFF' }}
              >
                <FiPlus /> Add Category
              </Button>

              {hasCategories && (
                <Button
                  onClick={() => {
                    setIsAddOpen(true);
                    setComboMode(false);
                  }}
                  variant="primary"
                  className="d-flex align-items-center gap-2 py-2 px-3 shadow-sm rounded-pill fw-bold"
                  style={{
                    backgroundColor: 'var(--primary-color, #C8102E)',
                    borderColor: 'var(--primary-color, #C8102E)',
                    color: '#FFFFFF',
                    cursor: 'pointer'
                  }}
                  title="Add Dish"
                >
                  <FiPlus /> Add Dish
                </Button>
              )}
            </div>
          )
        }
      />

      {/* Unified Filter Bar: Hidden when no categories or no dishes exist, or when in All Branches mode */}
      {hasCategories && !isAllBranchesMode && dishes.length > 0 && (
        <div
          className="card rounded-4 border-0 shadow-sm p-3 mb-4 bg-white"
          style={{ position: 'sticky', top: '10px', zIndex: 20 }}
          data-testid="menu-editor-sticky-filters"
        >
          <div className="d-flex align-items-center justify-content-between flex-wrap gap-3">
            {/* Search Box */}
            <div className="flex-grow-1" style={{ minWidth: '240px', maxWidth: '420px' }}>
              <div className="position-relative">
                <FiSearch className="position-absolute top-50 start-0 translate-middle-y ms-3 text-secondary" />
                <input
                  type="text"
                  className="form-control rounded-pill ps-5 bg-light border-light-subtle shadow-xs"
                  style={{ height: '42px', fontSize: '13px' }}
                  placeholder="Search dishes (e.g. idli, pizza, burger...)"
                  value={search}
                  onFocus={() => setShowSuggestions(true)}
                  onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setShowSuggestions(true);
                  }}
                />
                {search && (
                  <button
                    type="button"
                    className="btn btn-sm position-absolute top-50 end-0 translate-middle-y me-2 text-secondary p-0"
                    onClick={() => {
                      setSearch('');
                      setShowSuggestions(false);
                    }}
                  >
                    <FiX />
                  </button>
                )}
                {showSuggestions && search.trim().length > 0 && (() => {
                  const q = search.trim().toLowerCase();
                  const matches = (dishes || [])
                    .filter((d) => String(d.name || '').toLowerCase().includes(q) || String(d.category || '').toLowerCase().includes(q))
                    .slice(0, 8);
                  return (
                    <div
                      className="position-absolute start-0 end-0 mt-1 bg-white border rounded-3 shadow-sm overflow-auto"
                      style={{ zIndex: 1030, maxHeight: '240px' }}
                    >
                      {matches.length === 0 ? (
                        <div className="px-3 py-2 small text-muted">No matching dishes</div>
                      ) : (
                        matches.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            className="w-100 text-start btn btn-sm btn-link text-decoration-none text-dark px-3 py-2 border-bottom d-flex justify-content-between align-items-center"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setSearch(m.name);
                              setShowSuggestions(false);
                            }}
                          >
                            <span className="fw-semibold text-truncate">{m.name}</span>
                            <span className="small text-muted ms-2 flex-shrink-0">{m.category}</span>
                          </button>
                        ))
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>

            <div className="d-flex align-items-center justify-content-end gap-2 flex-wrap ms-auto">
              {/* Food Type Buttons (Icon Only, Checkbox Toggle) */}
              <div className="d-inline-flex align-items-center gap-2.5 px-2 py-1 bg-light rounded-pill border border-light-subtle">
                <button
                  type="button"
                  onClick={() => setSelectedFoodTypes([])}
                  className={`btn btn-sm rounded-circle p-0 d-inline-flex align-items-center justify-content-center transition-all ${
                    selectedFoodTypes.length === 0 ? 'btn-danger text-white shadow-xs' : 'btn-light text-secondary'
                  }`}
                  style={{ width: '32px', height: '32px' }}
                  title="All Food Types"
                  aria-label="All Food Types"
                >
                  <FiGrid size={15} />
                </button>

                {hasVegDishes && (
                  <button
                    type="button"
                    onClick={() => handleFoodTypeToggle('veg')}
                    className={`btn btn-sm rounded-circle p-0 d-inline-flex align-items-center justify-content-center transition-all ${
                      selectedFoodTypes.includes('veg') ? 'btn-success text-white shadow-xs' : 'btn-light'
                    }`}
                    style={{ width: '32px', height: '32px' }}
                    title="Vegetarian"
                    aria-label="Vegetarian"
                  >
                    <span className="veg-badge" style={{ width: '15px', height: '15px' }}></span>
                  </button>
                )}

                {hasNonVegDishes && (
                  <button
                    type="button"
                    onClick={() => handleFoodTypeToggle('non-veg')}
                    className={`btn btn-sm rounded-circle p-0 d-inline-flex align-items-center justify-content-center transition-all ${
                      selectedFoodTypes.includes('non-veg') ? 'btn-danger text-white shadow-xs' : 'btn-light'
                    }`}
                    style={{ width: '32px', height: '32px' }}
                    title="Non-Vegetarian"
                    aria-label="Non-Vegetarian"
                  >
                    <span className="non-veg-badge" style={{ width: '15px', height: '15px' }}></span>
                  </button>
                )}

                {hasVeganDishes && (
                  <button
                    type="button"
                    onClick={() => handleFoodTypeToggle('vegan')}
                    className={`btn btn-sm rounded-circle p-0 d-inline-flex align-items-center justify-content-center transition-all ${
                      selectedFoodTypes.includes('vegan') ? 'btn-success text-white shadow-xs' : 'btn-light'
                    }`}
                    style={{ width: '32px', height: '32px' }}
                    title="Vegan"
                    aria-label="Vegan"
                  >
                    <span className="vegan-badge" style={{ width: '15px', height: '15px' }}></span>
                  </button>
                )}
              </div>

              {/* Temporary Inventory Disable Mode: Status Dropdown hidden
              <select
                aria-label="Filter dishes by stock status"
                className="form-select rounded-pill bg-light border-light-subtle fw-semibold shadow-xs"
                style={{ width: 'auto', minWidth: '130px', height: '42px', fontSize: '13px', cursor: 'pointer' }}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">All Status</option>
                <option value="in_stock">In Stock</option>
                <option value="low_stock">Low Stock</option>
                <option value="out_of_stock">Out of Stock</option>
              </select>
              */}

              {/* View Mode Toggle: Grid Icon (Card View) vs Table/List Icon (List View) */}
              <div className="btn-group p-1 bg-light rounded-pill border border-light-subtle shadow-xs" role="group" aria-label="Menu view mode">
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  className={`btn btn-sm rounded-pill p-0 fw-bold transition-all border-0 d-inline-flex align-items-center justify-content-center ${
                    viewMode === 'grid' ? 'btn-danger text-white shadow-xs' : 'text-secondary bg-transparent'
                  }`}
                  style={{ width: '32px', height: '30px' }}
                  title="Grid View"
                  aria-label="Grid View"
                >
                  <FiGrid size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  className={`btn btn-sm rounded-pill p-0 fw-bold transition-all border-0 d-inline-flex align-items-center justify-content-center ${
                    viewMode === 'list' ? 'btn-danger text-white shadow-xs' : 'text-secondary bg-transparent'
                  }`}
                  style={{ width: '32px', height: '30px' }}
                  title="List View"
                  aria-label="List View"
                >
                  <FiList size={15} />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ALL BRANCHES ACCORDION VIEW vs SPECIFIC BRANCH VIEW */}
      {isAllBranchesMode ? (
        <div className="d-flex flex-column gap-3 pb-4">
          {allMenuBranches.length === 0 ? (
            <div className="text-center py-5 text-muted bg-white rounded-4 border shadow-xs p-4">
              No branches found.
            </div>
          ) : (
            allMenuBranches.map((b) => {
            const isExpanded = isBranchExpanded(b.id);
            const branchCategories = (allMenus || [])
              .filter(c => {
                const cBranch = c.branch?.id || c.branch_id || c.branchId || c.branch;
                return String(cBranch) === String(b.id) || !cBranch;
              })
              .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
            const allBranchDishes = (dishes || []).filter(d => {
              const bId = d.branch?.id || d.branch_id || d.branchId || d.branch;
              return String(bId) === String(b.id);
            });

            const bSearch = (branchSearch[b.id] || '').trim().toLowerCase();
            const bSelectedCat = branchSelectedCategory[b.id] || 'ALL';
            const bFoodTypes = branchFoodTypes[b.id] || [];
            const bStatus = branchStatusFilter[b.id] || 'all';

            const hasVegInBranch = allBranchDishes.some(d => {
              const t = (d.foodType || d.type || 'veg').toLowerCase();
              return t === 'veg' || t === 'vegetarian';
            });
            const hasNonVegInBranch = allBranchDishes.some(d => {
              const t = (d.foodType || d.type || '').toLowerCase();
              return t === 'non-veg' || t === 'nonveg' || t === 'non-vegetarian';
            });
            const hasVeganInBranch = allBranchDishes.some(d => {
              const t = (d.foodType || d.type || '').toLowerCase();
              return t === 'vegan';
            });

            const filteredBranchDishes = allBranchDishes.filter(dish => {
              if (bSelectedCat !== 'ALL') {
                const targetCat = branchCategories.find(c => String(c.id) === String(bSelectedCat) || c.name === bSelectedCat);
                if (targetCat && !isDishInCategory(dish, targetCat)) return false;
              }
              if (bSearch) {
                const term = bSearch;
                const matches = (dish.name && dish.name.toLowerCase().includes(term)) ||
                                (dish.description && dish.description.toLowerCase().includes(term)) ||
                                (dish.category && String(dish.category).toLowerCase().includes(term));
                if (!matches) return false;
              }
              if (bFoodTypes.length > 0) {
                const rawType = (dish.foodType || dish.type || 'veg').toLowerCase();
                const dishFoodType = (rawType === 'nonveg' || rawType === 'nonvegetarian') ? 'non-veg' : rawType;
                if (!bFoodTypes.includes(dishFoodType)) return false;
              }
              if (bStatus === 'in_stock') {
                if (Number(dish.stock) < 6 || dish.is_sold_out || dish.status === 'Out of Stock') return false;
              } else if (bStatus === 'low_stock') {
                if (Number(dish.stock) <= 0 || Number(dish.stock) >= 6 || dish.is_sold_out) return false;
              } else if (bStatus === 'out_of_stock') {
                if (Number(dish.stock) > 0 && !dish.is_sold_out && dish.status !== 'Out of Stock') return false;
              }
              return true;
            });
            const branchDishes = filteredBranchDishes;

            const currentBranchCatObj = bSelectedCat !== 'ALL'
              ? branchCategories.find(c => String(c.id) === String(bSelectedCat) || c.name === bSelectedCat)
              : null;

            return (
              <div key={b.id} className="card rounded-4 border shadow-xs bg-white" style={{ borderColor: '#E2E8F0', overflow: 'clip' }}>
                <div 
                  className="card-header bg-light d-flex align-items-center justify-content-between p-3.5 user-select-none transition-all"
                  onClick={() => toggleBranchAccordion(b.id)}
                  style={{ cursor: 'pointer', backgroundColor: '#F8FAFC' }}
                >
                  <div className="d-flex align-items-center gap-3">
                    <span className="text-secondary fs-5 d-flex align-items-center">
                      {isExpanded ? <FiChevronDown size={18} /> : <FiChevronRight size={18} />}
                    </span>
                    <h5 className="fw-bold mb-0 text-dark me-2">{b.name}</h5>
                    <span className="text-secondary small fw-medium" style={{ fontSize: '13px' }}>
                      {branchCategories.length} {branchCategories.length === 1 ? 'Category' : 'Categories'} • {allBranchDishes.length} {allBranchDishes.length === 1 ? 'Dish' : 'Dishes'}
                    </span>
                  </div>
                  <span className="small text-muted fw-semibold">
                    {isExpanded ? 'Collapse ▲' : 'Expand ▼'}
                  </span>
                </div>

                {isExpanded && (
                  <div className="card-body p-3">
                    {/* Branch-scoped toolbar for All Branches Mode */}
                    <div
                      className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3 py-2 border-bottom"
                      style={{ position: 'sticky', top: '10px', zIndex: 20, backgroundColor: '#FFFFFF', borderColor: '#F1F5F9' }}
                      data-testid={`menu-editor-branch-sticky-filters-${b.id}`}
                    >
                      <div className="d-flex align-items-center gap-2 flex-grow-1 flex-wrap" style={{ minWidth: '240px' }}>
                        {/* Search Box (Hidden when branch has no dishes) */}
                        {allBranchDishes.length > 0 && (
                        <div className="position-relative" style={{ minWidth: '200px', maxWidth: '320px', flex: '1 1 200px' }}>
                          <FiSearch className="position-absolute top-50 start-0 translate-middle-y ms-3 text-secondary" size={14} />
                          <input
                            type="text"
                            className="form-control form-control-sm rounded-pill ps-5 bg-light border-light-subtle shadow-xs"
                            style={{ height: '36px', fontSize: '12px' }}
                            placeholder={`Search dishes in ${b.name}...`}
                            value={branchSearch[b.id] || ''}
                            onChange={(e) => setBranchSearch(prev => ({ ...prev, [b.id]: e.target.value }))}
                          />
                          {branchSearch[b.id] && (
                            <button
                              type="button"
                              className="btn btn-sm position-absolute top-50 end-0 translate-middle-y me-2 text-secondary p-0"
                              onClick={() => setBranchSearch(prev => ({ ...prev, [b.id]: '' }))}
                            >
                              <FiX size={14} />
                            </button>
                          )}
                        </div>
                        )}

                        {/* Food Type Buttons (Icon Only, Checkbox Toggle) */}
                        <div className="d-inline-flex align-items-center gap-2.5 px-2 py-1 bg-light rounded-pill border border-light-subtle">
                          <button
                            type="button"
                            onClick={() => setBranchFoodTypes(prev => ({ ...prev, [b.id]: [] }))}
                            className={`btn btn-sm rounded-circle p-0 d-inline-flex align-items-center justify-content-center transition-all ${
                              (!branchFoodTypes[b.id] || branchFoodTypes[b.id].length === 0) ? 'btn-danger text-white shadow-xs' : 'btn-light text-secondary'
                            }`}
                            style={{ width: '28px', height: '28px' }}
                            title="All Food Types"
                            aria-label="All Food Types"
                          >
                            <FiGrid size={13} />
                          </button>

                          {hasVegInBranch && (
                            <button
                              type="button"
                              onClick={() => setBranchFoodTypes(prev => {
                                const cur = prev[b.id] || [];
                                return { ...prev, [b.id]: cur.includes('veg') ? cur.filter(t => t !== 'veg') : [...cur, 'veg'] };
                              })}
                              className={`btn btn-sm rounded-circle p-0 d-inline-flex align-items-center justify-content-center transition-all ${
                                (branchFoodTypes[b.id] || []).includes('veg') ? 'btn-success text-white shadow-xs' : 'btn-light'
                              }`}
                              style={{ width: '28px', height: '28px' }}
                              title="Vegetarian"
                              aria-label="Vegetarian"
                            >
                              <span className="veg-badge" style={{ width: '13px', height: '13px' }}></span>
                            </button>
                          )}

                          {hasNonVegInBranch && (
                            <button
                              type="button"
                              onClick={() => setBranchFoodTypes(prev => {
                                const cur = prev[b.id] || [];
                                return { ...prev, [b.id]: cur.includes('non-veg') ? cur.filter(t => t !== 'non-veg') : [...cur, 'non-veg'] };
                              })}
                              className={`btn btn-sm rounded-circle p-0 d-inline-flex align-items-center justify-content-center transition-all ${
                                (branchFoodTypes[b.id] || []).includes('non-veg') ? 'btn-danger text-white shadow-xs' : 'btn-light'
                              }`}
                              style={{ width: '28px', height: '28px' }}
                              title="Non-Vegetarian"
                              aria-label="Non-Vegetarian"
                            >
                              <span className="non-veg-badge" style={{ width: '13px', height: '13px' }}></span>
                            </button>
                          )}

                          {hasVeganInBranch && (
                            <button
                              type="button"
                              onClick={() => setBranchFoodTypes(prev => {
                                const cur = prev[b.id] || [];
                                return { ...prev, [b.id]: cur.includes('vegan') ? cur.filter(t => t !== 'vegan') : [...cur, 'vegan'] };
                              })}
                              className={`btn btn-sm rounded-circle p-0 d-inline-flex align-items-center justify-content-center transition-all ${
                                (branchFoodTypes[b.id] || []).includes('vegan') ? 'btn-success text-white shadow-xs' : 'btn-light'
                              }`}
                              style={{ width: '28px', height: '28px' }}
                              title="Vegan"
                              aria-label="Vegan"
                            >
                              <span className="vegan-badge" style={{ width: '13px', height: '13px' }}></span>
                            </button>
                          )}
                        </div>

                        {/* Temporary Inventory Disable Mode: Status Dropdown hidden
                        <select
                          aria-label="Filter dishes by stock status"
                          className="form-select form-select-sm rounded-pill bg-light border-light-subtle fw-semibold shadow-xs"
                          style={{ width: 'auto', minWidth: '120px', height: '36px', fontSize: '12px', cursor: 'pointer' }}
                          value={branchStatusFilter[b.id] || 'all'}
                          onChange={(e) => setBranchStatusFilter(prev => ({ ...prev, [b.id]: e.target.value }))}
                        >
                          <option value="all">All Status</option>
                          <option value="in_stock">In Stock</option>
                          <option value="low_stock">Low Stock</option>
                          <option value="out_of_stock">Out of Stock</option>
                        </select>
                        */}

                        {/* View Mode Toggle: Grid Icon (Card View) vs Table/List Icon (List View) */}
                        {allBranchDishes.length > 0 && (
                        <div className="btn-group p-1 bg-light rounded-pill border border-light-subtle shadow-xs" role="group" aria-label="Branch menu view mode">
                          <button
                            type="button"
                            onClick={() => setViewMode('grid')}
                            className={`btn btn-sm rounded-pill p-0 fw-bold transition-all border-0 d-inline-flex align-items-center justify-content-center ${
                              viewMode === 'grid' ? 'btn-danger text-white shadow-xs' : 'text-secondary bg-transparent'
                            }`}
                            style={{ width: '30px', height: '28px' }}
                            title="Grid View"
                            aria-label="Grid View"
                          >
                            <FiGrid size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setViewMode('list')}
                            className={`btn btn-sm rounded-pill p-0 fw-bold transition-all border-0 d-inline-flex align-items-center justify-content-center ${
                              viewMode === 'list' ? 'btn-danger text-white shadow-xs' : 'text-secondary bg-transparent'
                            }`}
                            style={{ width: '30px', height: '28px' }}
                            title="List View"
                            aria-label="List View"
                          >
                            <FiList size={14} />
                          </button>
                        </div>
                        )}
                      </div>

                      {isAdmin && !isBranchReadOnly(b) && (
                        <div className="d-flex align-items-center gap-2">
                          <Button
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedBranchForModal(b.id);
                              setIsAddCategoryOpen(true);
                            }}
                            variant="primary"
                            className="d-flex align-items-center gap-1.5 py-1 px-3 shadow-xs rounded-pill fw-bold"
                            style={{ backgroundColor: 'var(--primary-color, #C8102E)', borderColor: 'var(--primary-color, #C8102E)', color: '#FFFFFF', fontSize: '12px' }}
                          >
                            <FiPlus size={14} /> Add Category
                          </Button>
                          <Button
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedBranchForModal(b.id);
                              setIsAddOpen(true);
                              setComboMode(false);
                            }}
                            variant="primary"
                            className="d-flex align-items-center gap-1.5 py-1 px-3 shadow-xs rounded-pill fw-bold"
                            style={{ backgroundColor: 'var(--primary-color, #C8102E)', borderColor: 'var(--primary-color, #C8102E)', color: '#FFFFFF', fontSize: '12px' }}
                          >
                            <FiPlus size={14} /> Add Dish
                          </Button>
                        </div>
                      )}
                    </div>

                    {/* Horizontal Category Chips Bar */}
                    {branchCategories.length > 0 && (
                      <div 
                        className="card rounded-3 border shadow-xs p-2.5 mb-3"
                        style={{ backgroundColor: '#F8FAFC', borderColor: '#E2E8F0' }}
                      >
                        <div className="d-flex align-items-center justify-content-start gap-2 flex-wrap">
                          <span className="small fw-bold me-1 text-secondary" style={{ fontSize: '12.5px' }}>
                            Categories:
                          </span>

                          <div className="d-flex align-items-center gap-2 overflow-auto py-1 flex-wrap" style={{ scrollbarWidth: 'thin' }}>
                            {/* All Categories Chip */}
                            <button
                              type="button"
                              onClick={() => setBranchSelectedCategory(prev => ({ ...prev, [b.id]: 'ALL' }))}
                              className={`btn btn-sm d-flex align-items-center gap-1.5 rounded-pill px-3 py-1 fw-bold transition-all border ${
                                bSelectedCat === 'ALL'
                                  ? 'bg-danger text-white border-danger shadow-xs'
                                  : 'bg-white text-dark border-light-subtle shadow-xs'
                              }`}
                              style={{ fontSize: '12px', cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 }}
                            >
                              <span>All Categories</span>
                              <span
                                className={`badge rounded-pill ms-1 ${
                                  bSelectedCat === 'ALL' ? 'bg-white text-danger fw-bold' : 'bg-light text-secondary border'
                                }`}
                                style={{ fontSize: '10px', padding: '2px 6px' }}
                              >
                                {branchCategories.length}
                              </span>
                            </button>

                            {/* Dynamic Category Chips */}
                            {branchCategories.map((cat) => {
                              const isSelected = bSelectedCat === cat.id || bSelectedCat === cat.name;
                              const countInCat = allBranchDishes.filter(d => isDishInCategory(d, cat)).length;

                              return (
                                <button
                                  key={cat.id || cat.name}
                                  type="button"
                                  onClick={() => setBranchSelectedCategory(prev => ({
                                    ...prev,
                                    [b.id]: isSelected ? 'ALL' : (cat.id || cat.name)
                                  }))}
                                  className={`btn btn-sm d-inline-flex align-items-center gap-1.5 rounded-pill px-3 py-1 fw-bold transition-all border ${
                                    isSelected
                                      ? 'bg-danger text-white border-danger shadow-xs'
                                      : 'bg-white text-dark border-light-subtle shadow-xs'
                                  }`}
                                  style={{ fontSize: '12px', cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 }}
                                >
                                  <span>{cat.name}</span>
                                  <span
                                    className={`badge rounded-pill ms-1 border ${
                                      isSelected ? 'bg-white text-danger fw-bold' : 'bg-light text-secondary'
                                    }`}
                                    style={{ fontSize: '10px' }}
                                  >
                                    {countInCat}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Category Info / Action Banner */}
                    {bSelectedCat !== 'ALL' && currentBranchCatObj && (
                      <div className="card rounded-3 border shadow-xs p-2.5 mb-3 bg-white" style={{ borderColor: '#E2E8F0' }}>
                        <div className="d-flex align-items-center justify-content-between flex-wrap gap-2">
                          <div className="d-flex align-items-center gap-3 flex-wrap text-secondary" style={{ fontSize: '12.5px' }}>
                            <span>Category: <strong className="text-dark">{currentBranchCatObj.name}</strong></span>
                            <span>Branch: <strong className="text-dark">{b.name}</strong></span>
                            <span>Dish count: <strong className="text-dark">{filteredBranchDishes.length}</strong></span>
                            <span>Status: <strong className="text-dark">{currentBranchCatObj.status || 'Active'}</strong></span>
                          </div>
                          {isAdmin && !isBranchReadOnly(b) && (
                            <div className="d-flex align-items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedBranchForModal(b.id);
                                  setTargetCategoryToRename(currentBranchCatObj);
                                  setIsRenameOpen(true);
                                }}
                                className="btn btn-sm btn-outline-danger d-flex align-items-center gap-1 py-1 px-2.5 rounded-pill fw-bold"
                                style={{ fontSize: '11.5px' }}
                              >
                                <FiEdit2 size={12} /> Edit
                              </button>
                              <button
                                type="button"
                                disabled={allBranchDishes.some(d => isDishInCategory(d, currentBranchCatObj))}
                                onClick={() => {
                                  setSelectedBranchForModal(b.id);
                                  setCategoryDeleteError('');
                                  setDeletingCategory(currentBranchCatObj);
                                }}
                                className="btn btn-sm btn-outline-danger d-flex align-items-center gap-1 py-1 px-2.5 rounded-pill fw-bold"
                                style={{ fontSize: '11.5px' }}
                              >
                                <FiTrash2 size={12} /> Delete
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Dishes Grid / List directly below Category Filter Bar */}
                    {filteredBranchDishes.length === 0 ? (
                      <div className="p-4 text-center bg-light rounded-3 text-muted small">
                        {allBranchDishes.length === 0
                          ? 'No dishes configured for this branch.'
                          : 'No dishes match the selected category or filters in this branch.'}
                      </div>
                    ) : (
                      /* Branch -> Category -> Dish Hierarchy */
                      (() => {
                        const categoryGroups = [];
                        const assignedDishIds = new Set();
                        branchCategories.forEach(cat => {
                          const catDishes = filteredBranchDishes.filter(d => isDishInCategory(d, cat));
                          if (catDishes.length > 0) {
                            catDishes.forEach(d => assignedDishIds.add(String(d.id)));
                            categoryGroups.push({ key: String(cat.id || cat.name), name: cat.name, dishes: catDishes });
                          }
                        });
                        const uncategorized = filteredBranchDishes.filter(d => !assignedDishIds.has(String(d.id)));
                        if (uncategorized.length > 0) {
                          categoryGroups.push({ key: 'uncategorized', name: 'Other', dishes: uncategorized });
                        }
                        return (
                          <div className="d-flex flex-column gap-4">
                            {categoryGroups.map(catGroup => (
                              <div key={catGroup.key}>
                                <div className="d-flex align-items-center justify-content-between mb-2 pb-1 border-bottom" style={{ borderColor: '#E2E8F0' }}>
                                  <h6 className="fw-bold text-dark mb-0 d-flex align-items-center gap-2">
                                    <span>{catGroup.name}</span>
                                    <span className="badge bg-light text-secondary border rounded-pill" style={{ fontSize: '11px' }}>
                                      {catGroup.dishes.length}
                                    </span>
                                  </h6>
                                </div>
                                {viewMode === 'list' ? (
                                  <div className="card rounded-4 border shadow-sm overflow-hidden mb-0 bg-white" style={{ borderColor: '#E2E8F0' }}>
                                    <div className="table-responsive">
                                      <table className="table align-middle mb-0">
                                        <thead>
                                          <tr className="small fw-semibold text-secondary" style={{ fontSize: '12px', backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>
                                            <th className="ps-3 py-3" style={{ width: '32%', minWidth: '160px' }}>Dish Name</th>
                                            <th className="py-3" style={{ width: '14%' }}>Category</th>
                                            <th className="py-3" style={{ width: '13%' }}>Price</th>
                                            <th className="py-3" style={{ width: '13%' }}>Final Price</th>
                                            {/* <th className="py-3" style={{ width: '14%' }}>Status</th> */}
                                            <th className="text-end pe-3 py-3" style={{ width: '18%' }}>Actions</th>
                                          </tr>
                                        </thead>
                                        <tbody>
                                          {catGroup.dishes.map((dish) => renderMenuDishRow(dish, b.name, b.id))}
                                        </tbody>
                                      </table>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="row g-3">
                                    {catGroup.dishes.map((dish) => (
                                      <div key={dish.id} className="col-12 col-sm-6 col-md-4 col-lg-3">
                                        <DishCard
                                          dish={{
                                            ...dish,
                                            branch_name: b.name
                                          }}
                                          onEdit={() => {
                                            setSelectedBranchForModal(b.id);
                                            setEditingDish(dish);
                                          }}
                                          onDelete={() => {
                                            setSelectedBranchForModal(b.id);
                                            setDishDeleteError('');
                                            setDeletingDishId(dish.id);
                                          }}
                                          isAdmin={isAdmin}
                                          isReadOnly={b.is_active === false || ['inactive', 'closed'].includes(String(b.status || '').toLowerCase())}
                                          onRestock={handleRestock}
                                          onToggleOutOfStock={handleToggleOutOfStock}
                                        />
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        );
                      })()
                    )}
                  </div>
                )}
              </div>
            );
          }))}
        </div>
      ) : (
        <>
          {/* Categories Selector Bar: Only Text, Highlighted When Active */}
          {hasCategories && (
        <div 
          className="card rounded-4 border shadow-sm p-3 mb-4"
          style={{ backgroundColor: 'var(--surface-color)', borderColor: 'var(--border-color)' }}
        >
          <div className="d-flex align-items-center gap-2 flex-wrap">
            <span className="small fw-bold me-1" style={{ fontSize: '13px', color: 'var(--text-primary)' }}>
              Categories:
            </span>

            <div className="d-flex align-items-center gap-2 overflow-auto py-1 flex-wrap" style={{ scrollbarWidth: 'thin' }}>
              {/* "All" Category Pill */}
              <button
                type="button"
                onClick={() => handleCategorySelect('all')}
                className={`btn btn-sm d-flex align-items-center gap-2 rounded-pill px-3.5 py-1.5 fw-bold transition-all border ${isAllSelected
                  ? 'bg-danger text-white border-danger shadow-sm'
                  : 'bg-light text-dark border-light-subtle shadow-xs'
                  }`}
                style={{ fontSize: '13px', cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 }}
              >
                <span>All Categories</span>
                <span
                  className={`badge rounded-pill ms-1 ${isAllSelected ? 'bg-white text-danger fw-bold' : 'bg-white text-secondary border'
                    }`}
                  style={{ fontSize: '10px', padding: '2px 6px' }}
                >
                  {categoriesList.length}
                </span>
              </button>

              {/* Dynamic Category Text Pills */}
              {categoriesList.map((cat) => {
                const catNorm = normalizeCategoryName(cat.name);
                const isSelected = selectedCategories.some(
                  c => normalizeCategoryName(c) === catNorm || String(c) === String(cat.id)
                );

                const countInCat = dishes.filter(d => isDishInCategory(d, cat)).length;

                return (
                  <span key={cat.id || cat.name} className="d-inline-flex align-items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleCategorySelect(cat)}
                      className={`btn btn-sm d-inline-flex align-items-center gap-2 rounded-pill px-3 py-1.5 fw-bold transition-all border ${isSelected
                        ? 'bg-danger text-white border-danger shadow-sm'
                        : 'bg-light text-dark border-light-subtle shadow-xs'
                        }`}
                      style={{ fontSize: '13px', cursor: 'pointer', maxWidth: '220px' }}
                    >
                      <span className="text-truncate">{cat.name}</span>
                      <span
                        className={`badge rounded-pill border flex-shrink-0 ${
                          isSelected ? 'bg-white text-danger fw-bold' : 'bg-white text-secondary'
                        }`}
                        style={{ fontSize: '10px' }}
                      >
                        {countInCat}
                      </span>
                    </button>
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Menu Info Banner: Only shown when category is selected and categories exist */}
      {hasCategories && !isAllSelected && currentCategoryObj && (
        <div className="card rounded-3 border-0 shadow-sm p-3 mb-4 bg-white">
          <div className="d-flex align-items-center justify-content-between flex-wrap gap-2">
            <div>
              <div className="d-flex align-items-center gap-3 flex-wrap text-secondary" style={{ fontSize: '13px' }}>
                <span>Category: <strong className="text-dark">{currentCategoryName}</strong></span>
                {activeBranchObj && (
                  <span>Branch: <strong className="text-dark">{activeBranchObj.name}</strong></span>
                )}
                <span>Dish count: <strong className="text-dark">{menuDishes.length}</strong></span>
                <span>Status: <strong className="text-dark">{menu?.status || currentCategoryObj?.status || 'Active'}</strong></span>
              </div>
              {(menu?.description || currentCategoryObj?.description) && (
                <div className="text-muted small mt-1 text-start" style={{ fontSize: '12px' }}>
                  {menu?.description || currentCategoryObj?.description}
                </div>
              )}
            </div>

            {isAdmin && (
              <div className="d-flex align-items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setTargetCategoryToRename(currentCategoryObj || { name: currentCategoryName, originalName: currentCategoryName });
                    setIsRenameOpen(true);
                  }}
                  className="btn btn-sm btn-outline-danger d-flex align-items-center gap-1.5 py-1.5 px-3 rounded-pill fw-bold shadow-xs transition-all"
                  style={{ fontSize: '12px' }}
                  title={`Rename / Edit category "${currentCategoryName}"`}
                >
                  <FiEdit2 size={13} className="me-1" />
                  <span>Edit Category</span>
                </button>

                <button
                  type="button"
                  disabled={menuDishes.length > 0}
                  onClick={() => {
                    if (menuDishes.length > 0) return;
                    setCategoryDeleteError('');
                    setDeletingCategory(currentCategoryObj || { name: currentCategoryName, originalName: currentCategoryName });
                  }}
                  className={`btn btn-sm d-flex align-items-center gap-1.5 py-1.5 px-3 rounded-pill fw-bold shadow-xs transition-all ${
                    menuDishes.length > 0
                      ? 'btn-light text-muted border border-secondary-subtle opacity-50'
                      : 'btn-outline-danger bg-white text-danger border-danger'
                  }`}
                  style={{ fontSize: '12px', cursor: menuDishes.length > 0 ? 'not-allowed' : 'pointer' }}
                  title={menuDishes.length > 0 ? `Cannot delete category "${currentCategoryName}" because it contains ${menuDishes.length} dish(es). Remove or reassign them first.` : `Delete category "${currentCategoryName}"`}
                >
                  <FiTrash2 size={13} className="me-1" />
                  <span>Delete Category</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}



      {/* Grid */}
      {filteredDishes.length === 0 ? (
        <EmptyState
          title={!hasCategories ? "No Categories Found" : isAllSelected ? "No Dishes in Menu" : `No Dishes in ${currentCategoryName}`}
          description={
            !hasCategories
              ? "You need to create at least one category before adding dishes to the menu."
              : search
              ? `No dishes matched "${search}" in this menu.`
              : isAllSelected
              ? "There are currently no dishes configured in the menu."
              : `There are currently no dishes configured in the ${currentCategoryName} category.`
          }
          icon={!hasCategories ? "bi-tags" : "bi-journal-x"}
        />
      ) : viewMode === 'list' ? (
        <>
          <div className="card rounded-4 border shadow-sm overflow-hidden mb-4 bg-white" style={{ borderColor: '#E2E8F0' }}>
            <div className="table-responsive">
              <table className="table align-middle mb-0">
                <thead>
                  <tr className="small fw-semibold text-secondary" style={{ fontSize: '12px', backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>
                    <th className="ps-3 py-3" style={{ width: '32%', minWidth: '160px' }}>Dish Name</th>
                    <th className="py-3" style={{ width: '14%' }}>Category</th>
                    <th className="py-3" style={{ width: '13%' }}>Price</th>
                    <th className="py-3" style={{ width: '13%' }}>Final Price</th>
                    {/* <th className="py-3" style={{ width: '14%' }}>Status</th> */}
                    <th className="text-end pe-3 py-3" style={{ width: '18%' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedDishes.map((dish) => renderMenuDishRow(dish, activeBranchObj?.name, activeBranchObj?.id))}
                </tbody>
              </table>
            </div>
          </div>

          <Pagination
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={handlePageChange}
          />
        </>
      ) : (
        <>
          <div className="row g-4">
            {paginatedDishes.map((dish) => (
              <div key={dish.id} className="col-12 col-sm-6 col-md-4 col-lg-3">
                <DishCard
                  dish={activeBranchObj ? { ...dish, branch_name: dish.branch_name || activeBranchObj.name } : dish}
                  onEdit={() => setEditingDish(dish)}
                  onDelete={() => { setDishDeleteError(''); setDeletingDishId(dish.id); }}
                  isAdmin={isAdmin}
                  isReadOnly={Boolean(activeBranchObj && (activeBranchObj.is_active === false || ['inactive', 'closed'].includes(String(activeBranchObj.status || '').toLowerCase())))}
                  onRestock={handleRestock}
                  onToggleOutOfStock={handleToggleOutOfStock}
                />
              </div>
            ))}
          </div>

          <Pagination
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={handlePageChange}
          />
        </>
      )}
        </>
      )}

      {/* Add Category Modal */}
      {isAdmin && isAddCategoryOpen && (
        <AddCategoryModal
          isOpen={isAddCategoryOpen}
          onClose={() => {
            setIsAddCategoryOpen(false);
            setSelectedBranchForModal(null);
          }}
          onAdd={handleAddCategory}
        />
      )}

      {/* Add Dish Modal with defaultCategory preselected */}
      {isAdmin && isAddOpen && (
        <AddDishModal
          isOpen={isAddOpen}
          branchId={selectedBranchForModal || (!isAllBranchesMode && selectedBranch !== 'ALL' ? selectedBranch : null)}
          defaultCategory={
            comboMode
              ? 'Combo Offer'
              : (selectedBranchForModal && branchSelectedCategory[selectedBranchForModal] && branchSelectedCategory[selectedBranchForModal] !== 'ALL')
                ? (categoriesList.find(c => String(c.id) === String(branchSelectedCategory[selectedBranchForModal]) || c.name === branchSelectedCategory[selectedBranchForModal])?.name || '')
                : (selectedCategoryObjs.length === 1 ? selectedCategoryObjs[0].name : '')
          }
          onClose={() => {
            setIsAddOpen(false);
            setSelectedBranchForModal(null);
          }}
          onAdd={handleAddDish}
        />
      )}

      {/* Edit Dish Modal */}
      {isAdmin && editingDish && (
        <EditDishModal
          isOpen={!!editingDish}
          dish={editingDish}
          onClose={() => setEditingDish(null)}
          onSave={handleEditDish}
        />
      )}

      {/* Rename / Edit Category Modal */}
      {isAdmin && isRenameOpen && (
        <RenameCategoryModal
          isOpen={isRenameOpen}
          currentCategoryName={targetCategoryToRename?.name || currentCategoryName}
          currentCategoryDescription={targetCategoryToRename?.description || currentCategoryObj?.description || ''}
          currentCategoryActive={(targetCategoryToRename || currentCategoryObj)?.status !== 'Inactive'}
          currentTimingEnabled={Boolean((targetCategoryToRename || currentCategoryObj)?.timing_enabled)}
          currentAvailableFrom={(targetCategoryToRename || currentCategoryObj)?.available_from || ''}
          currentAvailableTo={(targetCategoryToRename || currentCategoryObj)?.available_to || ''}
          onClose={() => {
            setIsRenameOpen(false);
            setTargetCategoryToRename(null);
          }}
          onSave={handleRenameCategory}
        />
      )}

      {/* Delete Category Confirmation Modal */}
      {isAdmin && deletingCategory && (
        <ConfirmModal
          isOpen={!!deletingCategory}
          title="Delete Category"
          message={categoryDeleteError || `Delete category "${deletingCategory.name}"? A category that still has dishes cannot be deleted; delete or move its dishes first.`}
          confirmText="Delete Category"
          loading={categoryDeleteBusy}
          onConfirm={handleDeleteCategoryConfirm}
          onClose={() => { if (!categoryDeleteBusy) { setDeletingCategory(null); setCategoryDeleteError(''); } }}
        />
      )}

      {/* Delete Dish Confirmation */}
      {isAdmin && deletingDishId && (
        <ConfirmModal
          isOpen={!!deletingDishId}
          title="Delete Dish"
          message={dishDeleteError || `Delete "${(dishes.find((d) => d.id === deletingDishId) || {}).name || 'this dish'}"? It is removed from the menu with its stock record. Past orders and bills keep the dish name and price.`}
          confirmText="Delete Dish"
          loading={dishDeleteBusy}
          onConfirm={handleDeleteConfirm}
          onClose={() => { if (!dishDeleteBusy) { setDeletingDishId(null); setDishDeleteError(''); } }}
        />
      )}
    </AdminLayout>
  );
};
export default MenuEditor;
