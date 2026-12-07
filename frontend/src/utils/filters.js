import { getProductSellingPrice } from './pricing';
import { normalizeCategoryName } from './categoryUtils';
import { getSearchRelevanceRank } from './searchUtils';

export const normalizeFoodType = (type) => {
  if (!type) return 'veg';
  const clean = String(type).trim().toLowerCase().replace(/[\s_-]/g, '');
  if (clean === 'nonveg' || clean === 'nonvegetarian') return 'non-veg';
  if (clean === 'vegan') return 'vegan';
  return 'veg';
};

export const isDishOutOfStock = (dish) => {
  if (!dish) return false;
  if (dish.is_sold_out === true || dish.isSoldOut === true) return true;
  if (dish.is_orderable === false || dish.is_available === false) return true;
  const status = String(dish.status || dish.stock_status || '');
  if (status === 'Out of Stock' || status === 'OUT_OF_STOCK') return true;
  if (dish.stock === undefined || dish.stock === null || dish.stock === '') return false;
  const n = Number(dish.stock);
  return Number.isFinite(n) && n <= 0;
};

export const dishStockLimit = (dish) => {
  if (dish && typeof dish.stock === 'number' && Number.isFinite(dish.stock) && dish.stock >= 0) {
    return dish.stock;
  }
  return 99;
};


// Helper to calculate effective discount percentage
export const getEffectiveDiscountPercent = (item) => {
  if (!item) return 0;
  const explicitPct = parseFloat(item.discountPercent || item.discount_percent || item.offer_percentage || item.discount || 0);
  if (!isNaN(explicitPct) && explicitPct > 0) {
    return explicitPct;
  }
  const originalPrice = parseFloat(item.originalPrice || item.price || 0);
  const discPrice = parseFloat(item.discountPrice || item.discount_price || 0);
  if (originalPrice > 0 && discPrice > 0 && discPrice < originalPrice) {
    return ((originalPrice - discPrice) / originalPrice) * 100;
  }
  const sellingPrice = getProductSellingPrice(item);
  if (originalPrice > 0 && sellingPrice < originalPrice) {
    return ((originalPrice - sellingPrice) / originalPrice) * 100;
  }
  return 0;
};

// Helper to identify if product has a discount
export const isDiscountProduct = (item) => {
  if (!item) return false;
  const baseOriginalPrice = parseFloat(item.originalPrice || item.price || 0);
  const discPct = parseFloat(item.discountPercent || item.discount_percent || item.offer_percentage || item.discount || 0);
  const discPriceProp = parseFloat(item.discountPrice || item.discount_price || 0);

  return Boolean(
    item.hasDiscount ||
    (discPct > 0 && discPct < 100) ||
    (discPriceProp > 0 && discPriceProp < baseOriginalPrice)
  );
};

// Helper to identify if product is in the admin dashboard's top selling list or marked popular
export const isPopularProduct = (item) => {
  if (!item) return false;
  if (item.isTopSelling !== undefined) {
    return Boolean(item.isTopSelling);
  }
  let topIds = [];
  try {
    topIds = JSON.parse(localStorage.getItem('foodie_top_selling_ids') || '[]');
  } catch (e) {}

  if (topIds.length > 0) {
    return topIds.includes(Number(item.id));
  }

  try {
    const counts = JSON.parse(localStorage.getItem('foodie_top_selling_dish_counts') || '{}');
    const keysWithOrders = Object.keys(counts).filter(id => (counts[id] || 0) > 0);
    if (keysWithOrders.length > 0) {
      const sortedIds = keysWithOrders
        .sort((a, b) => counts[b] - counts[a])
        .slice(0, 5)
        .map(id => parseInt(id));
      return sortedIds.includes(Number(item.id));
    }
  } catch (e) {}

  return Boolean(item.popular || item.isPopular);
};

