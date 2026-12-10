/**
 * Authoritative format helper for displaying order numbers.
 * Resolves logical display numbers (e.g. 77, 77.1, 77.2, 77.4) consistently
 * across customer, admin, employee, kitchen, POS, and bill components.
 */
export function stripFdPrefix(value) {
  const s = String(value ?? '').trim();
  if (!s) return '';
  const match = s.match(/^#?FD0*(\d+(?:[.-]\d+)?)$/i);
  if (match) return match[1];
  return s.replace(/^#/, '');
}

export function formatOrderDisplayNumber(order, fallbackId = '') {
  if (!order) return stripFdPrefix(fallbackId);
  if (typeof order === 'string' || typeof order === 'number') {
    return stripFdPrefix(order);
  }
  let displayNo =
    order.serialNumber ||
    order.serial_order_number ||
    order.serial_number ||
    order.display_order_number ||
    order.display_number ||
    (order.parent_order_id && Number(order.continuation_index) > 0 ? `${order.parent_order_id}-${order.continuation_index}` : null) ||
    order.orderNumber ||
    order.order_number ||
    order.id ||
    order.orderId ||
    order.order_id ||
    fallbackId ||
    '';
  let str = stripFdPrefix(displayNo);
  if (str.includes('-') && (order.parent_order_id || Number(order.continuation_index) > 0 || order.isSubOrder)) {
    str = str.replace('-', '.');
  }
  return str;
}

/**
 * Combines identical order line items across parent orders and suborders for billing / invoices.
 * Combines ONLY when dish, pricing, and all customizations / extra ingredients are identical.
 * Keeps differing customizations/variants as separate line items.
 * Removes order IDs from individual line items so Order ID appears only once at the top.
 */
export function combineBillItems(items = []) {
  if (!Array.isArray(items) || items.length === 0) return [];

  const grouped = new Map();

  items.forEach((item) => {
    if (!item) return;
    const name = String(item.name || item.food_name || 'Dish').trim();
    const unitPrice = Number(item.price != null ? item.price : item.unit_price || 0);

    // Canonical representation of customizations/extras
    const rawOptions = item.customizations || item.options || item.extraIngredients || [];
    const normalizedOptions = (Array.isArray(rawOptions) ? rawOptions : [])
      .map((opt) => {
        if (!opt) return null;
        if (typeof opt === 'string') return opt.trim().toLowerCase();
        const optName = String(opt.name || opt.title || '').trim().toLowerCase();
        const optPrice = Number(opt.extra_price ?? opt.price ?? 0);
        return `${optName}:${optPrice}`;
      })
      .filter(Boolean)
      .sort()
      .join('|');

    const instructions = String(item.special_instructions || item.specialInstructions || item.instructions || '').trim().toLowerCase();
    const groupKey = `${name}___${unitPrice}___${normalizedOptions}___${instructions}`;

    const qty = parseInt(item.quantity, 10) || 1;
    const itemTotal = Number(item.line_total || item.lineTotal || (unitPrice * qty));

    if (grouped.has(groupKey)) {
      const existing = grouped.get(groupKey);
      existing.quantity += qty;
      existing.line_total = Number(existing.line_total || 0) + itemTotal;
      existing.totalPrice = existing.line_total;
      existing.lineTotal = existing.line_total;
    } else {
      grouped.set(groupKey, {
        ...item,
        name,
        quantity: qty,
        unit_price: unitPrice,
        price: unitPrice,
        line_total: itemTotal,
        totalPrice: itemTotal,
        lineTotal: itemTotal,
        // Order ID is displayed once at the top of the invoice; never beside individual items
        order_display_number: null,
      });
    }
  });

  return Array.from(grouped.values());
}

/**
 * Sanitizes customization instructions and notes to strip placeholder or corrupted strings.
 * Filters out "hhhh", "null", "undefined", "[object Object]", keyboard mashing, etc.
 */
export function sanitizeCustomizationText(text) {
  if (!text || typeof text !== 'string') return '';
  const trimmed = text.trim();
  if (!trimmed) return '';
  if (/^(null|undefined|\[object\s+Object\]|none|n\/a)$/i.test(trimmed)) return '';
  // Check for repeated single character like "hhhh", "aaaa", "xxxx"
  if (/^([a-zA-Z])\1{3,}$/i.test(trimmed)) return '';
  // Check for common test strings/mashing
  if (/asdf|qwer|zxcv|hjkl|test|placeholder/i.test(trimmed)) return '';
  return trimmed;
}

/**
 * Consolidates customer orders belonging to the same dining session
 * (parent order + continuation orders like #25, #25-1, #25-2)
 * into a single unified session card/record.
 *
 * Sorts with active uncompleted orders (PENDING, PREPARING, READY, SERVING)
 * first (newest to oldest), followed by completed orders (newest to oldest).
 */
export function consolidateCustomerOrders(rawList) {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];

  const groups = new Map();

  for (const ord of rawList) {
    if (!ord) continue;
    const rootId = String(
      ord.parent_order_id ||
      (typeof ord.parent_order === 'object' ? ord.parent_order?.id : ord.parent_order) ||
      ord.id
    );
    if (!groups.has(rootId)) {
      groups.set(rootId, []);
    }
    groups.get(rootId).push(ord);
  }

  const result = [];
  for (const [rootId, group] of groups.entries()) {
    group.sort((a, b) => {
      const idxA = Number(a.continuation_index || 0);
      const idxB = Number(b.continuation_index || 0);
      if (idxA !== idxB) return idxA - idxB;
      return Number(a.id || 0) - Number(b.id || 0);
    });

    const rootOrd = group.find((o) => !o.parent_order_id && !o.parent_order) || group[0];
    const latestOrd = group[group.length - 1];

    const combinedItems = [];
    let grandTotal = 0;
    let anyCompleted = false;
    let allPaid = true;

    for (const o of group) {
      const items = Array.isArray(o.items) ? o.items : [];
      combinedItems.push(...items);
      const totalNum = Number(o.total || o.total_amount || 0);
      grandTotal += totalNum;
      const st = String(o.backendStatus || o.status || '').toUpperCase();
      if (['COMPLETED', 'DELIVERED', 'DONE', 'SETTLED'].includes(st)) {
        anyCompleted = true;
      }
      const paySt = String(o.payment_status || o.paymentStatus || '').toUpperCase();
      if (paySt !== 'PAID') {
        allPaid = false;
      }
    }

    const effectiveItems =
      rootOrd.combined_items && rootOrd.combined_items.length > 0
        ? rootOrd.combined_items
        : combinedItems;

    const effectiveTotal =
      rootOrd.combined_total && Number(rootOrd.combined_total) > 0
        ? Number(rootOrd.combined_total)
        : grandTotal > 0
        ? grandTotal
        : rootOrd.total;

    const effectiveStatus = anyCompleted ? 'Completed' : (latestOrd.status || rootOrd.status);
    const effectiveBackendStatus = anyCompleted ? 'COMPLETED' : (latestOrd.backendStatus || rootOrd.backendStatus || latestOrd.status);
    const effectiveDisplayNo = formatOrderDisplayNumber(rootOrd, rootId);

    result.push({
      ...rootOrd,
      id: Number(rootId) || rootId,
      backendNumericId: Number(rootId) || rootId,
      parent_order_id: null,
      display_order_number: effectiveDisplayNo,
      display_number: effectiveDisplayNo,
      displayOrderNumber: effectiveDisplayNo,
      status: effectiveStatus,
      backendStatus: effectiveBackendStatus,
      items: effectiveItems,
      total: effectiveTotal,
      total_amount: String(effectiveTotal),
      payment_status: allPaid ? 'PAID' : 'UNPAID',
      paymentStatus: allPaid ? 'PAID' : 'UNPAID',
      is_paid: allPaid,
      has_continuations: group.length > 1,
      continuations_count: group.length - 1,
      all_session_order_ids: group.map((o) => o.id),
      created_at: rootOrd.created_at || latestOrd.created_at,
      placedAt: rootOrd.placedAt || latestOrd.placedAt,
      rawCreatedAt: rootOrd.rawCreatedAt || latestOrd.rawCreatedAt,
    });
  }

  // Priority Sorting:
  // 1. Uncompleted Active Orders (PENDING, PREPARING, READY, SERVED) always first
  // 2. Completed / Paid orders after active orders
  // 3. Within each bucket, newest first
  result.sort((a, b) => {
    const isLiveA = !['COMPLETED', 'DELIVERED', 'DONE', 'SETTLED', 'CANCELLED', 'REJECTED'].includes(
      String(a.backendStatus || a.status || '').toUpperCase()
    );
    const isLiveB = !['COMPLETED', 'DELIVERED', 'DONE', 'SETTLED', 'CANCELLED', 'REJECTED'].includes(
      String(b.backendStatus || b.status || '').toUpperCase()
    );
    if (isLiveA && !isLiveB) return -1;
    if (!isLiveA && isLiveB) return 1;

    const timeA = Number(a.placedAt || a.rawCreatedAt) || (a.created_at ? new Date(a.created_at).getTime() : 0) || 0;
    const timeB = Number(b.placedAt || b.rawCreatedAt) || (b.created_at ? new Date(b.created_at).getTime() : 0) || 0;
    if (timeA && timeB && timeA !== timeB) return timeB - timeA;
    const idA = parseInt(String(a.backendNumericId || a.id).replace(/\D/g, ''), 10) || 0;
    const idB = parseInt(String(b.backendNumericId || b.id).replace(/\D/g, ''), 10) || 0;
    return idB - idA;
  });

  return result;
}

/**
 * Returns customer orders (both parents and child sub-orders) without duplicate parent entries,
 * ordered chronologically by session (newest session first, with each parent followed by its sub-orders 3, 3.1, 3.2).
 */
export function sortCustomerOrdersWithSuborders(rawList) {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];

  const seenIds = new Set();
  const deduped = [];
  for (const ord of rawList) {
    if (!ord || ord.id == null) continue;
    const key = String(ord.id);
    if (seenIds.has(key)) continue;
    seenIds.add(key);
    deduped.push(ord);
  }

  const rootOrderMap = new Map();
  for (const ord of deduped) {
    const isChild = Boolean(ord.parent_order_id || ord.parent_order);
    if (!isChild) {
      rootOrderMap.set(String(ord.id), ord);
    }
  }

  const rootKeyOf = (ord) => String(
    ord.parent_order_id ||
    (typeof ord.parent_order === 'object' ? ord.parent_order?.id : ord.parent_order) ||
    ord.id
  );

  deduped.sort((a, b) => {
    const rootKeyA = rootKeyOf(a);
    const rootKeyB = rootKeyOf(b);
    if (rootKeyA !== rootKeyB) {
      const rootA = rootOrderMap.get(rootKeyA) || a;
      const rootB = rootOrderMap.get(rootKeyB) || b;
      const timeA = Number(rootA.placedAt || rootA.rawCreatedAt) || (rootA.created_at ? new Date(rootA.created_at).getTime() : 0) || 0;
      const timeB = Number(rootB.placedAt || rootB.rawCreatedAt) || (rootB.created_at ? new Date(rootB.created_at).getTime() : 0) || 0;
      if (timeA && timeB && timeA !== timeB) return timeB - timeA;
      return (Number(rootB.id) || 0) - (Number(rootA.id) || 0);
    }
    const idxA = Number(a.continuation_index || 0);
    const idxB = Number(b.continuation_index || 0);
    if (idxA !== idxB) return idxA - idxB;
    return (Number(a.id) || 0) - (Number(b.id) || 0);
  });

  return deduped;
}

export default formatOrderDisplayNumber;
