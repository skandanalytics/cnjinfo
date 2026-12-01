import React, { useState } from 'react';
import { FiEdit2, FiEye, FiTrash2 } from 'react-icons/fi';
import TakeOrderIcon from '../common/TakeOrderIcon';

export function getShortTableNumber(val) {
  if (!val && val !== 0) return '1';
  const str = String(val).trim();
  const digits = str.replace(/\D/g, '');
  if (digits) {
    return String(parseInt(digits, 10));
  }
  return str;
}

export const TableCard = ({
  table,
  onSelect,
  onStatusChange,
  onEdit,
  onDelete,
  onTrackOrder,
  onOrderAgain,
  onViewQR,
  isAdmin = false,
  showActions = true,
  hasDishes = true,
  hasActiveOrder = false
}) => {
  const [isHovered, setIsHovered] = useState(false);

  const canManage = Boolean(isAdmin && showActions);
  const isOccupied = table.status === 'Occupied' || hasActiveOrder || Boolean(table.has_active_order) || Boolean(table.is_occupied);
  const isReserved = table.status === 'Reserved';
  const isReadyToClean = table.status === 'Ready to Clean' || table.status === 'Ready To Clean';
  const isInactive = table.is_active === false;

  const currentStatus = isOccupied ? 'Occupied' : isReserved ? 'Reserved' : isReadyToClean ? 'Ready To Clean' : (table.status || 'Available');
  const rawNum = table.number || table.table_number || table.id || '';
  const displayTableNum = getShortTableNumber(rawNum);
  const capacity = table.capacity || table.seats || 4;

  // IMPORTANT: SHOW ONLY Order ID (e.g. "Order #940").
  // DO NOT SHOW customer name, phone, email, session owner, payment status, order value, order metadata, or internal IDs.
  const rawOrderId = table.active_order?.display_order_number ||
    table.active_order?.order_number ||
    table.active_order?.id ||
    table.active_order_id ||
    (table.current_session && String(table.current_session).startsWith('Order #') ? table.current_session.replace('Order #', '').trim() : null);
  const displayOrderId = isOccupied && rawOrderId ? `Order #${rawOrderId}` : null;

  // Distinct color themes: Available (Soft Green) vs Occupied (Soft Red) vs Others
  const statusConfig = {
    Available: { bg: '#F0FDF4', border: '#BBF7D0', text: '#16A34A', badgeBg: '#DCFCE7' },
    Occupied: { bg: '#FEF2F2', border: '#FECACA', text: '#DC2626', badgeBg: '#FEE2E2' },
    Reserved: { bg: '#FFFBEB', border: '#FDE68A', text: '#D97706', badgeBg: '#FEF3C7' },
    'Ready To Clean': { bg: '#F5F3FF', border: '#DDD6FE', text: '#7C3AED', badgeBg: '#EDE9FE' },
  }[currentStatus] || { bg: '#F8FAFC', border: '#E2E8F0', text: '#64748B', badgeBg: '#F1F5F9' };

  // ==========================================
  // EMPLOYEE / STAFF VIEW (Sprint I & Master Hotfix Mode)
  // Simplified, zero QR clutter, zero management actions
  // Hover: subtle elevation only, zero layout shifts, zero network calls
  // ==========================================
  if (!canManage) {
    return (
      <div
        className={`card shadow-xs position-relative d-flex flex-column justify-content-between table-card-employee ${isInactive ? 'opacity-75' : ''}`}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onClick={() => {
          if (!isInactive && onSelect) {
            onSelect(table);
          }
        }}
        style={{
          minHeight: isOccupied ? '150px' : '142px',
          borderRadius: '12px',
          backgroundColor: statusConfig.bg,
          border: `1.5px solid ${isHovered ? statusConfig.text : statusConfig.border}`,
          boxShadow: isHovered ? '0 4px 12px rgba(0, 0, 0, 0.08)' : undefined,
          transform: 'none',
          padding: '10px 10px 8px 10px',
          cursor: isInactive ? 'not-allowed' : 'pointer',
          userSelect: 'none',
          overflow: 'hidden',
          transition: 'box-shadow 0.15s ease-in-out, border-color 0.15s ease-in-out'
        }}
        title={`Table ${displayTableNum} (${currentStatus})`}
      >
        {/* Top row: Seats count on Left, Blank on Right (Zero QR for Employee) */}
        <div className="d-flex justify-content-between align-items-center w-100">
          <span className="badge rounded-pill fw-medium text-secondary bg-white border shadow-2xs" style={{ fontSize: '11px' }}>
            {capacity} Seats
          </span>
          <span />
        </div>

        {/* Center: Large Table Number & Status Dot (Available) OR Order ID (Occupied) */}
        <div className="d-flex flex-column align-items-center justify-content-center flex-grow-1 my-auto py-1">
          <span 
            className="fw-bold" 
            style={{ 
              fontSize: '28px', 
              letterSpacing: '-0.5px',
              color: statusConfig.text,
              lineHeight: 1,
              whiteSpace: 'nowrap'
            }}
          >
            {displayTableNum}
          </span>
          {displayOrderId && (
            <span className="badge bg-danger-subtle text-danger fw-semibold" style={{ fontSize: '10.5px', maxWidth: '90%', marginTop: '8px' }}>
              {displayOrderId}
            </span>
          )}
          {!isOccupied && (
            <span 
              className="status-dot" 
              style={{ fontSize: '8px', color: statusConfig.text, marginTop: '6px', lineHeight: 1 }}
              title="Available"
            >
              ●
            </span>
          )}
        </div>

        {/* Bottom: Action row for Employee */}
        <div 
          className="d-flex align-items-center justify-content-center w-100 pt-2.5 pb-0.5 mt-auto border-top" 
          style={{ borderColor: `${statusConfig.border}80` }}
          onClick={(e) => e.stopPropagation()}
        >
          {isOccupied ? (
            <div className="d-flex align-items-center gap-1.5 w-100">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (onTrackOrder) onTrackOrder(table);
                }}
                className="btn btn-sm btn-white border flex-grow-1 rounded-pill fw-semibold py-1 shadow-2xs d-flex align-items-center justify-content-center gap-1 text-dark"
                style={{ fontSize: '11.5px', backgroundColor: '#FFFFFF' }}
              >
                <FiEye size={12} className="text-muted" />
                <span>Track</span>
              </button>
              {onOrderAgain && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOrderAgain(table);
                  }}
                  className="btn btn-sm btn-danger rounded-pill fw-semibold py-1 px-2.5 shadow-2xs d-flex align-items-center justify-content-center gap-1 text-white"
                  style={{ fontSize: '11.5px', backgroundColor: '#F20D2D', borderColor: '#F20D2D' }}
                  title="Add Items / Continue Order"
                >
                  <TakeOrderIcon size={12} />
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (onSelect) onSelect(table);
              }}
              className="btn btn-sm btn-success rounded-pill w-100 fw-semibold py-1 shadow-2xs d-flex align-items-center justify-content-center gap-1 text-white"
              style={{ fontSize: '11.5px', backgroundColor: '#16A34A', borderColor: '#16A34A' }}
            >
              <TakeOrderIcon size={12} />
              <span>Take Order</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  // ==========================================
  // CERTIFIED ADMIN / SUPER ADMIN VIEW
  // Available Table:
  // - Top Left: Seats count (e.g. 4 Seats)
  // - Top Right: QR Code icon (Admin/Super Admin only)
  // - Center: Large Table Number (e.g. 01)
  // - Background: Soft green (#F0FDF4) with border (#BBF7D0)
  // - Bottom: Action Buttons (Edit, View, Delete)
  // - NO "Table" text header, NO "Available" badge
  // Occupied Table:
  // - Top Left: Seats count
  // - Top Right: Blank / No QR icon
  // - Center: Large Table Number
  // - Background: Soft red (#FEF2F2) with border (#FECACA)
  // - Info Area: Display Order ID only (e.g. "Order #403")
  // - NO customer name, NO customer phone, NO "Occupied" badge
  // - Bottom: Action Buttons (View Order, Order Again / Take Order)
  // ==========================================
  return (
    <div
      className={`card shadow-xs position-relative d-flex flex-column justify-content-between table-card-admin ${isInactive ? 'opacity-75' : ''}`}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onClick={() => {
        if (!isInactive && onSelect) {
          onSelect(table);
        }
      }}
      style={{
        minHeight: isOccupied ? '154px' : '146px',
        borderRadius: '12px',
        backgroundColor: statusConfig.bg,
        border: `1.5px solid ${isHovered ? statusConfig.text : statusConfig.border}`,
        boxShadow: isHovered ? '0 4px 12px rgba(0, 0, 0, 0.08)' : undefined,
        transform: 'none',
        padding: '10px 10px 8px 10px',
        cursor: isInactive ? 'not-allowed' : 'pointer',
        userSelect: 'none',
        overflow: 'hidden',
        transition: 'box-shadow 0.15s ease-in-out, border-color 0.15s ease-in-out'
      }}
      title={`Table ${displayTableNum} (${currentStatus})`}
    >
      {/* Top action row: Seats Count on Left, QR Icon on Right (Available Only for Admin) */}
      <div className="d-flex justify-content-between align-items-center w-100">
        <span className="badge rounded-pill fw-medium text-secondary bg-white border shadow-2xs" style={{ fontSize: '11px', padding: '3px 8px' }}>
          {capacity} Seats
        </span>

        {/* QR Code Icon: Visible on Available Tables for Admin / Super Admin with proper padding */}
        {!isOccupied && onViewQR ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onViewQR(table);
            }}
            className="btn btn-sm btn-link text-primary p-0 border-0 table-qr-btn d-inline-flex align-items-center justify-content-center"
            title="View Table QR Code"
            aria-label="View QR Code"
            data-testid="table-qr-btn"
            style={{ fontSize: '15px', lineHeight: 1, padding: '2px', width: '22px', height: '22px' }}
          >
            <i className="bi bi-qr-code" />
          </button>
        ) : (
          <span style={{ width: '22px', height: '22px' }} />
        )}
      </div>

      {/* Center: Large Table Number & Status Dot (Available) OR Order ID (Occupied) */}
      <div className="d-flex flex-column align-items-center justify-content-center flex-grow-1 my-auto py-1">
        <span
          className="fw-bold"
          style={{
            fontSize: '28px',
            letterSpacing: '-0.5px',
            color: statusConfig.text,
            lineHeight: 1,
            whiteSpace: 'nowrap'
          }}
        >
          {displayTableNum}
        </span>

        {/* Occupied: Order ID ONLY with 8-10px separation. Redundant 'Occupied' text is completely removed */}
        {isOccupied && displayOrderId && (
          <span className="badge bg-danger-subtle text-danger fw-semibold" style={{ fontSize: '10.5px', maxWidth: '95%', marginTop: '8px' }}>
            {displayOrderId}
          </span>
        )}

        {/* Available: Status Dot (●) below table number */}
        {!isOccupied && (
          <span 
            className="status-dot" 
            style={{ fontSize: '8px', color: statusConfig.text, marginTop: '6px', lineHeight: 1 }}
            title="Available"
          >
            ●
          </span>
        )}
      </div>

      {/* Bottom Action Buttons: Edit, View, Delete / Order Again */}
      <div 
        className="d-flex align-items-center justify-content-center gap-2 w-100 pt-2.5 pb-0.5 mt-auto border-top" 
        style={{ borderColor: `${statusConfig.border}80` }}
        onClick={(e) => e.stopPropagation()}
      >
        {onEdit && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onEdit(table);
            }}
            className="btn btn-sm bg-white rounded-circle p-0 d-inline-flex align-items-center justify-content-center shadow-2xs border text-secondary table-edit-btn"
            style={{ width: '28px', height: '28px', minWidth: '28px', minHeight: '28px', flexShrink: 0, borderRadius: '50%', borderColor: '#CBD5E1' }}
            title="Edit Table"
            aria-label="Edit Table"
          >
            <FiEdit2 size={12} className="text-muted" />
          </button>
        )}

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (isOccupied && onTrackOrder) {
              onTrackOrder(table);
            } else if (!isOccupied && onSelect) {
              onSelect(table);
            } else if (onTrackOrder) {
              onTrackOrder(table);
            }
          }}
          className="btn btn-sm bg-white rounded-circle p-0 d-inline-flex align-items-center justify-content-center shadow-2xs border text-secondary table-view-btn"
          style={{ width: '28px', height: '28px', minWidth: '28px', minHeight: '28px', flexShrink: 0, borderRadius: '50%', borderColor: '#CBD5E1' }}
          title={isOccupied ? "View Order Details" : "Take Order"}
          aria-label={isOccupied ? "View Order Details" : "Take Order"}
        >
          <FiEye size={13} className="text-muted" />
        </button>

        {isOccupied && onOrderAgain && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOrderAgain(table);
            }}
            className="btn btn-sm bg-white rounded-circle p-0 d-inline-flex align-items-center justify-content-center shadow-2xs border text-secondary table-order-again-btn"
            style={{ width: '28px', height: '28px', minWidth: '28px', minHeight: '28px', flexShrink: 0, borderRadius: '50%', borderColor: '#CBD5E1' }}
            title="Order Again / Continue"
            aria-label="Order Again"
          >
            <TakeOrderIcon size={13} className="text-danger" />
          </button>
        )}

        {!isOccupied && onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(table);
            }}
            className="btn btn-sm bg-white rounded-circle p-0 d-inline-flex align-items-center justify-content-center shadow-2xs border text-danger table-delete-btn"
            style={{ width: '28px', height: '28px', minWidth: '28px', minHeight: '28px', flexShrink: 0, borderRadius: '50%', borderColor: '#CBD5E1' }}
            title="Delete Table"
            aria-label="Delete Table"
          >
            <FiTrash2 size={12} />
          </button>
        )}
      </div>
    </div>
  );
};

export default TableCard;
