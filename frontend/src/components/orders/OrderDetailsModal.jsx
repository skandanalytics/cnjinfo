import React, { useState, useEffect, useRef } from 'react';
import Modal from '../common/Modal';
import Button from '../common/Button';
import formatCurrency from '../../utils/formatCurrency';
import { sanitizeCustomizationText } from '../../utils/orderNumber';
import { cleanDisplayPhone } from '../../utils/phoneUtils';
import { useAuth } from '../../hooks/useAuth';
import { FiCheck, FiChevronRight, FiClock, FiCreditCard, FiDollarSign, FiDownload, FiEdit2, FiEye, FiInfo, FiPercent, FiPlus, FiPrinter, FiRotateCcw, FiTag, FiX } from 'react-icons/fi';
import { FaWhatsapp } from 'react-icons/fa';
import { getInvoiceData, shareBillViaWhatsApp, printThermalReceipt } from '../../utils/invoiceEngine';
import AvailableCouponsModal from './AvailableCouponsModal';
import PaymentModal from '../common/PaymentModal';
import OrderRejectionModal from './OrderRejectionModal';
import ManualRefundModal from './ManualRefundModal';
import TakeOrderIcon from '../common/TakeOrderIcon';

export const OrderDetailsModal = ({
  isOpen,
  order,
  onClose,
  onStatusChange,
  onViewEBill,
  onPaymentRecorded,
  onOrderUpdated,
  onContinueOrder,
  onProceedToBill,
}) => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin' || user?.role === 'employee' || user?.role === 'SUPER_ADMIN';
  const isSuperOrAdmin = Boolean(
    user?.is_superuser ||
    user?.role === 'SUPER_ADMIN' ||
    user?.backendRole === 'SUPER_ADMIN' ||
    user?.role === 'ADMIN' ||
    user?.backendRole === 'ADMIN' ||
    (user?.role === 'admin' && user?.backendRole !== 'CASHIER' && user?.backendRole !== 'CHEF' && user?.backendRole !== 'STAFF' && user?.role !== 'employee')
  );
  const canConfirmRefund = Boolean(
    user?.is_superuser ||
    user?.role === 'SUPER_ADMIN' ||
    user?.backendRole === 'SUPER_ADMIN' ||
    user?.role === 'ADMIN' ||
    user?.backendRole === 'ADMIN' ||
    user?.employee?.can_confirm_refund ||
    (user?.role === 'admin' && user?.backendRole !== 'CASHIER' && user?.backendRole !== 'CHEF' && user?.backendRole !== 'STAFF')
  );
  const [loading, setLoading] = useState(false);
  const [togglingServiceCharge, setTogglingServiceCharge] = useState(false);
  const [couponLoading, setCouponLoading] = useState(false);
  const [couponInput, setCouponInput] = useState('');
  const [couponError, setCouponError] = useState('');
  const [availableCoupons, setAvailableCoupons] = useState([]);
  const [couponsLoading, setCouponsLoading] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState(false);
  const [custNameInput, setCustNameInput] = useState('');
  const [custPhoneInput, setCustPhoneInput] = useState('');
  const [custSaving, setCustSaving] = useState(false);
  const [custError, setCustError] = useState('');
  const [couponsError, setCouponsError] = useState('');
  const [selectedCoupon, setSelectedCoupon] = useState(null);
  const [isCouponsModalOpen, setIsCouponsModalOpen] = useState(false);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [paymentProcessing, setPaymentProcessing] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const [isRejectionModalOpen, setIsRejectionModalOpen] = useState(false);
  const [rejectionLoading, setRejectionLoading] = useState(false);
  const [rejectionError, setRejectionError] = useState('');
  const [isRefundModalOpen, setIsRefundModalOpen] = useState(false);
  const [refundLoading, setRefundLoading] = useState(false);
  const [refundError, setRefundError] = useState('');
  const [notice, setNotice] = useState(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [showPrintMenu, setShowPrintMenu] = useState(false);
  const [currentOrder, setCurrentOrder] = useState(order || null);
  const [availCouponUnlocked, setAvailCouponUnlocked] = useState(false);
  const loadedCouponOrderIdRef = useRef(null);

  useEffect(() => {
    setCurrentOrder(order || null);
    setAvailCouponUnlocked(false);
  }, [order]);

  useEffect(() => {
    if (notice) {
      const timer = setTimeout(() => setNotice(null), 2500);
      return () => clearTimeout(timer);
    }
  }, [notice]);

  const activeOrder = currentOrder || order;
  const targetOrderId = activeOrder?.parent_order_id || activeOrder?.parent_order || activeOrder?.id;

  const loadEligibleCoupons = async () => {
    const isPaidCheck = String(activeOrder?.payment_status || '').toUpperCase() === 'PAID' || String(activeOrder?.payment_status || '').toUpperCase() === 'COUNTER_PAID';
    const isCompletedCheck = ['Completed', 'COMPLETED', 'Delivered', 'DELIVERED', 'Done', 'DONE', 'Settled', 'SETTLED'].includes(activeOrder?.status);
    if (!targetOrderId || isPaidCheck || isCompletedCheck || String(activeOrder?.status || '').toLowerCase() === 'cancelled') {
      return;
    }
    setCouponsLoading(true);
    setCouponsError('');
    try {
      const { getOrderEligibleCoupons } = await import('../../services/adminApi');
      const res = await getOrderEligibleCoupons(targetOrderId);
      const list = Array.isArray(res?.coupons) ? res.coupons : [];
      setAvailableCoupons(list);
    } catch (err) {
      console.error('Failed to load eligible coupons:', err);
      setCouponsError('Failed to load coupons. Please try again.');
    } finally {
      setCouponsLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) {
      loadedCouponOrderIdRef.current = null;
      return;
    }
    const isPaidCheck = String(activeOrder?.payment_status || '').toUpperCase() === 'PAID' || String(activeOrder?.payment_status || '').toUpperCase() === 'COUNTER_PAID';
    const isCompletedCheck = ['Completed', 'COMPLETED', 'Delivered', 'DELIVERED', 'Done', 'DONE', 'Settled', 'SETTLED'].includes(activeOrder?.status);
    if (isOpen && activeOrder && !isPaidCheck && !isCompletedCheck && String(activeOrder?.status || '').toLowerCase() !== 'cancelled') {
      if (loadedCouponOrderIdRef.current !== targetOrderId) {
        loadedCouponOrderIdRef.current = targetOrderId;
        loadEligibleCoupons();
      }
    }
  }, [isOpen, targetOrderId, activeOrder?.payment_status, activeOrder?.status]);

  if (!isOpen || !activeOrder) {
    return null;
  }

  const ord = activeOrder || {};

  const rawTableStr = typeof ord.table === 'object' && ord.table !== null
    ? (ord.table?.label || ord.table?.number || (ord.table?.id ? `Table ${ord.table.id}` : ''))
    : String(ord.table || ord.table_label || ord.table_number || '');
  const isSub = Boolean(
    ord.parent_order_id ||
    ord.parentOrderId ||
    (typeof ord.parent_order === 'object' && ord.parent_order?.id) ||
    ord.parent_order ||
    (ord.continuation_index && Number(ord.continuation_index) > 0) ||
    (String(ord.display_order_number || ord.orderNumber || '').includes('.') && /^\d+\.\d+/.test(String(ord.display_order_number || ord.orderNumber || '')))
  );
  const isSelfService = ord.orderType === 'Self Service' || ord.order_type === 'SELF_SERVICE' || rawTableStr.toLowerCase() === 'self service';
  const isTakeaway = !isSelfService && (ord.orderType === 'Takeaway' || ord.order_type === 'TAKEAWAY' || rawTableStr.toLowerCase() === 'takeaway');
  const isDineIn = !isSelfService && !isTakeaway;
  const isCompleted = ['Completed', 'COMPLETED', 'Delivered', 'DELIVERED', 'Done', 'DONE', 'Settled', 'SETTLED'].includes(ord.status);
  const isServed = ['serving', 'served'].includes(String(ord.status || '').toLowerCase());
  const isInvoiceReady = isCompleted || (isTakeaway && isServed) || isSelfService;
  const isActive = !['Cancelled', 'CANCELLED', 'Completed', 'COMPLETED'].includes(ord.status);
  const isCancelled = String(ord.status || '').toLowerCase() === 'cancelled';
  const isPaid = String(ord.payment_status || '').toUpperCase() === 'PAID' || String(ord.payment_status || '').toUpperCase() === 'COUNTER_PAID';
  const isServiceChargeActive = Number(ord.service_charge_amount ?? ord.serviceCharge ?? 0) > 0 || Number(ord.service_charge_rate ?? 0) > 0;
  const appliedCouponsList = Array.isArray(ord.applied_coupons) && ord.applied_coupons.length > 0
    ? ord.applied_coupons
    : (Array.isArray(ord.coupon_codes) && ord.coupon_codes.length > 0
      ? ord.coupon_codes
      : String(ord.coupon_code || ord.voucher || ord.voucherCode || ord.coupon || '')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
    ).map(c => typeof c === 'object' ? c : { code: c, discount: null });
  const appliedCodes = appliedCouponsList.map(c => String(c?.code || c || '').toUpperCase().trim()).filter(Boolean);
  const appliedCouponDiscount = Number(ord.combined_coupon_discount_total ?? ord.coupon_discount_total ?? ord.couponDiscount ?? ord.discount_amount ?? ord.discount ?? 0);
  const rawCouponCode = ord.coupon_code || ord.voucher || ord.voucherCode || ord.coupon || (appliedCouponsList[0]?.code) || '';
  const couponCodeDisplay = ['-', '—', 'null', 'none', 'undefined'].includes(String(rawCouponCode).trim().toLowerCase()) ? '' : String(rawCouponCode).trim();
  const hasAppliedCoupon = appliedCouponDiscount > 0 || appliedCouponsList.length > 0 || Boolean(couponCodeDisplay);

  const formatPaymentMethod = (order) => {
    const rawMethod = String(
      order.paymentMethodName ||
      order.payment_method ||
      (order.paymentMethod && !['PAID', 'UNPAID', 'PENDING', 'FAILED', 'SUCCESS'].includes(String(order.paymentMethod).toUpperCase()) ? order.paymentMethod : '') ||
      ''
    ).toUpperCase().trim();

    if (!rawMethod) {
      const isOrderPaid = String(order.payment_status || order.paymentStatus || '').toUpperCase() === 'PAID';
      return isOrderPaid ? 'Cash' : 'Pending';
    }

    if (rawMethod.includes('RAZORPAY_UPI') || rawMethod === 'UPI') return 'UPI';
    if (rawMethod.includes('RAZORPAY_CARD') || rawMethod === 'CARD' || rawMethod.includes('CREDIT')) return 'Card';
    if (rawMethod === 'RAZORPAY') return 'Razorpay';
    if (rawMethod.includes('CASH') || rawMethod.includes('COD') || rawMethod.includes('COUNTER') || rawMethod.includes('PAY ON COUNTER')) return 'Cash';

    return rawMethod.charAt(0) + rawMethod.slice(1).toLowerCase();
  };

  const handleStatusUpdate = async (nextStatus) => {
    if (String(nextStatus).toLowerCase() === 'cancelled') {
      setIsRejectionModalOpen(true);
      return;
    }
    setLoading(true);
    try {
      await onStatusChange(ord.id, nextStatus, '');
    } catch (e) {
      setNotice({ kind: 'error', text: e.message || 'The status could not be updated.' });
    }
    setLoading(false);
    onClose();
  };

  const handleConfirmRejection = async ({ scope, reason }) => {
    setRejectionLoading(true);
    setRejectionError('');
    try {
      const { rejectOrder } = await import('../../services/adminApi');
      const updated = await rejectOrder(ord.id, { scope, reason });
      setCurrentOrder(updated);
      setIsRejectionModalOpen(false);
      setNotice({ kind: 'success', text: `Order #${updated.display_order_number || updated.display_number || updated.id} rejected successfully.` });
      if (onOrderUpdated) onOrderUpdated(updated);
      if (onStatusChange) onStatusChange(updated.id, 'Cancelled', reason);
      window.dispatchEvent(new CustomEvent('foodie_orders_updated', { detail: { orderId: ord.id } }));
    } catch (e) {
      const msg = e?.response?.data?.detail || e?.message || 'Failed to reject order.';
      setRejectionError(msg);
    } finally {
      setRejectionLoading(false);
    }
  };

  const handleConfirmRefund = async (payload) => {
    setRefundLoading(true);
    setRefundError('');
    try {
      const { recordOrderRefund, getStaffOrder } = await import('../../services/adminApi');
      await recordOrderRefund(ord.id, payload);
      const fresh = await getStaffOrder(ord.id);
      setCurrentOrder(fresh);
      setIsRefundModalOpen(false);
      setNotice({ kind: 'success', text: payload.status === 'FAILED' ? 'Failed refund recorded.' : 'Manual refund confirmed successfully.' });
      if (onOrderUpdated) onOrderUpdated(fresh);
      window.dispatchEvent(new CustomEvent('foodie_orders_updated', { detail: { orderId: ord.id } }));
    } catch (e) {
      const msg = e?.response?.data?.detail || e?.message || 'Failed to record refund.';
      setRefundError(msg);
    } finally {
      setRefundLoading(false);
    }
  };

  const handleToggleServiceCharge = async (nextChecked) => {
    if (togglingServiceCharge || loading) return;
    setTogglingServiceCharge(true);
    setNotice(null);
    try {
      const { updateOrderServiceCharge } = await import('../../services/adminApi');
      const updated = await updateOrderServiceCharge(ord.id, nextChecked);
      setCurrentOrder(updated);
      if (onOrderUpdated) {
        onOrderUpdated(updated);
      }
      setNotice({
        kind: 'success',
        text: nextChecked
          ? `Service charge (${updated.service_charge_rate != null ? `${updated.service_charge_rate}%` : ''}) enabled for this order.`
          : 'Service charge removed for this order.',
      });
    } catch (e) {
      setNotice({
        kind: 'error',
        text: e?.message || 'Failed to update service charge for this order.',
      });
    } finally {
      setTogglingServiceCharge(false);
    }
  };



  const handleSelectCoupon = (coupon) => {
    if (!coupon || !coupon.is_eligible) return;
    setSelectedCoupon(coupon);
    setCouponInput(coupon.code);
    setCouponError('');
  };

  const handleApplyCoupon = async (explicitCode = null) => {
    const codeToApply = (explicitCode || couponInput || selectedCoupon?.code || '').trim().toUpperCase();
    if (!codeToApply) {
      setCouponError('Please enter or select a coupon code.');
      return;
    }
    setCouponError('');
    setCouponLoading(true);
    try {
      const { applyOrderCoupon } = await import('../../services/adminApi');
      const targetId = ord.parent_order_id || ord.parent_order || ord.id;
      const updated = await applyOrderCoupon(targetId, codeToApply);
      setCurrentOrder(updated);
      setCouponInput('');
      setSelectedCoupon(null);
      if (onOrderUpdated) onOrderUpdated(updated);
      setNotice({ kind: 'success', text: `Coupon ${codeToApply} applied successfully!` });
      loadEligibleCoupons();
    } catch (e) {
      const msg = e?.response?.data?.detail || e?.message || 'Failed to apply coupon.';
      const cleanMsg = typeof msg === 'string' && !msg.startsWith('<!DOCTYPE') && !msg.includes('Traceback') && !msg.includes('Python')
        ? msg
        : 'Failed to apply coupon. Please check coupon code and try again.';
      setCouponError(cleanMsg);
    } finally {
      setCouponLoading(false);
    }
  };

  const handleRemoveCoupon = async (specificCode = null) => {
    setCouponError('');
    setCouponLoading(true);
    try {
      const { removeOrderCoupon } = await import('../../services/adminApi');
      const targetId = ord.parent_order_id || ord.parent_order || ord.id;
      const updated = await removeOrderCoupon(targetId, specificCode);
      setCurrentOrder(updated);
      setSelectedCoupon(null);
      setCouponInput('');
      if (onOrderUpdated) onOrderUpdated(updated);
      setNotice({ kind: 'success', text: specificCode ? `Coupon ${specificCode} removed successfully.` : 'Coupon removed successfully.' });
      loadEligibleCoupons();
    } catch (e) {
      const msg = e?.response?.data?.detail || e?.message || 'Failed to remove coupon.';
      setCouponError(msg);
    } finally {
      setCouponLoading(false);
    }
  };

  const handleCounterPay = async () => {
    if (isPaid) return;
    if (togglingServiceCharge || loading || paymentProcessing) return;
    setLoading(true);
    try {
      const { recordCounterPayment, getStaffOrder } = await import('../../services/adminApi');
      const targetId = ord.parent_order_id || ord.parent_order || ord.id;
      await recordCounterPayment(targetId, 'COUNTER');
      setNotice({ kind: 'success', text: 'Payment marked as paid successfully.' });
      const updated = await getStaffOrder(targetId);
      setCurrentOrder(updated);
      if (onPaymentRecorded) await onPaymentRecorded(updated);
      if (onOrderUpdated) onOrderUpdated(updated);
      window.dispatchEvent(new CustomEvent('foodie_orders_updated'));
      if (onClose) onClose();
    } catch (e) {
      setNotice({ kind: 'error', text: e.message || 'Counter payment was not recorded.' });
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmPayment = async (method, paymentResult) => {
    setPaymentProcessing(true);
    setPaymentError('');
    try {
      const targetId = ord.parent_order_id || ord.parent_order || ord.id;
      if (method === 'CASH') {
        const { recordCounterPayment } = await import('../../services/adminApi');
        await recordCounterPayment(targetId, 'CASH');
      }
      // For RAZORPAY_UPI and RAZORPAY_CARD, payment was verified on backend by startRazorpayStandardCheckout
      const { getStaffOrder } = await import('../../services/adminApi');
      const updated = await getStaffOrder(targetId);
      setCurrentOrder(updated);
      setIsPaymentModalOpen(false);
      if (onClose) onClose();
      if (onPaymentRecorded) await onPaymentRecorded(updated);
      if (onOrderUpdated) onOrderUpdated(updated);
      window.dispatchEvent(new CustomEvent('foodie_orders_updated'));
    } catch (err) {
      const msg = err?.response?.data?.detail || err?.message || 'Failed to complete payment.';
      setPaymentError(msg);
      setNotice({ kind: 'error', text: msg });
    } finally {
      setPaymentProcessing(false);
    }
  };

  const displayItems = (ord.combined_items && ord.combined_items.length > 0)
    ? ord.combined_items
    : (ord.items || []);

  const paymentItems = displayItems.map((item, idx) => {
    const itemUnitPrice = Number(
      item.price != null ? item.price :
        item.unit_price != null ? item.unit_price :
          item.unitPrice != null ? item.unitPrice :
            item.sellingPrice != null ? item.sellingPrice :
              item.dish_price != null ? item.dish_price : 0
    );
    const itemQty = parseInt(item.quantity || item.qty || 1, 10) || 1;
    const itemLineTotal = Number(
      item.lineTotal != null ? item.lineTotal :
        item.line_total != null ? item.line_total :
          item.totalPrice != null ? item.totalPrice :
            item.total != null ? item.total :
              (itemUnitPrice * itemQty)
    );
    return {
      name: item.name || item.food_name || item.dish?.name || `Item ${idx + 1}`,
      quantity: itemQty,
      price: itemUnitPrice,
      line_total: itemLineTotal,
      options: item.extraIngredients ? item.extraIngredients.map(ex => typeof ex === 'string' ? { name: ex } : { name: ex?.name || ex?.title || '' }) : (item.options || []),
      specialInstructions: item.instructions || item.specialInstructions || item.special_instructions || '',
    };
  });

  const paymentOrderDetails = {
    orderId: ord.parent_order_id || ord.parent_order || ord.id,
    orderNumber: ord.display_order_number || ord.display_number || ord.order_number || ord.id,
    customerName: ord.customer_name || ord.customer?.name || '-',
    customerPhone: cleanDisplayPhone(ord.customer_phone || ord.customer?.phone || ''),
    branchName: ord.branch_name || ord.branch?.name || 'Main Branch',
    tableLabel: rawTableStr || '',
    orderType: ord.orderType || ord.order_type || (isDineIn ? 'DINE_IN' : 'TAKEAWAY'),
    items: paymentItems,
    pricing: {
      items_subtotal: ord.combined_items_subtotal ?? ord.subtotal ?? 0,
      customization_total: ord.customization_total ?? 0,
      dish_discount_total: ord.combined_dish_discount_total ?? ord.dish_discount_total ?? ord.dish_discount ?? ord.menu_discount ?? 0,
      coupon_discount_total: appliedCouponDiscount,
      takeaway_charge: ord.combined_takeaway_charge ?? ord.takeaway_charge ?? ord.packingCharge ?? 0,
      gst_rate: ord.gst_rate != null ? Number(ord.gst_rate) : 5,
      gst_amount: ord.combined_gst_amount ?? ord.gst_amount ?? ord.tax ?? 0,
      service_charge_amount: ord.combined_service_charge_amount ?? ord.service_charge_amount ?? ord.serviceCharge ?? 0,
      total_amount: ord.combined_total ?? ord.total ?? 0,
    },
    couponCode: ord.coupon_code || ord.voucher || ord.voucherCode || ord.coupon || '',
    couponDiscount: appliedCouponDiscount,
  };

  const invoiceInfo = getInvoiceData(currentOrder);
  const invoiceNo = invoiceInfo?.invoiceNumber || (ord.display_order_number || ord.id);
  const hasCustomerPhone = Boolean(invoiceInfo?.cleanDigitsPhone && invoiceInfo.cleanDigitsPhone.length >= 10);

  const handleDownloadPdf = async () => {
    if (!currentOrder || !isInvoiceReady) return;
    setDownloadingPdf(true);
    try {
      const { downloadInvoice, isStaffScreen } = await import('../../services/adminApi');
      if (isStaffScreen()) {
        await downloadInvoice(currentOrder);
      } else {
        const { downloadCustomerInvoice } = await import('../../services/customerCheckout');
        await downloadCustomerInvoice(currentOrder);
      }
    } catch (e) {
      window.alert(e.message || 'The invoice could not be downloaded.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const getActionButtons = () => {
    // Hide ALL action buttons in sub-order view
    const isSubOrder = Boolean(ord.isSubOrder || ord.parent_order_id || (ord.continuation_index && Number(ord.continuation_index) > 0));
    if (isSubOrder) return null;

    return (
      <div className="d-flex align-items-center justify-content-between w-100 flex-wrap gap-2">
        <div className="d-flex align-items-center gap-2 flex-wrap" style={{ maxWidth: '100%' }}>
          <button
            type="button"
            onClick={() => {
              if (onViewEBill) onViewEBill(currentOrder);
              else if (onProceedToBill) onProceedToBill(currentOrder);
            }}
            className="btn btn-outline-danger fw-bold d-inline-flex align-items-center justify-content-center rounded-pill px-3 px-lg-3.5 shadow-2xs"
            style={{ minHeight: '38px', fontSize: '13px', gap: '10px', whiteSpace: 'nowrap' }}
          >
            <FiEye size={15} className="flex-shrink-0" />
            <span className="d-lg-none">Bill</span>
            <span className="d-none d-lg-inline">{isCompleted ? 'View E-Bill' : 'View Bill'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const res = shareBillViaWhatsApp(currentOrder);
              if (!res.success) {
                window.alert(res.reason || 'Customer mobile number required.');
              }
            }}
            disabled={!hasCustomerPhone}
            title={!hasCustomerPhone ? "Customer mobile number required." : "Share Tax Invoice via WhatsApp"}
            className={`btn ${hasCustomerPhone ? 'btn-outline-success' : 'btn-outline-secondary opacity-50'} fw-bold d-inline-flex align-items-center justify-content-center rounded-pill px-2.5 px-lg-3.5 shadow-2xs`}
            style={{ minHeight: '38px', fontSize: '13px', gap: '10px', whiteSpace: 'nowrap' }}
            data-testid="whatsapp-bill-btn"
          >
            <FaWhatsapp size={15} className="flex-shrink-0" />
            <span className="d-none d-lg-inline">WhatsApp Bill</span>
          </button>

          <button
            type="button"
            onClick={() => printThermalReceipt(currentOrder, { width: '80mm' })}
            className="btn btn-outline-dark fw-bold d-inline-flex align-items-center justify-content-center rounded-pill px-2.5 px-lg-3.5 shadow-2xs"
            style={{ minHeight: '38px', fontSize: '13px', gap: '10px', whiteSpace: 'nowrap' }}
            title="Print 80mm Thermal Receipt"
            data-testid="print-bill-btn"
          >
            <FiPrinter size={15} className="flex-shrink-0" />
            <span className="d-none d-lg-inline">Print Bill</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={downloadingPdf || !isInvoiceReady}
            className={`btn btn-outline-secondary fw-bold d-inline-flex align-items-center justify-content-center rounded-pill px-2.5 px-lg-3 shadow-2xs ${!isInvoiceReady ? 'opacity-50' : ''}`}
            style={{ minHeight: '38px', fontSize: '13px', gap: '10px', whiteSpace: 'nowrap' }}
            title={!isInvoiceReady ? 'Invoice PDF is available once the order is completed.' : 'Download PDF Invoice'}
            data-testid="download-pdf-btn"
          >
            <FiDownload size={15} className="flex-shrink-0" />
            <span className="d-none d-lg-inline">{downloadingPdf ? 'Downloading...' : 'Download PDF'}</span>
          </button>

          {onContinueOrder && (isDineIn || isTakeaway) && isActive && !isPaid && (
            <button
              type="button"
              onClick={() => onContinueOrder(currentOrder)}
              className="btn btn-danger fw-bold d-inline-flex align-items-center justify-content-center rounded-pill px-2.5 px-lg-3.5 shadow-xs"
              style={{ minHeight: '38px', fontSize: '13px', gap: '10px', backgroundColor: '#F20D2D', borderColor: '#F20D2D', whiteSpace: 'nowrap' }}
              title="Continue Order"
            >
              <TakeOrderIcon size={16} className="flex-shrink-0" />
              <span className="d-none d-lg-inline">Continue Order</span>
            </button>
          )}
        </div>

        {isAdmin && (
          <div className="d-flex align-items-center gap-2 flex-wrap" style={{ maxWidth: '100%' }}>
            {ord.status === 'Preparing' && (
              <Button
                variant="success"
                onClick={() => handleStatusUpdate('Ready')}
                loading={loading}
                disabled={togglingServiceCharge || paymentProcessing}
                className="rounded-pill px-3 px-lg-3.5 bg-success border-success text-white fw-bold d-inline-flex align-items-center justify-content-center"
                style={{ minHeight: '38px', fontSize: '13px', whiteSpace: 'nowrap' }}
                title="Mark Ready"
              >
                <span className="d-inline-flex align-items-center" style={{ gap: '10px' }}>
                  <FiCheck size={15} className="flex-shrink-0" />
                  <span className="d-none d-lg-inline">Mark Ready</span>
                </span>
              </Button>
            )}
            {ord.status === 'Ready' && (
              <Button
                variant="primary"
                onClick={() => handleStatusUpdate('Serving')}
                loading={loading}
                disabled={togglingServiceCharge || paymentProcessing}
                className="rounded-pill px-3 px-lg-3.5 fw-bold d-inline-flex align-items-center justify-content-center"
                style={{ minHeight: '38px', fontSize: '13px', whiteSpace: 'nowrap' }}
                title="Serve to Table"
              >
                <span className="d-inline-flex align-items-center" style={{ gap: '10px' }}>
                  <FiCheck size={15} className="flex-shrink-0" />
                  <span className="d-none d-lg-inline">Serve to Table</span>
                </span>
              </Button>
            )}
            {(() => {
              const isServing = (st) => {
                const s = String(st || '').toLowerCase().trim();
                return s === 'serving' || s === 'served';
              };
              const continuations = Array.isArray(ord.continuations) ? ord.continuations : [];
              const allSubsServing = continuations.every((c) => {
                const s = String(c?.status || '').toLowerCase().trim();
                return s === 'cancelled' || s === 'canceled' || isServing(s);
              });
              if (!isServing(ord.status) || !allSubsServing) return null;
              return (
                <Button
                  variant="primary"
                  onClick={() => handleStatusUpdate('Completed')}
                  loading={loading}
                  disabled={togglingServiceCharge || paymentProcessing}
                  className="rounded-pill px-3 px-lg-3.5 fw-bold d-inline-flex align-items-center justify-content-center"
                  style={{ minHeight: '38px', fontSize: '13px', whiteSpace: 'nowrap' }}
                  title="Complete Session"
                >
                  <span className="d-inline-flex align-items-center" style={{ gap: '10px' }}>
                    <FiCheck size={15} className="flex-shrink-0" />
                    <span className="d-none d-lg-inline">Complete Session</span>
                  </span>
                </Button>
              );
            })()}
            {!isPaid && String(ord.status || '').toLowerCase() !== 'cancelled' && (
              <Button
                variant="primary"
                onClick={() => setIsPaymentModalOpen(true)}
                disabled={loading || togglingServiceCharge || paymentProcessing}
                className="rounded-pill px-3 px-lg-3.5 d-inline-flex align-items-center justify-content-center fw-bold shadow-xs"
                style={{ minHeight: '38px', fontSize: '13px', backgroundColor: '#F20D2D', borderColor: '#F20D2D', whiteSpace: 'nowrap' }}
                title="Payment"
                data-testid="order-details-payment-btn"
              >
                <span className="d-inline-flex align-items-center" style={{ gap: '10px' }}>
                  <FiCreditCard size={15} className="flex-shrink-0" />
                  <span>Payment</span>
                </span>
              </Button>
            )}
            {isPaid ? (
              <span className="badge bg-success rounded-pill px-3 py-2 fw-bold d-inline-flex align-items-center" style={{ minHeight: '38px', fontSize: '13px' }}>Paid</span>
            ) : String(ord.status || '').toLowerCase() !== 'cancelled' && (
              <Button
                variant="outline-danger"
                onClick={handleCounterPay}
                disabled={loading || togglingServiceCharge || paymentProcessing}
                className="rounded-pill px-3 px-lg-3.5 fw-bold d-inline-flex align-items-center justify-content-center"
                style={{ minHeight: '38px', fontSize: '13px', whiteSpace: 'nowrap' }}
                title={(String(ord.payment_status || '').toUpperCase() === 'PENDING' || String(ord.payment_method || '').toUpperCase() === 'UPI') ? 'Confirm Payment (UPI Received)' : 'Mark as Paid'}
                data-testid="order-details-mark-paid-btn"
              >
                <span className="d-inline-flex align-items-center" style={{ gap: '10px' }}>
                  <span className="fw-bold flex-shrink-0">₹</span>
                  <span>
                    {(String(ord.payment_status || '').toUpperCase() === 'PENDING' || String(ord.payment_method || '').toUpperCase() === 'UPI')
                      ? 'Confirm Payment (UPI Received)'
                      : 'Mark as Paid'}
                  </span>
                </span>
              </Button>
            )}
          </div>
        )}
      </div>
    );
  };

  if (!isOpen || !currentOrder) return null;

  return (
    <Modal isOpen={isOpen} title={`Order details #${ord.display_order_number || ord.display_number || ord.id}`} onClose={onClose} footerActions={getActionButtons()} size="lg">
      {notice && (
        <div className={`alert ${notice.kind === 'error' ? 'alert-danger' : 'alert-success'} py-2 px-3 small fw-semibold d-flex align-items-center justify-content-between mb-3`} role="status">
          <span>{notice.text}</span>
          <button type="button" className="btn-close btn-close-sm" onClick={() => setNotice(null)} style={{ fontSize: '10px' }} aria-label="Close" />
        </div>
      )}
      {/* Branch & Order Info Header Banner */}
      <div className="d-flex align-items-center justify-content-between p-2.5 bg-light-subtle rounded-3 mb-3 border flex-wrap gap-2">
        <div className="small d-flex align-items-center flex-wrap gap-1">
          <span className="text-secondary fw-semibold">Order: </span>
          <strong className="text-dark font-monospace">#{ord.display_order_number || ord.display_number || ord.id}</strong>
          <span className="mx-2 text-muted">•</span>
          <span className="text-secondary fw-semibold">Invoice: </span>
          <strong className="text-dark font-monospace">#{invoiceNo}</strong>
          <span className="mx-2 text-muted">•</span>
          <span className="text-secondary fw-semibold">Branch: </span>
          <strong className="text-dark">{ord.branchName || ord.branch_name || (ord.branchId || ord.branch ? `Branch #${ord.branchId || ord.branch}` : 'KB Headquarters')}</strong>
        </div>
        {(() => {
          const st = String(ord.status || ord.backendStatus || '').toLowerCase().trim();
          let stColor = '#64748B';
          let stLabel = ord.status || 'Pending';
          if (['pending', 'placed', 'new'].includes(st)) {
            stColor = '#64748B'; stLabel = 'Pending';
          } else if (['preparing', 'cooking', 'in_kitchen'].includes(st)) {
            stColor = '#D97706'; stLabel = 'Preparing';
          } else if (['ready', 'prepared'].includes(st)) {
            stColor = '#2563EB'; stLabel = 'Ready';
          } else if (['serving', 'served'].includes(st)) {
            stColor = '#EA580C'; stLabel = 'Served';
          } else if (['completed', 'delivered', 'done', 'settled'].includes(st)) {
            stColor = '#16A34A'; stLabel = 'Completed';
          } else if (['cancelled', 'canceled', 'rejected'].includes(st)) {
            stColor = '#DC2626'; stLabel = 'Cancelled';
          }
          return (
            <span
              className="badge rounded-pill fw-semibold px-2.5 py-1"
              style={{ fontSize: '11.5px', color: stColor, backgroundColor: `${stColor}15`, border: `1px solid ${stColor}40` }}
              data-testid="order-details-status-pill"
            >
              {stLabel}
            </span>
          );
        })()}
      </div>
      <div className="row g-4">
        {/* Left Column: Items and summary */}
        <div className="col-12 col-md-7">
          {ord.parent_order_id && (
            <div className="alert alert-secondary py-2 px-3 small rounded-3 mb-3 d-flex align-items-center justify-content-between">
              <div>
                <strong>Continuation Order #{ord.display_order_number || ord.display_number || ord.id}</strong>
                <span className="text-secondary ms-1">
                  (Parent Session: #{ord.parent_order_display_number || ord.parent_order_id})
                </span>
              </div>
              <span className="badge bg-secondary text-white">Suborder</span>
            </div>
          )}

          {ord.has_continuations && (
            <div className="alert alert-info py-2 px-3 small rounded-3 mb-3 d-flex align-items-center justify-content-between">
              <div>
                <strong>Combined Dine-In Order</strong> (Includes continuation orders: #{ord.display_order_number || ord.id}
                {ord.continuations?.map(c => `, #${c.display_order_number || c.id}`)})
              </div>
              <span className="small fw-semibold text-primary" style={{ fontSize: '12px' }}>Combined</span>
            </div>
          )}

          {/* Refund Status Banner for Cancelled/Rejected Orders */}
          {String(ord.status || '').toLowerCase() === 'cancelled' && (
            <div className={`p-3 rounded-3 mb-3 border ${ord.refund_status === 'FULLY_REFUNDED' ? 'bg-success-subtle border-success-subtle text-success' :
              ord.refund_status === 'PARTIALLY_REFUNDED' ? 'bg-warning-subtle border-warning-subtle text-warning-emphasis' :
                ord.refund_status === 'FAILED' ? 'bg-danger-subtle border-danger-subtle text-danger' :
                  ord.refund_status === 'PENDING' ? 'bg-warning-subtle border-warning-subtle text-dark' :
                    'bg-light border-light text-secondary'
              }`} style={{ fontSize: '12.5px' }}>
              <div className="d-flex align-items-center justify-content-between flex-wrap gap-2">
                <div className="d-flex align-items-center gap-2">
                  <FiRotateCcw size={16} />
                  <div>
                    <span className="fw-bold">
                      Refund Status:{' '}
                      {ord.refund_status === 'FULLY_REFUNDED' ? 'Fully Refunded' :
                        ord.refund_status === 'PARTIALLY_REFUNDED' ? 'Partially Refunded' :
                          ord.refund_status === 'PENDING' ? 'Refund Pending' :
                            ord.refund_status === 'FAILED' ? 'Refund Failed' :
                              'Not Applicable'}
                    </span>
                    {Number(ord.refunded_amount || 0) > 0 && (
                      <span className="ms-1.5 fw-semibold">
                        ({formatCurrency(ord.refunded_amount)} of {formatCurrency(ord.total_amount || ord.total)} refunded)
                      </span>
                    )}
                    {ord.cancel_reason && (
                      <div className="text-muted small mt-0.5" style={{ fontSize: '11px' }}>
                        Reason: {ord.cancel_reason}
                      </div>
                    )}
                  </div>
                </div>

                {/* Manual Refund Action Button */}
                {isAdmin && (ord.refund_status === 'PENDING' || ord.refund_status === 'PARTIALLY_REFUNDED' || ord.refund_status === 'FAILED') && (
                  <div>
                    {canConfirmRefund ? (
                      <button
                        type="button"
                        onClick={() => setIsRefundModalOpen(true)}
                        className="btn btn-sm btn-danger rounded-pill px-3 py-1 fw-bold d-flex align-items-center gap-1 shadow-2xs"
                        style={{ fontSize: '12px', backgroundColor: '#F20D2D', borderColor: '#F20D2D' }}
                      >
                        <FiDollarSign size={13} />
                        <span>Process Manual Refund</span>
                      </button>
                    ) : (
                      <span className="badge bg-secondary-subtle text-secondary border px-2 py-1" title="Refunds must be confirmed by an Administrator or authorized Manager" style={{ fontSize: '11px' }}>
                        Admin Refund Authorization Required
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          <h6 className="fw-bold text-dark mb-3">Items Ordered</h6>
          <div className="bg-light p-3 rounded-3 mb-4">
            {displayItems && displayItems.length > 0 ? displayItems.map((item, idx) => {
              const itemUnitPrice = Number(
                item.price != null ? item.price :
                  item.unit_price != null ? item.unit_price :
                    item.unitPrice != null ? item.unitPrice :
                      item.sellingPrice != null ? item.sellingPrice :
                        item.dish_price != null ? item.dish_price : 0
              );
              const itemQty = parseInt(item.quantity || item.qty || 1, 10) || 1;
              const itemLineTotal = Number(
                item.lineTotal != null ? item.lineTotal :
                  item.line_total != null ? item.line_total :
                    item.totalPrice != null ? item.totalPrice :
                      item.total != null ? item.total :
                        (itemUnitPrice * itemQty)
              );

              return (
                <div key={idx} className="d-flex align-items-start justify-content-between mb-2 small border-bottom border-light pb-2 last-border-0">
                  <div className="text-dark fw-semibold text-break me-2" style={{ wordBreak: 'break-word', overflowWrap: 'anywhere', minWidth: 0, flex: 1 }}>
                    {item.order_display_number && (
                      <span className="badge bg-light text-dark border me-1 px-1.5 py-0.5" style={{ fontSize: '10px' }}>
                        #{item.order_display_number}
                      </span>
                    )}
                    {item.name || item.food_name || 'Dish Item'} <strong className="text-danger ms-1">x{itemQty}</strong>
                    {(item.discount > 0 || item.dish_discount > 0 || item.discount_amount > 0) && (
                      <div className="text-success fw-medium mt-0.5" style={{ fontSize: '11px' }}>
                        -{formatCurrency(item.dish_discount || item.discount || item.discount_amount)} off
                      </div>
                    )}
                    {sanitizeCustomizationText(item.instructions) && <div className="text-muted fw-normal mt-1" style={{ fontSize: '11px' }}>Instructions: {sanitizeCustomizationText(item.instructions)}</div>}
                    {item.extraIngredients && item.extraIngredients.length > 0 && (
                      <div className="text-muted fw-normal mt-1" style={{ fontSize: '11px' }}>
                        Extra ingredients: {item.extraIngredients.map(ex => {
                          const rawName = typeof ex === 'string' ? ex : (ex?.name || ex?.title || '');
                          const name = sanitizeCustomizationText(rawName);
                          if (!name) return null;
                          const price = Number(ex?.extra_price ?? ex?.price ?? 0);
                          return price > 0 ? `${name} (+₹${price.toFixed(2)})` : name;
                        }).filter(Boolean).join(', ')}
                      </div>
                    )}
                  </div>
                  <span className="fw-bold text-dark text-nowrap">{formatCurrency(itemLineTotal)}</span>
                </div>
              );
            }) : (
              <div className="text-muted small">No items recorded for this order.</div>
            )}
          </div>

          <div className="d-flex align-items-center justify-content-between mt-4 mb-3 pt-3 border-top flex-wrap gap-2">
            <h6 className="fw-bold text-dark mb-0">Invoice calculations</h6>
            <div className="d-flex align-items-center gap-2 flex-wrap">
              {hasAppliedCoupon ? (
                <span className="badge bg-success-subtle text-success border border-success-subtle rounded-pill px-3 py-1" style={{ fontSize: '11px', margin: '2px 0' }}>
                  {appliedCouponsList.length > 1 ? `${appliedCouponsList.length} Coupons Applied` : 'Coupon Applied'}
                </span>
              ) : (!isPaid && !isCompleted && String(ord.status || '').toLowerCase() !== 'cancelled' && (hasCustomerPhone || (isSuperOrAdmin && availCouponUnlocked))) ? (
                <span className="badge bg-light text-secondary border rounded-pill px-3 py-1 fw-semibold" style={{ fontSize: '11px', margin: '2px 0' }}>
                  Apply Coupon
                </span>
              ) : null}
              {!hasCustomerPhone && isSuperOrAdmin && !isPaid && !isCompleted && String(ord.status || '').toLowerCase() !== 'cancelled' && !availCouponUnlocked && (
                <button
                  type="button"
                  onClick={() => {
                    setAvailCouponUnlocked(true);
                    loadEligibleCoupons();
                  }}
                  className="btn btn-sm btn-outline-danger rounded-pill px-3 py-1 fw-bold text-nowrap"
                  style={{ fontSize: '11px' }}
                  data-testid="avail-coupon-btn"
                >
                  Avail Coupon
                </button>
              )}
              {(hasCustomerPhone || (isSuperOrAdmin && availCouponUnlocked)) && !isPaid && !isCompleted && String(ord.status || '').toLowerCase() !== 'cancelled' && (
                <button
                  type="button"
                  onClick={() => {
                    loadEligibleCoupons();
                    setIsCouponsModalOpen(true);
                  }}
                  className="btn btn-link btn-sm p-0 text-danger fw-bold text-decoration-none d-inline-flex align-items-center gap-1"
                  style={{ fontSize: '12px', cursor: 'pointer' }}
                  title="View all available coupons"
                >
                  View More <FiChevronRight size={13} />
                </button>
              )}
            </div>
          </div>

          {/* REQ-5 & REQ-33 & REQ-50: Applied coupons and promo coupon input - always show applied coupons if any */}
          {(hasCustomerPhone || (isSuperOrAdmin && availCouponUnlocked) || appliedCouponsList.length > 0) && (appliedCouponsList.length > 0 || (!isPaid && !isCompleted && String(ord.status || '').toLowerCase() !== 'cancelled')) && (
            <div className="p-3 my-3 bg-light rounded-3 border">
              {appliedCouponsList.length > 0 && (
                <div className={`d-flex flex-column gap-2 ${!isPaid && !isCompleted && appliedCouponsList.length < 2 ? 'mb-2.5 pb-2 border-bottom' : ''}`}>
                  {appliedCouponsList.map((ac) => {
                    const code = ac.code;
                    const disc = ac.discount ? Number(ac.discount) : (appliedCouponsList.length === 1 ? appliedCouponDiscount : null);
                    return (
                      <div key={code} className="d-flex align-items-center justify-content-between">
                        <div className="d-flex align-items-center gap-2 flex-wrap">
                          <span
                            className="badge font-monospace fw-bold px-2.5 py-1 border rounded-pill d-inline-flex align-items-center gap-1"
                            style={{ backgroundColor: '#DCFCE7', color: '#166534', borderColor: '#BBF7D0', fontSize: '11px' }}
                          >
                            <FiTag size={11} /> {code}
                          </span>
                          {ac.is_first_time && (
                            <span className="badge bg-danger-subtle text-danger rounded-pill px-2 py-0.5" style={{ fontSize: '10px' }}>
                              New User
                            </span>
                          )}
                          {disc !== null && (
                            <span className="small fw-bold text-success">
                              -{formatCurrency(disc)}
                            </span>
                          )}
                        </div>
                        {!isPaid && !isCompleted && (
                          <button
                            type="button"
                            onClick={() => handleRemoveCoupon(code)}
                            disabled={couponLoading || loading}
                            className="btn btn-sm btn-outline-danger rounded-pill px-2.5 py-0.5 fw-semibold d-inline-flex align-items-center gap-1"
                            style={{ fontSize: '11px' }}
                            title={`Remove coupon ${code}`}
                          >
                            {couponLoading ? '...' : <><FiX size={12} /> Remove</>}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {!isPaid && !isCompleted && String(ord.status || '').toLowerCase() !== 'cancelled' && appliedCouponsList.length < 2 && (
                <div>
                  <div className="d-flex align-items-center gap-2">
                    <FiTag className="text-danger flex-shrink-0" size={15} />
                    <input
                      type="text"
                      className="form-control form-control-sm bg-white"
                      placeholder={appliedCouponsList.length === 1 ? "Add second eligible coupon" : "Enter promo coupon code"}
                      value={couponInput}
                      onChange={(e) => {
                        const val = e.target.value.toUpperCase();
                        setCouponInput(val);
                        if (selectedCoupon && selectedCoupon.code !== val) {
                          setSelectedCoupon(null);
                        }
                      }}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleApplyCoupon(); } }}
                      disabled={couponLoading || loading}
                      style={{ height: '34px', fontSize: '12px' }}
                    />
                    {appliedCodes.includes(couponInput.trim().toUpperCase()) || (!couponInput.trim() && appliedCodes.length > 0) ? (
                      <button
                        type="button"
                        disabled
                        className="btn btn-sm btn-success rounded-pill px-3.5 fw-bold text-nowrap"
                        style={{ height: '34px', fontSize: '12px' }}
                      >
                        Applied
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleApplyCoupon()}
                        disabled={couponLoading || loading || !(couponInput.trim() || selectedCoupon?.code)}
                        className="btn btn-sm btn-danger rounded-pill px-3.5 fw-bold text-nowrap"
                        style={{ height: '34px', fontSize: '12px', backgroundColor: '#F20D2D', borderColor: '#F20D2D' }}
                      >
                        {couponLoading ? 'Applying...' : 'Apply'}
                      </button>
                    )}
                  </div>
                  {couponError && (
                    <div className="text-danger small mt-1.5 ms-1" style={{ fontSize: '11px' }}>
                      {couponError}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="small p-3 border rounded-3 bg-white shadow-xs">
            <div className="d-flex align-items-center justify-content-between mb-1.5">
              <span className="text-secondary">Subtotal</span>
              <span className="text-dark fw-bold">{formatCurrency(ord.combined_items_subtotal ?? ord.subtotal)}</span>
            </div>
            {Number(ord.combined_dish_discount_total ?? ord.dish_discount_total ?? ord.dish_discount ?? ord.menu_discount ?? 0) > 0 && (
              <div className="d-flex align-items-center justify-content-between mb-1.5 text-success">
                <span>Menu Discounts</span>
                <span className="fw-bold">-{formatCurrency(ord.combined_dish_discount_total ?? ord.dish_discount_total ?? ord.dish_discount ?? ord.menu_discount)}</span>
              </div>
            )}
            {hasAppliedCoupon && (
              <div className="d-flex align-items-center justify-content-between mb-1.5 text-success">
                <span>Coupon ({couponCodeDisplay || 'Discount'})</span>
                <span className="fw-bold font-monospace">-{formatCurrency(appliedCouponDiscount)}</span>
              </div>
            )}
            {appliedCouponsList.length > 1 && (
              appliedCouponsList.map((ac) => {
                const disc = ac.discount ? Number(ac.discount) : null;
                return (
                  <div key={ac.code} className="d-flex align-items-center justify-content-between mb-1 ps-2 text-success" style={{ fontSize: '11.5px' }}>
                    <span>• {ac.code}{ac.is_first_time ? ' (New User)' : ''}</span>
                    {disc !== null && <span className="font-monospace fw-semibold">-{formatCurrency(disc)}</span>}
                  </div>
                );
              })
            )}
            {Number(ord.combined_takeaway_charge ?? ord.takeaway_charge ?? ord.packingCharge ?? 0) > 0 && (
              <div className="d-flex align-items-center justify-content-between mb-1.5 text-dark">
                <span className="text-secondary">Takeaway charge</span>
                <span className="text-dark fw-bold">+{formatCurrency(ord.combined_takeaway_charge ?? ord.takeaway_charge ?? ord.packingCharge)}</span>
              </div>
            )}
            <div className="d-flex align-items-center justify-content-between mb-1.5">
              <span className="text-secondary">GST{ord.gst_rate != null && ord.gst_rate !== '' ? ` (${ord.gst_rate}%)` : ''}</span>
              <span className="text-dark fw-bold">{formatCurrency(ord.combined_gst_amount ?? ord.gst_amount ?? ord.tax ?? 0)}</span>
            </div>
            <div className="d-flex align-items-center justify-content-between mb-1.5 py-0.5">
              <div className="d-flex align-items-center gap-2">
                <span className="text-secondary">
                  Service charge{ord.service_charge_rate != null && ord.service_charge_rate !== '' ? ` (${ord.service_charge_rate}%)` : ''}
                </span>
                {isAdmin && !isPaid && !isCancelled && (
                  <div className="form-check form-switch m-0 d-inline-flex align-items-center" style={{ minHeight: 'auto' }}>
                    <input
                      id="order-service-charge-toggle"
                      className="form-check-input cursor-pointer m-0"
                      type="checkbox"
                      role="switch"
                      checked={isServiceChargeActive}
                      onChange={(e) => handleToggleServiceCharge(e.target.checked)}
                      disabled={togglingServiceCharge || loading}
                      title={isServiceChargeActive ? "Disable service charge for this order" : "Enable service charge for this order"}
                      style={{ width: '32px', height: '17px', cursor: (togglingServiceCharge || loading) ? 'not-allowed' : 'pointer' }}
                    />
                  </div>
                )}
              </div>
              <span className="text-dark fw-bold d-flex align-items-center gap-1">
                {togglingServiceCharge ? (
                  <span className="spinner-border spinner-border-sm text-secondary" style={{ width: '12px', height: '12px' }} />
                ) : (
                  formatCurrency(ord.combined_service_charge_amount ?? ord.service_charge_amount ?? ord.serviceCharge ?? 0)
                )}
              </span>
            </div>
            {Number(ord.paid_amount || 0) > 0 && (
              <div className="d-flex align-items-center justify-content-between mb-1.5 text-success">
                <span>Paid Amount</span>
                <span className="fw-bold">{formatCurrency(ord.paid_amount)}</span>
              </div>
            )}
            {ord.balance_due != null && Number(ord.balance_due) > 0 && (
              <div className="d-flex align-items-center justify-content-between mb-1.5 text-danger">
                <span>Balance Due</span>
                <span className="fw-bold">{formatCurrency(ord.balance_due)}</span>
              </div>
            )}
            <div className="d-flex align-items-center justify-content-between border-top pt-2.5 mt-2.5 fw-bold text-danger fs-5">
              <span>Grand Total</span>
              <span>{formatCurrency(ord.combined_total ?? ord.total)}</span>
            </div>
          </div>
        </div>

        {/* Right Column: Order Context Info and history logs */}
        <div className="col-12 col-md-5 border-start border-light-subtle">
          <h6 className="fw-bold text-dark mb-3">Order Details</h6>
          <div className="p-3 border rounded-3 bg-light mb-4 small">
            <div className="mb-2 d-flex align-items-center justify-content-between">
              <span className="text-secondary">Invoice Number:</span>
              <strong className="text-dark font-monospace">#{invoiceNo}</strong>
            </div>
            <div className="mb-2 d-flex align-items-center justify-content-between">
              <span className="text-secondary">Order Number:</span>
              <strong className="text-dark font-monospace">#{ord.display_order_number || ord.display_number || ord.id}</strong>
            </div>
            <div className="mb-2 d-flex align-items-center justify-content-between">
              <span className="text-secondary">Branch Name:</span>
              <strong className="text-dark">{ord.branchName || ord.branch_name || (ord.branchId || ord.branch ? `Branch #${ord.branchId || ord.branch}` : 'KB Headquarters')}</strong>
            </div>
            <div className="mb-2 d-flex align-items-center justify-content-between">
              <span className="text-secondary">Order Type:</span>
              <strong className="text-danger">{isSelfService ? 'Self Service' : (isTakeaway ? 'Takeaway' : 'Table Dine-In')}</strong>
            </div>
            {isDineIn && (
              <>
                <div className="mb-2 d-flex align-items-center justify-content-between">
                  <span className="text-secondary">Table:</span>
                  <strong>{rawTableStr || '—'}</strong>
                </div>
                {(ord.diners || ord.number_of_diners) && (
                  <div className="mb-2 d-flex align-items-center justify-content-between">
                    <span className="text-secondary">Diners:</span>
                    <strong>{ord.diners || ord.number_of_diners} {Number(ord.diners || ord.number_of_diners) === 1 ? 'Diner' : 'Diners'}</strong>
                  </div>
                )}
              </>
            )}
            {!editingCustomer ? (
              <>
                <div className="mb-2 d-flex align-items-center justify-content-between">
                  <span className="text-secondary">Customer Name:</span>
                  <div className="d-flex align-items-center gap-2">
                    <strong className="text-dark">{ord.customer_name || ord.customerName || ord.customer?.name || '-'}</strong>
                    {isAdmin && String(ord.status || '').toLowerCase() !== 'cancelled' && (
                      <button
                        type="button"
                        onClick={() => {
                          setCustNameInput(ord.customer_name || ord.customerName || ord.customer?.name || '');
                          setCustPhoneInput(cleanDisplayPhone(ord.customer_phone || ord.customerPhone || ord.customer?.phone) || '');
                          setCustError('');
                          setEditingCustomer(true);
                        }}
                        className="btn btn-link btn-sm p-0 text-danger text-decoration-none d-inline-flex align-items-center gap-1 fw-semibold"
                        style={{ fontSize: '11.5px' }}
                        title="Edit Customer Details"
                      >
                        <FiEdit2 size={12} /> Edit
                      </button>
                    )}
                  </div>
                </div>
                <div className="mb-2 d-flex align-items-center justify-content-between">
                  <span className="text-secondary">Customer Phone:</span>
                  <strong className="text-dark">{cleanDisplayPhone(ord.customer_phone || ord.customerPhone || ord.customer?.phone) || '-'}</strong>
                </div>
              </>
            ) : (
              <div className="mb-2 p-2.5 rounded-3 bg-light border d-flex flex-column gap-2">
                {custError && <div className="text-danger small fw-semibold" style={{ fontSize: '11.5px' }}>{custError}</div>}
                <div>
                  <label className="form-label small text-secondary mb-0.5" style={{ fontSize: '11px' }}>Customer Name (Optional)</label>
                  <input
                    type="text"
                    className="form-control form-control-sm rounded-2"
                    placeholder="Enter customer name"
                    value={custNameInput}
                    onChange={(e) => setCustNameInput(e.target.value)}
                  />
                </div>
                <div>
                  <label className="form-label small text-secondary mb-0.5" style={{ fontSize: '11px' }}>Customer Mobile (Optional)</label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    className="form-control form-control-sm rounded-2"
                    placeholder="Enter 10-digit mobile number"
                    value={custPhoneInput}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, '').slice(0, 10);
                      setCustPhoneInput(digits);
                      if (custError) setCustError('');
                    }}
                  />
                </div>
                <div className="d-flex justify-content-end gap-2 mt-1">
                  <button
                    type="button"
                    disabled={custSaving}
                    onClick={() => { setEditingCustomer(false); setCustError(''); }}
                    className="btn btn-sm btn-outline-secondary rounded-pill px-3"
                    style={{ fontSize: '11.5px' }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={custSaving}
                    onClick={async () => {
                      const cleanedPhone = String(custPhoneInput || '').replace(/\D/g, '').slice(0, 10);
                      if (cleanedPhone && cleanedPhone.length !== 10) {
                        setCustError('Mobile number must be exactly 10 digits.');
                        return;
                      }
                      setCustError('');
                      setCustSaving(true);
                      try {
                        const { staffJson } = await import('../../services/adminApi');
                        const updated = await staffJson(`/orders/${ord.id}/`, {
                          method: 'PATCH',
                          body: JSON.stringify({
                            customer_name: custNameInput.trim(),
                            customer_phone: cleanedPhone,
                          }),
                        });
                        if (updated) {
                          setCurrentOrder(updated);
                          if (onOrderUpdated) onOrderUpdated(updated);
                          window.dispatchEvent(new CustomEvent('foodie_orders_updated'));
                        }
                        setEditingCustomer(false);
                      } catch (err) {
                        setCustError(err?.message || 'Failed to update customer details.');
                      } finally {
                        setCustSaving(false);
                      }
                    }}
                    className="btn btn-sm btn-danger rounded-pill px-3 fw-bold"
                    style={{ fontSize: '11.5px' }}
                  >
                    {custSaving ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </div>
            )}
            <div className="mb-2 d-flex align-items-center justify-content-between flex-wrap gap-1">
              <span className="text-secondary">Payment Status:</span>
              {isPaid ? (
                <span className="badge bg-success-subtle text-success border border-success-subtle rounded-pill px-2.5 py-1 fw-bold" style={{ fontSize: '11px' }}>
                  {String(ord.payment_status || '').toUpperCase() === 'COUNTER_PAID' ? 'Counter Paid' : 'Paid'}
                </span>
              ) : (String(ord.payment_status || '').toUpperCase() === 'PENDING' || String(ord.payment_method || '').toUpperCase() === 'UPI') ? (
                <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle rounded-pill px-2.5 py-1 fw-bold" style={{ fontSize: '11px' }}>
                  Pending Verification (UPI)
                </span>
              ) : (
                <span className="fw-semibold text-danger" style={{ fontSize: '12px' }}>
                  Unpaid
                </span>
              )}
            </div>
            <div className="mb-2 d-flex align-items-center justify-content-between">
              <span className="text-secondary">Payment Method:</span>
              <strong>{formatPaymentMethod(currentOrder)}</strong>
            </div>
            <div className="d-flex align-items-center justify-content-between">
              <span className="text-secondary d-inline-flex align-items-center gap-1.5">
                <FiClock size={13} className="text-muted flex-shrink-0" />
                <span>Date & Time:</span>
              </span>
              <strong className="text-dark">{[ord.date, ord.time].filter(Boolean).join(' ') || '—'}</strong>
            </div>
          </div>
        </div>
      </div>

      {/* Dedicated View More Coupons Popup */}
      <AvailableCouponsModal
        isOpen={isCouponsModalOpen}
        onClose={() => setIsCouponsModalOpen(false)}
        coupons={availableCoupons}
        loading={couponsLoading}
        currentOrder={currentOrder}
        onApplyCoupon={async (code) => {
          await handleApplyCoupon(code);
        }}
        onRemoveCoupon={async (code) => {
          await handleRemoveCoupon(code);
        }}
        isProcessing={couponLoading}
      />

      {/* Universal Two-Section Payment Modal */}
      {isPaymentModalOpen && (
        <PaymentModal
          isOpen={isPaymentModalOpen}
          onClose={() => {
            setIsPaymentModalOpen(false);
            setPaymentError('');
          }}
          orderDetails={paymentOrderDetails}
          onConfirmPayment={handleConfirmPayment}
          loading={paymentProcessing}
          error={paymentError}
          isStaff={isAdmin}
        />
      )}

      {/* Custom Foodie Order Rejection Modal */}
      {isRejectionModalOpen && (
        <OrderRejectionModal
          isOpen={isRejectionModalOpen}
          onClose={() => {
            setIsRejectionModalOpen(false);
            setRejectionError('');
          }}
          order={currentOrder}
          onConfirmReject={handleConfirmRejection}
          loading={rejectionLoading}
          error={rejectionError}
        />
      )}

      {/* Manual Refund Management Modal */}
      {isRefundModalOpen && (
        <ManualRefundModal
          isOpen={isRefundModalOpen}
          onClose={() => {
            setIsRefundModalOpen(false);
            setRefundError('');
          }}
          order={currentOrder}
          onConfirmRefund={handleConfirmRefund}
          loading={refundLoading}
          error={refundError}
        />
      )}
    </Modal>
  );
};
export default OrderDetailsModal;
