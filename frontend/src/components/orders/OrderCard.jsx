import React, { useState } from 'react';
import Badge from '../common/Badge';
import formatCurrency from '../../utils/formatCurrency';
import { FiClock, FiLayers, FiEye, FiShoppingBag, FiChevronDown, FiChevronRight } from 'react-icons/fi';
import { FaWhatsapp } from 'react-icons/fa';
import { shareBillViaWhatsApp } from '../../utils/invoiceEngine';
import { formatOrderDisplayNumber } from '../../utils/orderNumber';

export const OrderCard = ({
  order,
  suborders = [],
  isExpanded = false,
  onToggleExpand,
  onViewDetails,
  onViewEBill
}) => {
  const itemsSummary = (order.items || []).map((i) => `${i.name} x${i.quantity}`).join(', ');

  const isSelfService = String(order.orderType || order.order_type || order.source || '').toUpperCase().includes('SELF_SERVICE') || 
    String(order.orderType || order.order_type || '').toLowerCase().includes('self service') ||
    String(order.table || '').toLowerCase() === 'self service';
  const isTakeaway = !isSelfService && (String(order.orderType || order.order_type || order.source || '').toUpperCase().includes('TAKEAWAY') || 
    String(order.table || '').toLowerCase() === 'takeaway');
  
  const rawTable = order.table ? String(order.table).replace(/^(table\s*|t-?)/i, '').trim() : '';
  const displayTable = rawTable ? `T${rawTable.padStart(2, '0')}` : (order.table || '');
  const dinerCount = order.diners ?? order.number_of_diners ?? null;
  const dinerLabel = dinerCount ? `${dinerCount} ${Number(dinerCount) === 1 ? 'Diner' : 'Diners'}` : null;
  const hasSuborders = Array.isArray(suborders) && suborders.length > 0;

  const isOrderPaid = isSelfService || String(order.paymentStatus || order.payment_status || '').toUpperCase() === 'PAID' || String(order.paymentStatus || order.payment_status || '').toUpperCase() === 'COUNTER_PAID' || order.is_paid || order.isPaid;
  const isOrderCompleted = String(order.status || '').toUpperCase() === 'COMPLETED' || String(order.status || '').toUpperCase() === 'SETTLED' || isOrderPaid;
  const rawCustomerDigits = String(order.customerPhone || order.customer_phone || order.phone || order.customer?.phone || '').replace(/\D/g, '');
  const hasCustomerPhone = rawCustomerDigits.length >= 10;

  return (
    <div className="card rounded-3 shadow-sm p-4 bg-white foodie-card mb-3">
      <div className="d-flex flex-column flex-sm-row justify-content-between align-items-start align-items-sm-center border-bottom pb-3 mb-3 gap-2">
        <div className="d-flex align-items-center gap-2 flex-wrap">
          {hasSuborders && (
            <button
              type="button"
              onClick={onToggleExpand}
              className="btn btn-sm btn-outline-secondary rounded-pill py-0.5 px-2 fw-semibold d-inline-flex align-items-center gap-1 shadow-xs"
              style={{ fontSize: '11px', borderColor: '#cbd5e1' }}
              title={isExpanded ? "Collapse Suborders" : "Expand Suborders"}
              aria-label={isExpanded ? "Collapse Suborders" : "Expand Suborders"}
            >
              {isExpanded ? <FiChevronDown size={14} className="text-danger" /> : <FiChevronRight size={14} />}
              <span>{suborders.length} {suborders.length === 1 ? 'Suborder' : 'Suborders'}</span>
            </button>
          )}
          <div>
            <div className="fw-bold text-dark fs-5">Order #{formatOrderDisplayNumber(order, order.id)}</div>
            <div className="text-muted small" style={{ fontSize: '11px' }}>
              Branch: {order.branchName || order.branch_name || (order.branchId || order.branch ? `Branch #${order.branchId || order.branch}` : 'KB Headquarters')}
            </div>
          </div>
          <div className="text-muted small d-flex align-items-center gap-1.5 ms-sm-2">
            <FiClock size={13} className="flex-shrink-0" />
            <span>{order.date} at {order.time}</span>
          </div>
        </div>
        <Badge status={order.status} />
      </div>

      <div className="row align-items-center">
        <div className="col-12 col-md-8 mb-3 mb-md-0">
          {isSelfService ? (
            <div className="text-secondary small fw-semibold d-flex align-items-center gap-1.5">
              <span className="badge bg-success-subtle text-success fw-bold px-2 py-0.5" style={{ fontSize: '11px', letterSpacing: '0.5px' }}>
                SELF SERVICE
              </span>
            </div>
          ) : isTakeaway ? (
            <div className="text-secondary small fw-semibold d-flex align-items-center gap-1.5">
              <FiShoppingBag className="text-danger" size={15} />
              <span className="badge bg-danger-subtle text-danger fw-bold px-2 py-0.5" style={{ fontSize: '11px', letterSpacing: '0.5px' }}>
                TAKEAWAY
              </span>
            </div>
          ) : (
            <div className="text-secondary small fw-semibold d-flex align-items-center gap-1">
              <FiLayers size={14} className="text-secondary" />
              <span>TABLE: <strong className="text-dark">{displayTable}</strong></span>
              {dinerLabel && (
                <>
                  <span className="text-muted mx-1">·</span>
                  <span className="text-secondary">{dinerLabel}</span>
                </>
              )}
            </div>
          )}
          <div className="fw-bold text-dark text-truncate mt-2" style={{ maxWidth: '400px' }}>
            {itemsSummary}
          </div>
          <div className="text-muted small mt-1 d-flex align-items-center gap-1.5 flex-wrap">
            <span>Source: <strong>{isSelfService ? 'Self Service' : isTakeaway ? 'Takeaway' : (order.source || 'Dine-In')}</strong></span>
            <span>|</span>
            <span>Payment: </span>
            {isSelfService || String(order.paymentStatus || order.payment_status || '').toUpperCase() === 'COUNTER_PAID' ? (
              <span className="fw-semibold ms-1" style={{ color: '#16A34A', fontSize: '12.5px' }}>Counter Paid</span>
            ) : String(order.paymentStatus || order.payment_status || '').toUpperCase() === 'PAID' || order.is_paid || order.isPaid ? (
              <span className="badge rounded-pill fw-semibold px-2.5 py-1 d-inline-flex align-items-center gap-1.5" style={{ fontSize: '11px', backgroundColor: '#DCFCE7', color: '#16A34A', border: '1px solid #BBF7D0' }}>
                <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#16A34A' }} />
                Paid
              </span>
            ) : (String(order.paymentStatus || order.payment_status || '').toUpperCase() === 'PENDING' || String(order.payment_method || '').toUpperCase() === 'UPI') ? (
              <span className="badge rounded-pill fw-semibold px-2.5 py-1 d-inline-flex align-items-center gap-1.5" style={{ fontSize: '11px', backgroundColor: '#FEF3C7', color: '#B45309', border: '1px solid #FCD34D' }}>
                <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#D97706' }} />
                Pending Verification
              </span>
            ) : (
              <span className="badge rounded-pill fw-semibold px-2.5 py-1 d-inline-flex align-items-center gap-1.5" style={{ fontSize: '11px', backgroundColor: '#FEE2E2', color: '#DC2626', border: '1px solid #FECACA' }}>
                <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#DC2626' }} />
                Unpaid
              </span>
            )}
          </div>
        </div>

        <div className="col-12 col-md-4 text-start text-md-end">
          <div className="text-secondary small">Total Amount</div>
          <h4 className="fw-bold text-danger mt-1 mb-3">{formatCurrency(order.total)}</h4>
          <div className="d-flex align-items-center justify-content-start justify-content-md-end flex-wrap" style={{ gap: '10px' }}>
            {(isOrderCompleted || isOrderPaid) && (
              <button 
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const res = shareBillViaWhatsApp(order);
                  if (!res.success) {
                    window.alert(res.reason || 'Customer mobile number required.');
                  }
                }}
                disabled={!hasCustomerPhone}
                className={`btn ${hasCustomerPhone ? 'btn-outline-success' : 'btn-outline-secondary opacity-50'} btn-sm rounded-pill px-3 py-1.5 fw-bold d-inline-flex align-items-center justify-content-center gap-1.5`}
                style={{ fontSize: '12px', height: '32px' }}
                title={!hasCustomerPhone ? "Customer mobile number required." : "Share Tax Invoice via WhatsApp"}
                data-testid="ordercard-whatsapp-btn"
              >
                <FaWhatsapp size={13} className="flex-shrink-0" />
                <span>WhatsApp Bill</span>
              </button>
            )}
            <button 
              type="button"
              onClick={(e) => { e.stopPropagation(); if(onViewEBill) onViewEBill(order); }}
              className="btn btn-outline-danger btn-sm rounded-pill px-3 py-1.5 fw-bold d-inline-flex align-items-center justify-content-center gap-2"
              style={{ fontSize: '12px', height: '32px' }}
              title="View E-Bill"
            >
              <FiEye size={13} className="flex-shrink-0" />
              <span>View Bill</span>
            </button>
            <button 
              onClick={() => onViewDetails(order)} 
              className="btn btn-danger btn-sm rounded-pill px-3.5 py-1.5 fw-bold text-white shadow-xs d-inline-flex align-items-center justify-content-center"
              style={{ backgroundColor: 'var(--primary-color)', borderColor: 'var(--primary-color)', fontSize: '12px', minWidth: '60px', height: '32px' }}
            >
              View Details
            </button>
          </div>
        </div>
      </div>

      {/* Expandable Suborders Breakdown in Card View */}
      {hasSuborders && isExpanded && (
        <div 
          className="mt-3 pt-3 border-top" 
          style={{ 
            backgroundColor: '#f8fafc', 
            margin: '1rem -1.5rem -1.5rem -1.5rem', 
            padding: '1rem 1.5rem', 
            borderBottomLeftRadius: '0.5rem', 
            borderBottomRightRadius: '0.5rem',
            borderTop: '1px dashed #cbd5e1'
          }}
        >
          <div className="small fw-bold text-secondary mb-2 d-flex align-items-center gap-1">
            <span>Suborders</span>
            <span className="badge bg-secondary-subtle text-secondary rounded-pill">{suborders.length}</span>
          </div>
          <div className="d-flex flex-column gap-2">
            {suborders.map((sub, idx) => {
              const isLast = idx === suborders.length - 1;
              const subDisplayNo = formatOrderDisplayNumber(sub, sub.id);
              const isSubCounterPaid = isSelfService || String(sub.paymentStatus || sub.payment_status || '').toUpperCase() === 'COUNTER_PAID';
              const isSubPaid = isSubCounterPaid || String(sub.paymentStatus || sub.payment_status || '').toUpperCase() === 'PAID' || sub.is_paid || sub.isPaid;
              const subItemsCount = sub.items_count !== undefined ? sub.items_count : (sub.items ? sub.items.length : null);
              const subTime = sub.time || (sub.created_at ? new Date(sub.created_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }) : '');

              const isOrderPaid = isSelfService || String(order.paymentStatus || order.payment_status || '').toUpperCase() === 'PAID' || String(order.paymentStatus || order.payment_status || '').toUpperCase() === 'COUNTER_PAID' || order.is_paid || order.isPaid;
  const isOrderCompleted = String(order.status || '').toUpperCase() === 'COMPLETED' || String(order.status || '').toUpperCase() === 'SETTLED' || isOrderPaid;
  const rawCustomerDigits = String(order.customerPhone || order.customer_phone || order.phone || order.customer?.phone || '').replace(/\D/g, '');
  const hasCustomerPhone = rawCustomerDigits.length >= 10;

  return (
                <div 
                  key={sub.id || idx}
                  className="d-flex flex-column flex-sm-row align-items-start align-items-sm-center justify-content-between p-2.5 rounded-2 bg-white border shadow-xs gap-2"
                  style={{ borderLeft: '3px solid var(--primary-color, #F20D2D)' }}
                >
                  <div className="d-flex align-items-center gap-2 flex-wrap">
                    <span className="font-monospace fw-bold text-muted" style={{ fontSize: '13px', color: '#94a3b8' }}>
                      {isLast ? '└──' : '├──'}
                    </span>
                    <span className="badge bg-secondary-subtle text-dark border fw-bold font-monospace" style={{ fontSize: '11px' }}>
                      #{subDisplayNo}
                    </span>
                    {subTime && (
                      <span className="text-muted small d-flex align-items-center gap-1.5">
                        <FiClock size={12} className="flex-shrink-0" />
                        <span>{subTime}</span>
                      </span>
                    )}
                    {subItemsCount !== null && (
                      <span className="text-secondary small">({subItemsCount} {subItemsCount === 1 ? 'item' : 'items'})</span>
                    )}
                  </div>
                  <div className="d-flex align-items-center gap-2 w-100 w-sm-auto justify-content-between justify-content-sm-end">
                    <span className="fw-bold text-dark font-monospace" style={{ fontSize: '13px' }}>
                      {formatCurrency(sub.total ?? sub.total_amount ?? 0)}
                    </span>
                    <Badge status={sub.status} />
                    {isSubCounterPaid ? (
                      <span className="fw-semibold ms-1" style={{ color: '#16A34A', fontSize: '11px' }}>Counter Paid</span>
                    ) : isSubPaid ? (
                      <span className="fw-semibold ms-1" style={{ color: '#16A34A', fontSize: '11px' }}>Paid</span>
                    ) : (
                      <span className="badge bg-secondary-subtle text-secondary rounded-pill px-2 py-0.5" style={{ fontSize: '10px' }}>Unpaid</span>
                    )}
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onViewDetails(sub); }}
                      className="btn btn-sm btn-outline-secondary rounded-pill px-2 py-0.5 shadow-xs"
                      style={{ fontSize: '11px' }}
                      title="View Suborder Details"
                    >
                      Details
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
export default OrderCard;
