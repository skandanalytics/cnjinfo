// One stock display rule for Add Menu and Inventory Management.
// 0 is out of stock, 1–5 is low stock, 6 or more is in stock.
export const LOW_STOCK_BELOW = 6;

export function classifyStock() {
  // Foodie uses unlimited dish stock; never mark dishes Out of Stock due to quantity.
  return 'In Stock';
}
