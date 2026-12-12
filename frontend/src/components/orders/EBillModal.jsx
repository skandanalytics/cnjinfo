import React, { useState, useEffect, useRef } from 'react';
import Modal from '../common/Modal';
import Button from '../common/Button';
import { FiDownload, FiPrinter } from 'react-icons/fi';
import { FaWhatsapp } from 'react-icons/fa';
import { shareBillViaWhatsApp, printThermalReceipt } from '../../utils/invoiceEngine';
import { isStaffScreen } from '../../services/staffClient';
import { formatOrderDisplayNumber, combineBillItems, sanitizeCustomizationText } from '../../utils/orderNumber';
import { cleanDisplayPhone } from '../../utils/phoneUtils';

const PAYMENT_STATUS_LABEL = {
  PAID: 'Paid',
  UNPAID: 'Unpaid',
  PENDING: 'Payment pending',
  FAILED: 'Payment failed',
  REFUNDED: 'Refunded',
};

const money = (value) => {
  const amount = Number(value || 0);
  const formatted = `₹${Math.abs(Number.isFinite(amount) ? amount : 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  return amount < 0 ? `-${formatted}` : formatted;
};

const discount = (value) => money(-Math.abs(Number(value || 0)));

const Row = ({ label, value, emphasis = false }) => (
  <div className={`d-flex justify-content-between gap-3 ${emphasis ? 'fw-bold text-danger' : ''}`} style={{ fontSize: emphasis ? '16px' : '12.5px' }}>
    <span className={emphasis ? '' : 'text-secondary'}>{label}</span>
    <span className="text-end">{value}</span>
  </div>
);

export const EBillModal = ({ isOpen, order, onClose, onProceedToBill }) => {
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [completingOrder, setCompletingOrder] = useState(false);
  const [finalizedSuccess, setFinalizedSuccess] = useState(false);
  const [previewData, setPreviewData] = useState(null);
  const autoPrintedRef = React.useRef(false);

  const printInvoice = () => {
    const source = document.getElementById('foodie-invoice-sheet');
    if (!source) return;
    const existing = document.getElementById('foodie-print-root');
    if (existing) existing.remove();
    const root = document.createElement('div');
    root.id = 'foodie-print-root';
    root.appendChild(source.cloneNode(true));
    document.body.appendChild(root);
    document.body.classList.add('foodie-printing');
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove('foodie-printing');
      root.remove();
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
  };

  useEffect(() => {
    let isMounted = true;
    if (!isOpen || !order) {
      setPreviewData(null);
      return;
    }
    const orderId = order.backendOrderId || order.id || order.order_id;
    if (!orderId) return;

    (async () => {
      try {
        const { isStaffScreen } = await import('../../services/staffClient');
        if (isStaffScreen()) {
          const { fetchBillPreview } = await import('../../services/adminApi');
          const preview = await fetchBillPreview(orderId);
          if (isMounted && preview) setPreviewData(preview);
        } else {
          const { fetchCustomerBillPreview } = await import('../../services/customerCheckout');
          const rootId = order.parent_order_id || (typeof order.parent_order === 'object' ? order.parent_order?.id : order.parent_order) || orderId;
          const preview = await fetchCustomerBillPreview(rootId);
          if (isMounted && preview) setPreviewData(preview);
        }
      } catch (err) {
        // Silently fall back to provided order data
        console.warn('EBillModal could not fetch authoritative bill preview:', err);
      }
    })();

    return () => { isMounted = false; };
  }, [order?.id, order?.backendOrderId, isOpen]);

  useEffect(() => {
    setFinalizedSuccess(false);
  }, [order?.id, isOpen]);

  useEffect(() => {
    if (isOpen && order && (order.autoPrint || previewData?.autoPrint) && !autoPrintedRef.current) {
      autoPrintedRef.current = true;
      const timer = setTimeout(() => {
        printInvoice();
      }, 400);
      return () => clearTimeout(timer);
    }
    if (!isOpen) {
      autoPrintedRef.current = false;
    }
  }, [isOpen, order?.id, order?.autoPrint, previewData?.autoPrint]);

  const baseOrder = order || {};
  const statusText = String(baseOrder.backendStatus || baseOrder.status || '');
  const isSelfService = baseOrder.order_type === 'SELF_SERVICE'
    || baseOrder.orderType === 'Self Service'
    || String(baseOrder.table || '').toLowerCase() === 'self service'
    || String(baseOrder.table_label || '').toLowerCase() === 'self service';
  const isTakeawayBase = !isSelfService && (
    baseOrder.order_type === 'TAKEAWAY'
    || baseOrder.orderType === 'Takeaway'
    || String(baseOrder.table || '').toLowerCase() === 'takeaway'
    || String(baseOrder.table_label || '').toLowerCase() === 'takeaway'
  );
  const isCompleted = ['COMPLETED', 'DELIVERED', 'DONE', 'SETTLED'].includes(statusText.toUpperCase());
  const isFinalized = isCompleted || finalizedSuccess || isSelfService || (isTakeawayBase && ['SERVING', 'SERVED'].includes(statusText.toUpperCase()));
  const isConfirmedPaid = Boolean(
    isSelfService ||
    baseOrder.is_paid ||
    baseOrder.isPaid ||
    String(baseOrder.payment_status || baseOrder.paymentStatus || '').toUpperCase() === 'PAID' ||
    String(baseOrder.payment_status || baseOrder.paymentStatus || '').toUpperCase() === 'COUNTER_PAID' ||
    String(baseOrder.status || '').toUpperCase() === 'SETTLED'
  );
  const paymentCode = isConfirmedPaid ? 'PAID' : String(baseOrder.payment_status || baseOrder.paymentStatus || 'UNPAID').toUpperCase();
  const paymentLabel = isSelfService ? 'Counter Paid' : (PAYMENT_STATUS_LABEL[paymentCode] || (paymentCode === 'PAID' ? 'Paid' : 'Unpaid'));
  const methodName = isSelfService ? 'Counter' : (baseOrder.paymentMethodName || (
    baseOrder.payment_method && !['UNPAID', 'PAID', 'PENDING', 'FAILED', 'REFUNDED', 'SUCCESS'].includes(String(baseOrder.payment_method).toUpperCase())
      ? baseOrder.payment_method
      : ''
  ));

  const handleDownloadPDF = async () => {
    if (!isFinalized || !order) return;
    setDownloadingPdf(true);
    try {
      const { downloadInvoice, isStaffScreen } = await import('../../services/adminApi');
      if (isStaffScreen()) {
        await downloadInvoice(order);
      } else {
        const { downloadCustomerInvoice } = await import('../../services/customerCheckout');
        await downloadCustomerInvoice(order);
      }
    } catch (e) {
      window.alert(e.message || 'The invoice could not be downloaded.');
    }
    setDownloadingPdf(false);
  };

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
    has_continuations: previewData.has_continuations ?? baseOrder.has_continuations,
    display_order_number: previewData.display_order_number || baseOrder.display_order_number || baseOrder.orderNumber,
  } : baseOrder;

  const isTakeaway = !isSelfService && (
    activeSource.order_type === 'TAKEAWAY'
    || activeSource.orderType === 'Takeaway'
    || String(activeSource.table || '').toLowerCase() === 'takeaway'
    || String(activeSource.table_label || '').toLowerCase() === 'takeaway'
  );

  // Resolve dining table display prioritizing activeSource/previewData then order
  const rawResolvedTable = (isTakeaway || isSelfService) ? null : (
    (typeof activeSource.table === 'object' && activeSource.table !== null ? (activeSource.table.label || activeSource.table.table_number || activeSource.table.number) : null)
    || activeSource.table_label
    || activeSource.table_number
    || (typeof baseOrder.table === 'object' && baseOrder.table !== null ? (baseOrder.table.label || baseOrder.table.table_number || baseOrder.table.number) : null)
    || baseOrder.table_label
    || baseOrder.table_number
    || (typeof activeSource.table === 'string' ? activeSource.table : null)
    || baseOrder.tableNumber
    || (typeof baseOrder.table === 'string' ? baseOrder.table : null)
    || null
  );
  const displayTable = typeof rawResolvedTable === 'object' && rawResolvedTable !== null
    ? (rawResolvedTable.label || rawResolvedTable.table_number || rawResolvedTable.number || null)
    : rawResolvedTable;
  const subtotal = Number(activeSource.subtotal ?? activeSource.items_subtotal ?? 0);
  const dishDiscount = Number(activeSource.dish_discount_total || 0);
  const couponDiscount = Number(activeSource.coupon_discount_total ?? activeSource.couponDiscount ?? activeSource.discount_amount ?? activeSource.discount ?? 0);
  const couponCode = activeSource.coupon_code || activeSource.couponCode || activeSource.voucher || activeSource.voucherCode || previewData?.coupon_code || order?.coupon_code || '';
  const addonTotal = Number(activeSource.customization_total ?? 0);
  const packingCharge = Number(activeSource.takeaway_charge ?? activeSource.packingCharge ?? 0);
  const tax = Number(activeSource.gst_amount ?? activeSource.tax ?? 0);
  const serviceCharge = Number(activeSource.service_charge_amount ?? activeSource.serviceCharge ?? 0);
  const roundOff = Number(activeSource.round_off ?? activeSource.roundOff ?? 0);
  const grandTotal = Number(activeSource.total ?? activeSource.total_amount ?? 0);
  const restaurantName = activeSource.branchName || activeSource.branch_name || (typeof activeSource.branch === 'object' ? activeSource.branch?.name : '') || 'Foodie';
  const addressParts = [
    activeSource.branchAddress || (typeof activeSource.branch === 'object' ? activeSource.branch?.address : ''),
    activeSource.branchCity || (typeof activeSource.branch === 'object' ? activeSource.branch?.city : '')
  ].filter(Boolean);
  const orderNo = formatOrderDisplayNumber(activeSource, activeSource.id || '');
  const cleanRawInv = String(activeSource.invoice_number || '').replace(/^(Invoice\s*#?|INV-?|#)/i, '').trim();
  const invoiceNo = cleanRawInv ? `INV-${cleanRawInv}` : (orderNo ? `INV-${orderNo}` : 'INV-1');
  const when = [activeSource.date, activeSource.time].filter(Boolean).join(' · ')
    || (activeSource.placed_at || (activeSource.created_at ? new Date(activeSource.created_at).toLocaleString('en-IN') : ''));
  const customerName = activeSource.customerName || activeSource.customer_name || '';
  const customerPhone = cleanDisplayPhone(activeSource.customerPhone || activeSource.customer_phone || '');
  const rawCustomerDigits = String(activeSource.customerPhone || activeSource.customer_phone || '').replace(/\D/g, '');
  const hasCustomerPhone = rawCustomerDigits.length >= 10;

  const handleProceedToBill = async () => {
    if (completingOrder || isFinalized) return;
    try {
      setCompletingOrder(true);
      if (onProceedToBill) {
        await onProceedToBill(order);
        setFinalizedSuccess(true);
        return;
      }

      const targetId = order.backendOrderId || order.id || order.order_id;
      if (!targetId) return;

      const { isStaffScreen } = await import('../../services/staffClient');
      if (isStaffScreen()) {
        const { proceedToBill } = await import('../../services/adminApi');
        await proceedToBill(targetId);
        setFinalizedSuccess(true);
        window.alert(`Order #${orderNo || targetId} marked as Completed.`);
        return;
      } else {
        const { proceedOrderToBill } = await import('../../services/customerCheckout');
        await proceedOrderToBill(targetId);
        setFinalizedSuccess(true);
        if (typeof window !== 'undefined') {
          window.location.href = `/customer/order-confirmation?order=${targetId}&proceedToBill=1`;
        }
        return;
      }
    } catch (err) {
      console.error('Could not complete order on Proceed to Bill:', err);
      const msg = err?.response?.data?.detail || err?.message || 'Could not complete order.';
      window.alert(msg);
      return;
    } finally {
      setCompletingOrder(false);
    }
  };

  if (!isOpen || !order) return null;

  return (
    <Modal
      isOpen={isOpen}
      title="Tax Invoice (E-Bill)"
      onClose={onClose}
      size="lg"
      footerActions={
        <div className="d-flex align-items-center justify-content-between w-100 gap-2 flex-wrap">
          <Button variant="outline" onClick={onClose} className="rounded-pill px-4">Close</Button>
          <div className="d-flex align-items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => {
                const res = shareBillViaWhatsApp(activeSource, previewData);
                if (!res.success) {
                  window.alert(res.reason || 'Customer mobile number required.');
                }
              }}
              disabled={!hasCustomerPhone}
              title={!hasCustomerPhone ? "Customer mobile number required." : "Share Tax Invoice via WhatsApp"}
              className={`btn ${hasCustomerPhone ? 'btn-outline-success' : 'btn-outline-secondary opacity-50'} rounded-pill px-3 py-2 fw-bold d-inline-flex align-items-center gap-2 shadow-xs`}
              style={{ fontSize: '13px' }}
              data-testid="ebill-whatsapp-btn"
            >
              <FaWhatsapp size={15} /> WhatsApp Bill
            </button>
            <Button
              variant="outline"
              onClick={() => printThermalReceipt(activeSource, { width: '80mm', previewData })}
              className="rounded-pill px-3 d-flex align-items-center gap-2 foodie-no-print"
              data-testid="ebill-print-btn"
            >
              <FiPrinter /> Print Bill
            </Button>
            {isFinalized && (
              <button
                type="button"
                onClick={handleDownloadPDF}
                disabled={downloadingPdf}
                className="btn btn-danger rounded-pill px-4 py-2 fw-bold d-flex align-items-center gap-2 text-white shadow-xs"
                style={{ backgroundColor: '#F20D2D', borderColor: '#F20D2D', fontSize: '13px' }}
                data-testid="ebill-download-pdf-btn"
              >
                <FiDownload /> {downloadingPdf ? 'Downloading...' : 'Download PDF'}
              </button>
            )}
          </div>
        </div>
      }
    >
      <div id="foodie-invoice-sheet" className="foodie-invoice p-2">
        <div className="d-flex align-items-center justify-content-between border-bottom pb-3 mb-3">
          <div className="d-flex align-items-center gap-2">
            <span
              className="d-inline-flex align-items-center justify-content-center text-white fw-bold rounded-circle"
              style={{ width: '36px', height: '36px', backgroundColor: '#F20D2D', fontSize: '18px' }}
            >
              F
            </span>
            <span className="fw-bold fs-4 text-dark">Foodie</span>
          </div>
          <span className="badge rounded-pill px-3 py-1 bg-light text-secondary border fw-bold" style={{ fontSize: '11px', letterSpacing: '0.5px' }}>
            Tax Invoice
          </span>
        </div>

        <div className="d-flex justify-content-between flex-wrap gap-3 mb-3 small">
          <div>
            <div className="fw-bold text-dark fs-6">{restaurantName}</div>
            {addressParts.length > 0 && <div className="text-secondary">{addressParts.join(', ')}</div>}
            <div className="text-secondary">GSTIN: {order.branchGst || '29ABCDE1234F1Z5'}</div>
            {order.branchPhone && <div className="text-secondary">{order.branchPhone}</div>}
          </div>
          <div className="text-end">
            <div className="fw-bold text-dark text-nowrap" style={{ whiteSpace: 'nowrap' }}>Invoice #{invoiceNo} | Order #{orderNo}</div>
            {when ? <div className="text-secondary">Date: {when}</div> : null}
          </div>
        </div>

        {(customerName || customerPhone || isTakeaway || isSelfService || displayTable) && (
          <div className="p-2.5 rounded-3 bg-light-subtle border mb-3 small d-flex flex-wrap align-items-center justify-content-between gap-2">
            <div>
              {customerName && <span className="fw-semibold text-dark me-3">Customer: {customerName}</span>}
              {customerPhone && <span className="text-secondary">Mobile: +91 {customerPhone}</span>}
            </div>
            <div>
              <span className="fw-bold text-dark">{isSelfService ? 'Order Type: Self Service' : isTakeaway ? 'Order Type: Takeaway' : `Dining Table: ${displayTable || '—'}`}</span>
            </div>
          </div>
        )}

        {Boolean(activeSource.has_continuations || (activeSource.combined_items && activeSource.combined_items.length > (activeSource.items?.length || 0)) || activeSource.combined_items?.some(it => it.order_display_number && String(it.order_display_number) !== String(orderNo))) && (
          <div className="alert alert-info py-2 px-3 mb-3 d-flex align-items-center gap-2 small rounded-3" style={{ fontSize: '12px' }}>
            <i className="bi bi-info-circle-fill text-primary" />
            <span><strong>Combined Dine-In Bill</strong> — includes initial order and all additional dish orders for this table.</span>
          </div>
        )}

        <table className="foodie-invoice-items">
          <thead>
            <tr>
              <th>Item</th>
              <th className="text-center">Qty</th>
              <th className="text-end text-nowrap" style={{ whiteSpace: 'nowrap' }}>Unit price</th>
              <th className="text-end text-nowrap" style={{ whiteSpace: 'nowrap' }}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {combineBillItems((activeSource.combined_items && activeSource.combined_items.length > 0) ? activeSource.combined_items : (activeSource.items || [])).map((item, index) => (
              <tr key={item.id || index}>
                <td>
                  <div className="fw-semibold" style={{ wordBreak: 'break-word', overflowWrap: 'anywhere', whiteSpace: 'normal', lineHeight: '1.3' }}>
                    {item.name || 'Dish'}
                  </div>
                  {Array.isArray(item.customizations) && item.customizations.length > 0 && (
                    <div className="foodie-invoice-extra">
                      {item.customizations.map((extra) => {
                        const rawName = typeof extra === 'string' ? extra : (extra?.name || extra?.title || '');
                        const cleanName = sanitizeCustomizationText(rawName);
                        if (!cleanName) return null;
                        return extra?.extra_price ? `${cleanName} (+${money(extra.extra_price)})` : cleanName;
                      }).filter(Boolean).join(', ')}
                    </div>
                  )}
                </td>
                <td className="text-center">{item.quantity || 1}</td>
                <td className="text-end text-nowrap" style={{ whiteSpace: 'nowrap' }}>{money(item.price != null ? item.price : item.unit_price || 0)}</td>
                <td className="text-end text-nowrap" style={{ whiteSpace: 'nowrap' }}>{money(((item.price != null ? item.price : item.unit_price) || 0) * (item.quantity || 1))}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="foodie-invoice-totals">
          <Row label="Subtotal" value={money(subtotal)} />
          {addonTotal > 0 && <Row label="Add-on charges" value={money(addonTotal)} />}
          {dishDiscount > 0 && <Row label="Menu discounts" value={discount(dishDiscount)} />}
          {(couponDiscount > 0 || Boolean(couponCode)) && (
            <Row 
              label={`Coupon (${couponCode || 'Discount'})`} 
              value={discount(couponDiscount)} 
            />
          )}
          {(isTakeaway || packingCharge !== 0) && <Row label="Takeaway charges" value={money(packingCharge)} />}
          {serviceCharge > 0 && (
            <Row
              label={`Service charge (${activeSource.service_charge_rate != null && activeSource.service_charge_rate !== '' ? activeSource.service_charge_rate : 0}%)`}
              value={money(serviceCharge)}
            />
          )}
          <Row label="Taxable amount" value={money(activeSource.taxable_amount ?? 0)} />
          <Row label={activeSource.gst_rate != null && activeSource.gst_rate !== '' ? `GST (${activeSource.gst_rate}%)` : 'GST'} value={money(tax)} />
          {roundOff !== 0 && <Row label="Round-off" value={money(roundOff)} />}
          {Number(activeSource.paid_amount || 0) > 0 && (
            <Row label="Paid amount" value={money(activeSource.paid_amount)} />
          )}
          {activeSource.balance_due != null && Number(activeSource.balance_due) > 0 && (
            <Row label="Balance due" value={money(activeSource.balance_due)} emphasis />
          )}
          <Row label="Final Amount" value={money(grandTotal)} emphasis />
        </div>

        <div className="foodie-invoice-pay mt-2 pt-2 border-top d-flex justify-content-between align-items-center">
          <div className="d-flex align-items-center gap-2">
            <span className="text-secondary small fw-medium">Payment status:</span>
            <span
              className="fw-bold"
              style={{
                color: (isConfirmedPaid || isSelfService) ? '#16A34A' : '#DC2626',
                fontSize: '13px'
              }}
            >
              {isSelfService ? 'Counter Paid' : isConfirmedPaid ? 'Paid' : 'Unpaid / pending'}
            </span>
          </div>
          {(methodName || isSelfService) ? (
            <div className="text-end">
              <span className="text-secondary small me-1">Payment method:</span>
              <strong className="text-dark small">{isSelfService ? 'Counter' : methodName}</strong>
            </div>
          ) : null}
        </div>
        <p className="foodie-invoice-foot mt-3">Thank you for choosing Foodie. Visit again.</p>
      </div>
    </Modal>
  );
};

export default EBillModal;
