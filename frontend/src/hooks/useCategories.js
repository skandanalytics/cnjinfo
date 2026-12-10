import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { menuService } from '../services/menuService';
import { productService } from '../services/productService';
import { getFrontendCategoryName, normalizeCategoryName } from '../utils/categoryUtils';
import { isDiscountProduct, isPopularProduct } from '../utils/filters';

/**
 * Custom hook to dynamically fetch and synchronize categories between Admin and Customer.
 * Derives unique categories from both restaurant menus and products without duplicate initial fetches.
 */
export const useCategories = (passedProducts = null) => {
  const [menusList, setMenusList] = useState([]);
  const [fetchedDishes, setFetchedDishes] = useState([]);
  const [loading, setLoading] = useState(true);
  const usesPassedProducts = passedProducts !== null;
  const usesPassedRef = useRef(usesPassedProducts);
  usesPassedRef.current = usesPassedProducts;

  const fetchCategories = useCallback(async () => {
    try {
      const [menusData, dishesData] = await Promise.all([
        menuService.getMenus(),
        usesPassedRef.current ? Promise.resolve(null) : productService.getProducts(),
      ]);

      let nextMenus = Array.isArray(menusData) && menusData.length > 0 ? menusData : [];
      if (nextMenus.length === 0) {
        try {
          const custCats = await productService.getCustomerCategories();
          if (Array.isArray(custCats) && custCats.length > 0) nextMenus = custCats;
        } catch (e) {}
      }
      setMenusList(nextMenus);
      if (!usesPassedRef.current) {
        setFetchedDishes(Array.isArray(dishesData) ? dishesData : []);
      }
    } catch (e) {
      console.error("Error fetching categories in useCategories hook:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  const { categories, categoryNames } = useMemo(() => {
    const map = new Map();

    let savedDesc = {};
    try {
      savedDesc = JSON.parse(localStorage.getItem('foodie_category_descriptions') || '{}');
    } catch (e) {}

    // 1. Add categories configured in restaurant menus
    (menusList || []).forEach(m => {
      if (!m || !m.name) return;
      const feName = getFrontendCategoryName(m.name);
      const norm = normalizeCategoryName(feName);
      const desc = m.description || savedDesc[m.id] || savedDesc[String(m.id)] || savedDesc[normalizeCategoryName(m.name)] || savedDesc[norm] || '';
      if (!map.has(norm)) {
        map.set(norm, { id: m.id, name: feName, originalName: m.name, description: desc });
      } else {
        const item = map.get(norm);
        if (!item.description && desc) item.description = desc;
      }
    });

    // 2. Add categories present on active dishes
    const dishesToUse = (usesPassedProducts ? passedProducts : fetchedDishes) || [];
    dishesToUse.forEach(d => {
      if (!d || !d.category) return;
      const cat = d.category;
      const feName = getFrontendCategoryName(cat);
      const norm = normalizeCategoryName(feName);
      if (!map.has(norm)) {
        const desc = savedDesc[norm] || savedDesc[normalizeCategoryName(cat)] || '';
        map.set(norm, { id: norm, name: feName, originalName: cat, description: desc });
      }
    });

    const uniqueList = Array.from(map.values());

    const hasPopular = dishesToUse.some(d => isPopularProduct(d));
    const hasDiscount = dishesToUse.some(d => isDiscountProduct(d));

    const names = ['All'];
    if (hasPopular) names.push('Popular');
    if (hasDiscount) names.push('Discount');
    uniqueList.forEach(c => {
      if (!names.includes(c.name)) {
        names.push(c.name);
      }
    });

    return { categories: uniqueList, categoryNames: names };
  }, [menusList, usesPassedProducts, passedProducts, fetchedDishes]);

  useEffect(() => {
    fetchCategories();

    const handleUpdate = () => {
      fetchCategories();
    };
    const handleStorage = (event) => {
      const key = event?.key || '';
      if (
        key === 'foodie_data_sync' ||
        key === 'foodie_inventory_sync_trigger' ||
        key.startsWith('foodie_dish') ||
        key.startsWith('foodie_categor') ||
        key.startsWith('foodie_offer')
      ) {
        fetchCategories();
      }
    };

    window.addEventListener('foodie_categories_updated', handleUpdate);
    window.addEventListener('foodie_products_updated', handleUpdate);
    window.addEventListener('foodie_inventory_updated', handleUpdate);
    window.addEventListener('storage', handleStorage);

    return () => {
      window.removeEventListener('foodie_categories_updated', handleUpdate);
      window.removeEventListener('foodie_products_updated', handleUpdate);
      window.removeEventListener('foodie_inventory_updated', handleUpdate);
      window.removeEventListener('storage', handleStorage);
    };
  }, [fetchCategories]);

  return {
    categories,
    categoryNames,
    loading,
    refetch: fetchCategories
  };
};

export default useCategories;