export const filterAndSortProducts = (products, options = {}) => {
  if (!Array.isArray(products)) return [];

  const {
    category = 'All',
    categories = [],
    selectedCategories = [],
    search = '',
    sortBy = 'DEFAULT',
    selectedFoodTypes = []
  } = options;

  // Trim search term and convert to lowercase
  const searchTerm = (search || '').trim().toLowerCase();

  // Consolidate active categories list
  const activeCategories = Array.isArray(categories) && categories.length > 0
    ? categories
    : (Array.isArray(selectedCategories) && selectedCategories.length > 0
      ? selectedCategories
      : [category]);

  const isCategoryMatch = (p, cat) => {
    if (!cat || cat === 'All') return true;
    if (cat === 'Popular') return isPopularProduct(p);
    if (cat === 'Discount' || cat === 'Discounts' || cat === 'Offers') return isDiscountProduct(p);
    return normalizeCategoryName(p.category) === normalizeCategoryName(cat);
  };

  // 1. Filter by Search, Category, and Food Type
  let result = products.filter((p) => {
    if (!p) return false;

    // Search strictly against dish name only (case-insensitive, trimmed, partial match)
    const nameStr = String(p.name || '').toLowerCase();
    const matchesSearch = !searchTerm || nameStr.includes(searchTerm);

    // Category Filter (OR logic across selected categories)
    const matchesCategory =
      activeCategories.length === 0 ||
      activeCategories.includes('All') ||
      activeCategories.some((cat) => isCategoryMatch(p, cat));

    // Food Type Filter (Veg / Non-Veg / Vegan)
    const rawType = p.foodType ?? p.type ?? p.food_type ?? (p.is_veg === false || p.is_veg === 'false' ? 'non-veg' : 'veg');
    const productFoodType = normalizeFoodType(rawType);
    const matchesFoodType =
      !selectedFoodTypes ||
      selectedFoodTypes.length === 0 ||
      selectedFoodTypes.some((ft) => normalizeFoodType(ft) === productFoodType);

    return matchesSearch && matchesCategory && matchesFoodType;
  });

  // 2. Apply sorting/filtering dropdown logic
  switch (sortBy) {
    case 'PRICE_LOW_HIGH':
      result = [...result].sort((a, b) => getProductSellingPrice(a) - getProductSellingPrice(b));
      break;
    case 'PRICE_HIGH_LOW':
      result = [...result].sort((a, b) => getProductSellingPrice(b) - getProductSellingPrice(a));
      break;
    case 'DISCOUNT_50':
      result = result.filter((p) => Number(p.discountPercent) >= 50 || Number(p.discount) >= 50);
      break;
    case 'HIGHEST_DISCOUNT':
    case 'DISCOUNT_ANY':
      result = [...result].sort((a, b) => {
        const discA = getEffectiveDiscountPercent(a);
        const discB = getEffectiveDiscountPercent(b);
        if (Math.abs(discB - discA) > 0.001) {
          return discB - discA; // Highest discount first
        }
        return (Number(a.id) || 0) - (Number(b.id) || 0);
      });
      break;
    case 'BOGO':
      result = result.filter(
        (p) =>
          Boolean(p.isBogo || p.is_bogo) ||
          (p.tags && String(p.tags).toLowerCase().includes('bogo')) ||
          (p.name && String(p.name).toLowerCase().includes('bogo'))
      );
      break;
    case 'COMBO':
      result = result.filter(
        (p) =>
          Boolean(p.isCombo || p.is_combo) ||
          (p.category && String(p.category).toLowerCase().includes('combo')) ||
          (p.name && String(p.name).toLowerCase().includes('combo'))
      );
      break;
    case 'POPULAR':
      result = result.filter((p) => Boolean(p.popular || p.isPopular));
      break;
    case 'NEWEST':
      result = result.filter((p) => Boolean(p.isNew || p.is_new));
      break;
    case 'DEFAULT':
    default:
      if (searchTerm) {
        result = [...result].sort((a, b) => {
          const rankA = getSearchRelevanceRank(a, searchTerm) ?? 99;
          const rankB = getSearchRelevanceRank(b, searchTerm) ?? 99;
          return rankA - rankB;
        });
      } else if (activeCategories.includes('Popular')) {
        result = [...result].sort((a, b) => {
          const aCount = Number(a.orderCount || 0);
          const bCount = Number(b.orderCount || 0);
          return bCount - aCount;
        });
      }
      break;
  }

  const isOutOfStock = (p) => isDishOutOfStock(p);

  // Keep toggled-OFF dishes (is_sold_out) visible on Customer Menu so FoodCard renders them greyed out & unavailable;
  // only hide truly out-of-stock (0 stock) items if not toggled via Menu Availability.
  return result.filter((p) => (p.is_sold_out === true || p.isSoldOut === true) || !isOutOfStock(p));
};

export default filterAndSortProducts;
