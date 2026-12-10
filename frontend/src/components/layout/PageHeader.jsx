import React from 'react';
import { useNavigate } from 'react-router-dom';
import { FiChevronLeft } from 'react-icons/fi';

export const PageHeader = ({
  title,
  subtitle,
  showBackButton = false,
  backUrl,
  onBack,
  actions,
  className = ""
}) => {
  const navigate = useNavigate();

  const handleBack = () => {
    if (onBack) {
      onBack();
    } else if (backUrl) {
      navigate(backUrl);
    } else {
      navigate(-1);
    }
  };

  return (
    <div className={`d-flex flex-wrap justify-content-between align-items-center mb-4 pb-3 border-bottom gap-3 ${className}`}>
      <div className="d-flex align-items-center gap-3 min-w-0">
        {showBackButton && (
          <button 
            type="button"
            onClick={handleBack} 
            className="btn btn-light rounded-circle p-0 border d-inline-flex align-items-center justify-content-center flex-shrink-0"
            style={{ width: '36px', height: '36px' }}
            title="Back"
            aria-label="Go back"
          >
            <FiChevronLeft size={20} />
          </button>
        )}
        <div className="min-w-0">
          <h3 className="fw-bold text-dark mb-0" style={{ lineHeight: 1.25 }}>{title}</h3>
          {subtitle && (
            <p 
              className="text-secondary small mb-0 mt-0.5 text-truncate" 
              style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}
              title={typeof subtitle === 'string' ? subtitle : undefined}
            >
              {subtitle}
            </p>
          )}
        </div>
      </div>
      {actions && (
        <div
          className="d-flex align-items-center gap-2 flex-wrap justify-content-start justify-content-lg-end"
          style={{ minWidth: 0, maxWidth: '100%', flex: '1 1 320px' }}
        >
          {actions}
        </div>
      )}
    </div>
  );
};
export default PageHeader;
