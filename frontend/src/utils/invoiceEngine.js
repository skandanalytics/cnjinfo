import { formatOrderDisplayNumber, combineBillItems, sanitizeCustomizationText } from './orderNumber';
import { cleanDisplayPhone } from './phoneUtils';

/**
 * Normalizes payment method name for invoice display
 */
export function formatPaymentMethodName(order) {
  if (!order) return 'Cash';
  const isSelfService = order.order_type === 'SELF_SERVICE' ||
    order.orderType === 'Self Service' ||
    String(order.table || '').toLowerCase() === 'self service';
  if (isSelfService) return 'Counter';

  const rawPm = String(
    order.paymentMethodName ||
    order.payment_method_display ||
    order.payment_method ||
    order.paymentMethod ||
    'COUNTER'
  ).toUpperCase();

  if (rawPm.includes('UPI')) return 'UPI';
  if (rawPm.includes('CARD') || rawPm.includes('CREDIT') || rawPm.includes('DEBIT')) return 'Card';
  if (rawPm.includes('CASH') || rawPm.includes('COD')) return 'Cash';
  if (rawPm.includes('COUNTER')) return 'Pay at Counter';
  return rawPm;
}

/**
 * Normalizes invoice data from order & optional previewData into a single authoritative object
 */
export function getInvoiceData(order, previewData = null) {
  if (!order) return null;
  const baseOrder = order || {};
  const activeSource = previewData ? {
    ...baseOrder,
    ...previewData,
    items: previewData.items || baseOrder.items || [],
    combined_items: previewData.items || baseOrder.combined_items || [],
    subtotal: previewData.items_subtotal ?? baseOrder.subtotal ?? baseOrder.items_subtotal ?? 0,
    dish_discount_total: previewData.dish_discount_total ?? baseOrder.dish_discount_total ?? 0,
    coupon_discount_total: previewData.coupon_discount_total ?? baseOrder.coupon_discount_total ?? 0,
    customization_total: previewData.customization_total ?? baseOrder.customization_total ?? 0,
    takeaway_charge: previewData.takeaway_charge ?? baseOrder.takeaway_charge ?? 0,
    gst_amount: previewData.gst_amount ?? baseOrder.gst_amount ?? 0,
    service_charge_amount: previewData.service_charge_amount ?? baseOrder.service_charge_amount ?? 0,
    round_off: previewData.round_off ?? baseOrder.round_off ?? 0,
    total: previewData.total_amount ?? baseOrder.total ?? baseOrder.total_amount ?? 0,
    total_amount: previewData.total_amount ?? baseOrder.total_amount ?? baseOrder.total ?? 0,
  } : baseOrder;

  const isSelfService = activeSource.order_type === 'SELF_SERVICE' ||
    activeSource.orderType === 'Self Service' ||
    String(activeSource.table || '').toLowerCase() === 'self service';

  const isTakeaway = !isSelfService && (
    activeSource.order_type === 'TAKEAWAY' ||
    activeSource.orderType === 'Takeaway' ||
    String(activeSource.table || '').toLowerCase() === 'takeaway'
  );

  const rawTable = (isTakeaway || isSelfService) ? null : (
    (typeof activeSource.table === 'object' && activeSource.table !== null ? (activeSource.table.label || activeSource.table.table_number || activeSource.table.number) : null)
    || activeSource.table_label
    || activeSource.table_number
    || (typeof baseOrder.table === 'object' && baseOrder.table !== null ? (baseOrder.table.label || baseOrder.table.table_number || baseOrder.table.number) : null)
    || baseOrder.table_label
    || baseOrder.table_number
    || (typeof activeSource.table === 'string' ? activeSource.table : null)
    || baseOrder.tableNumber
    || null
  );

  const displayTable = isSelfService ? 'Self Service' : isTakeaway ? 'Takeaway' : (rawTable ? `Table ${rawTable}` : 'Dine-In');

  const orderNo = formatOrderDisplayNumber(activeSource, activeSource.id || '');
  const cleanRawInv = String(activeSource.invoice_number || '').replace(/^(Invoice\s*#?|INV-?|#)/i, '').trim();
  const invoiceNo = cleanRawInv ? cleanRawInv : (orderNo || '1');

  const restaurantName = activeSource.restaurantName || activeSource.restaurant_name || 'Foodie';
  const branchName = activeSource.branchName || activeSource.branch_name || (typeof activeSource.branch === 'object' ? activeSource.branch?.name : '') || 'KB Headquarters';
  const branchAddress = activeSource.branchAddress || (typeof activeSource.branch === 'object' ? activeSource.branch?.address : '') || '123 Food Street, Tech Park';
  const branchPhone = activeSource.branchPhone || (typeof activeSource.branch === 'object' ? activeSource.branch?.phone : '') || '+91 98765 43210';
  const branchGst = activeSource.branchGst || activeSource.gst_number || (typeof activeSource.branch === 'object' ? activeSource.branch?.gst_number : '') || '29ABCDE1234F1Z5';

  const rawDate = [activeSource.date, activeSource.time].filter(Boolean).join(' ') ||
    (activeSource.placed_at || (activeSource.created_at ? new Date(activeSource.created_at).toLocaleString('en-IN') : new Date().toLocaleString('en-IN')));

  const customerName = activeSource.customerName || activeSource.customer_name || (typeof activeSource.customer === 'object' ? activeSource.customer?.name : '') || 'Guest Customer';
  const rawCustomerPhone = activeSource.customerPhone || activeSource.customer_phone || (typeof activeSource.customer === 'object' ? activeSource.customer?.phone : '') || '';
  const cleanDigitsPhone = String(rawCustomerPhone).replace(/\D/g, '');
  const customerPhone = cleanDisplayPhone(rawCustomerPhone);

  const rawItems = combineBillItems(
    (activeSource.combined_items && activeSource.combined_items.length > 0)
      ? activeSource.combined_items
      : (activeSource.items || [])
  );

  const items = rawItems.map((item, index) => {
    const qty = parseInt(item.quantity || item.qty || 1, 10) || 1;
    const price = Number(item.price != null ? item.price : item.unit_price || 0);
    const amount = Number(item.line_total != null ? item.line_total : price * qty);
    const name = item.name || item.food_name || 'Dish Item';
    const instructions = sanitizeCustomizationText(item.special_instructions || item.instructions || '');
    const customizations = Array.isArray(item.customizations) ? item.customizations.map(c => {
      const raw = typeof c === 'string' ? c : (c?.name || c?.title || '');
      return sanitizeCustomizationText(raw);
    }).filter(Boolean) : [];

    return {
      id: item.id || index + 1,
      index: index + 1,
      name,
      quantity: qty,
      unitPrice: price,
      amount,
      instructions,
      customizations,
    };
  });

  const subtotal = Number(activeSource.subtotal ?? activeSource.items_subtotal ?? items.reduce((s, i) => s + i.amount, 0));
  const dishDiscount = Number(activeSource.dish_discount_total || 0);
  const couponDiscount = Number(activeSource.coupon_discount_total ?? activeSource.couponDiscount ?? activeSource.discount_amount ?? activeSource.discount ?? 0);
  const totalDiscount = dishDiscount + couponDiscount;

  const couponCode = activeSource.coupon_code || activeSource.couponCode || activeSource.voucher || activeSource.voucherCode || previewData?.coupon_code || '';

  const takeawayCharge = Number(activeSource.takeaway_charge ?? activeSource.packingCharge ?? 0);
  const gstRate = Number(activeSource.gst_rate ?? 5);
  const gstAmount = Number(activeSource.gst_amount ?? activeSource.tax ?? 0);
  const serviceChargeRate = Number(activeSource.service_charge_rate ?? 0);
  const serviceChargeAmount = Number(activeSource.service_charge_amount ?? activeSource.serviceCharge ?? 0);
  const roundOff = Number(activeSource.round_off ?? activeSource.roundOff ?? 0);
  const grandTotal = Number(activeSource.total ?? activeSource.total_amount ?? 0);

  const isPaid = Boolean(
    isSelfService ||
    activeSource.is_paid ||
    activeSource.isPaid ||
    String(activeSource.payment_status || activeSource.paymentStatus || '').toUpperCase() === 'PAID' ||
    String(activeSource.payment_status || activeSource.paymentStatus || '').toUpperCase() === 'COUNTER_PAID' ||
    String(activeSource.status || '').toUpperCase() === 'SETTLED' ||
    String(activeSource.status || '').toUpperCase() === 'COMPLETED'
  );

  const paymentMethod = formatPaymentMethodName(activeSource);
  const paymentStatus = isPaid ? 'PAID' : 'UNPAID';

  return {
    orderId: activeSource.id || orderNo,
    orderNumber: orderNo,
    invoiceNumber: invoiceNo,
    restaurantName,
    branchName,
    branchAddress,
    branchPhone,
    branchGst,
    date: rawDate,
    table: displayTable,
    customerName,
    customerPhone,
    cleanDigitsPhone,
    items,
    subtotal,
    dishDiscount,
    couponDiscount,
    totalDiscount,
    couponCode,
    takeawayCharge,
    gstRate,
    gstAmount,
    serviceChargeRate,
    serviceChargeAmount,
    roundOff,
    grandTotal,
    paymentMethod,
    paymentStatus,
    isPaid,
    isTakeaway,
    isSelfService,
  };
}

/**
 * Formats a currency amount into Indian Rupee string (₹XX.XX)
 */
export function formatInr(val) {
  const num = Number(val || 0);
  return `₹${num.toFixed(2)}`;
}

/**
 * Generates the clean WhatsApp invoice message exactly matching user specification
 */
export function generateWhatsAppBillText(order, previewData = null) {
  const inv = getInvoiceData(order, previewData);
  if (!inv) return '';

  const divider = '--------------------------------';
  const lines = [];

  lines.push('🧾 TAX INVOICE');
  lines.push(`${inv.restaurantName} - ${inv.branchName}`);
  if (inv.branchAddress) lines.push(inv.branchAddress);
  lines.push(`Phone: ${inv.branchPhone}`);
  lines.push(`Invoice: #${inv.invoiceNumber}`);
  lines.push(`Order: #${inv.orderNumber}`);
  lines.push(`Date: ${inv.date}`);
  lines.push(`Table: ${inv.table}`);
  lines.push(`Customer: ${inv.customerName}`);
  lines.push(divider);
  lines.push('Items:');

  inv.items.forEach((item, idx) => {
    lines.push(`${idx + 1}. ${item.name} x ${item.quantity} - ${formatInr(item.amount)}`);
  });

  lines.push(divider);
  lines.push(`Subtotal: ${formatInr(inv.subtotal)}`);

  if (inv.couponDiscount > 0 || inv.couponCode) {
    const couponLabel = inv.couponCode ? ` (${inv.couponCode})` : '';
    lines.push(`Discount${couponLabel}: -${formatInr(inv.couponDiscount)}`);
  } else if (inv.dishDiscount > 0) {
    lines.push(`Discount: -${formatInr(inv.dishDiscount)}`);
  }

  lines.push(`GST (${inv.gstRate}%): ${formatInr(inv.gstAmount)}`);
  lines.push(`Service Charge: ${formatInr(inv.serviceChargeAmount)}`);

  if (inv.takeawayCharge > 0) {
    lines.push(`Takeaway Charge: ${formatInr(inv.takeawayCharge)}`);
  }

  lines.push(divider);
  lines.push(`Grand Total: ${formatInr(inv.grandTotal)}`);
  lines.push(`Payment: ${inv.paymentMethod} (${inv.paymentStatus})`);
  lines.push(divider);
  lines.push('Thank you for dining with us!');
  lines.push('Visit Again!');

  return lines.join('\n');
}

/**
 * Checks whether an order has a valid customer mobile number (10+ digits)
 */
export function hasValidCustomerMobile(order) {
  const inv = getInvoiceData(order);
  return Boolean(inv?.cleanDigitsPhone && inv.cleanDigitsPhone.length >= 10);
}

/**
 * Validates customer phone and opens WhatsApp sharing URL
 */
export function shareBillViaWhatsApp(order, previewData = null) {
  const inv = getInvoiceData(order, previewData);
  if (!inv) return { success: false, reason: 'Invoice data not available' };

  let digits = inv.cleanDigitsPhone;
  if (!digits || digits.length < 10) {
    return { success: false, reason: 'Customer mobile number required.' };
  }

  // Normalize Indian mobile format to 91XXXXXXXXXX
  if (digits.length === 10) {
    digits = `91${digits}`;
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = `91${digits.slice(1)}`;
  } else if (digits.length === 12 && digits.startsWith('91')) {
    // Already valid
  }

  const text = generateWhatsAppBillText(order, previewData);
  const encodedText = encodeURIComponent(text);
  const url = `https://api.whatsapp.com/send?phone=${digits}&text=${encodedText}`;

  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  return { success: true, url };
}

/**
 * Generates thermal receipt HTML for 80mm or 58mm printer
 */
export function generateThermalReceiptHtml(order, { width = '80mm', isKot = false, previewData = null } = {}) {
  const inv = getInvoiceData(order, previewData);
  if (!inv) return '';

  const divider = '--------------------------------';
  const paperWidth = width === '58mm' ? '58mm' : '80mm';

  if (isKot) {
    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>KOT - #${inv.orderNumber}</title>
  <style>
    @page { size: ${paperWidth} auto; margin: 0; }
    body {
      font-family: 'Courier New', Courier, monospace;
      font-size: ${width === '58mm' ? '11px' : '13px'};
      width: ${paperWidth};
      margin: 0;
      padding: 8px;
      color: #000;
      background: #fff;
      line-height: 1.3;
    }
    .center { text-align: center; }
    .bold { font-weight: bold; }
    .divider { margin: 6px 0; border-top: 1px dashed #000; }
    .item-row { margin-bottom: 4px; }
    .addon { padding-left: 14px; font-size: 0.9em; font-style: italic; }
  </style>
</head>
<body>
  <div class="center bold" style="font-size: 1.2em;">KITCHEN ORDER TICKET (KOT)</div>
  <div class="divider"></div>
  <div><strong>Order:</strong> #${inv.orderNumber}</div>
  <div><strong>Table:</strong> ${inv.table}</div>
  <div><strong>Type:</strong> ${inv.isTakeaway ? 'Takeaway' : 'Dine In'}</div>
  <div><strong>Time:</strong> ${inv.date}</div>
  <div class="divider"></div>
  <div class="bold" style="margin-bottom: 4px;">Items:</div>
  ${inv.items.map((item, idx) => `
    <div class="item-row">
      <div class="bold">${idx + 1}. ${item.name} x ${item.quantity}</div>
      ${item.customizations.map(c => `<div class="addon">- ${c}</div>`).join('')}
      ${item.instructions ? `<div class="addon">- Instructions: ${item.instructions}</div>` : ''}
    </div>
  `).join('')}
  <div class="divider"></div>
  <div class="center" style="margin-top: 8px;">*** KITCHEN COPY ***</div>
</body>
</html>`;
  }

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Invoice - #${inv.invoiceNumber}</title>
  <style>
    @page { size: ${paperWidth} auto; margin: 0; }
    body {
      font-family: 'Courier New', Courier, monospace;
      font-size: ${width === '58mm' ? '11px' : '13px'};
      width: ${paperWidth};
      margin: 0;
      padding: 8px;
      color: #000;
      background: #fff;
      line-height: 1.3;
    }
    .center { text-align: center; }
    .right { text-align: right; }
    .bold { font-weight: bold; }
    .divider { margin: 6px 0; border-top: 1px dashed #000; }
    .row { display: flex; justify-content: space-between; }
    .item-row { margin-bottom: 4px; }
  </style>
</head>
<body>
  <div class="center bold" style="font-size: 1.3em;">${inv.restaurantName}</div>
  <div class="center">${inv.branchName}</div>
  ${inv.branchAddress ? `<div class="center" style="font-size: 0.9em;">${inv.branchAddress}</div>` : ''}
  <div class="center" style="font-size: 0.9em;">Phone: ${inv.branchPhone}</div>
  <div class="center" style="font-size: 0.9em;">GSTIN: ${inv.branchGst}</div>
  <div class="divider"></div>
  <div class="center bold">TAX INVOICE</div>
  <div class="row"><span>Invoice:</span><span class="bold">#${inv.invoiceNumber}</span></div>
  <div class="row"><span>Order:</span><span class="bold">#${inv.orderNumber}</span></div>
  <div class="row"><span>Date:</span><span>${inv.date}</span></div>
  <div class="row"><span>Table:</span><span>${inv.table}</span></div>
  <div class="row"><span>Customer:</span><span>${inv.customerName}</span></div>
  ${inv.customerPhone ? `<div class="row"><span>Phone:</span><span>${inv.customerPhone}</span></div>` : ''}
  <div class="divider"></div>
  <div class="row bold">
    <span>Item</span>
    <span>Amount</span>
  </div>
  <div class="divider"></div>
  ${inv.items.map((item, idx) => `
    <div class="item-row">
      <div class="row">
        <span>${idx + 1}. ${item.name} x ${item.quantity}</span>
        <span>${formatInr(item.amount)}</span>
      </div>
      ${item.customizations.length > 0 ? `<div style="font-size: 0.85em; padding-left: 10px;">(${item.customizations.join(', ')})</div>` : ''}
    </div>
  `).join('')}
  <div class="divider"></div>
  <div class="row"><span>Subtotal:</span><span>${formatInr(inv.subtotal)}</span></div>
  ${inv.couponDiscount > 0 ? `<div class="row"><span>Discount (${inv.couponCode || 'Promo'}):</span><span>-${formatInr(inv.couponDiscount)}</span></div>` : ''}
  ${inv.dishDiscount > 0 && inv.couponDiscount === 0 ? `<div class="row"><span>Discount:</span><span>-${formatInr(inv.dishDiscount)}</span></div>` : ''}
  <div class="row"><span>GST (${inv.gstRate}%):</span><span>${formatInr(inv.gstAmount)}</span></div>
  <div class="row"><span>Service Charge:</span><span>${formatInr(inv.serviceChargeAmount)}</span></div>
  ${inv.takeawayCharge > 0 ? `<div class="row"><span>Takeaway Charge:</span><span>${formatInr(inv.takeawayCharge)}</span></div>` : ''}
  ${inv.roundOff !== 0 ? `<div class="row"><span>Round Off:</span><span>${formatInr(inv.roundOff)}</span></div>` : ''}
  <div class="divider"></div>
  <div class="row bold" style="font-size: 1.15em;">
    <span>Grand Total:</span>
    <span>${formatInr(inv.grandTotal)}</span>
  </div>
  <div class="row"><span>Payment:</span><span class="bold">${inv.paymentMethod} (${inv.paymentStatus})</span></div>
  <div class="divider"></div>
  <div class="center bold">Thank you for dining with us!</div>
  <div class="center">Visit Again!</div>
</body>
</html>`;
}

/**
 * Triggers thermal receipt print via invisible iframe
 */
export function printThermalReceipt(order, { width = '80mm', isKot = false, previewData = null } = {}) {
  const html = generateThermalReceiptHtml(order, { width, isKot, previewData });
  if (!html) return;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow.document;
  doc.open();
  doc.write(html);
  doc.close();

  iframe.contentWindow.focus();
  setTimeout(() => {
    iframe.contentWindow.print();
    setTimeout(() => {
      iframe.remove();
    }, 1000);
  }, 250);
}

export default {
  getInvoiceData,
  formatInr,
  generateWhatsAppBillText,
  shareBillViaWhatsApp,
  generateThermalReceiptHtml,
  printThermalReceipt,
};
