import React, { useState, useEffect } from 'react';
import Modal from '../common/Modal';
import Input from '../common/Input';
import Toggle from '../common/Toggle';
import Button from '../common/Button';

export const RenameCategoryModal = ({
  isOpen,
  currentCategoryName,
  currentCategoryDescription = '',
  currentCategoryActive = true,
  currentTimingEnabled = false,
  currentAvailableFrom = '',
  currentAvailableTo = '',
  onClose,
  onSave
}) => {
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryDescription, setNewCategoryDescription] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [timingEnabled, setTimingEnabled] = useState(false);
  const [availableFrom, setAvailableFrom] = useState('06:00');
  const [availableTo, setAvailableTo] = useState('11:00');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (isOpen) {
      setNewCategoryName(currentCategoryName && currentCategoryName !== 'All Categories' ? currentCategoryName : '');
      setNewCategoryDescription(currentCategoryDescription || '');
      setIsActive(currentCategoryActive !== false);
      setTimingEnabled(Boolean(currentTimingEnabled));
      setAvailableFrom(currentAvailableFrom ? String(currentAvailableFrom).slice(0, 5) : '06:00');
      setAvailableTo(currentAvailableTo ? String(currentAvailableTo).slice(0, 5) : '11:00');
      setErrorMsg('');
    }
  }, [isOpen, currentCategoryName, currentCategoryDescription, currentCategoryActive, currentTimingEnabled, currentAvailableFrom, currentAvailableTo]);

  const handleSubmit = async (e) => {
    if (e) e.preventDefault();
    if (loading) return;
    const trimmedName = newCategoryName.trim();
    if (!trimmedName) {
      setErrorMsg('Please enter a category name.');
      return;
    }
    if (/^\d+$/.test(trimmedName)) {
      setErrorMsg('Category name cannot be numeric only.');
      return;
    }

    if (['all', 'all categories', 'all category'].includes(trimmedName.toLowerCase())) {
      setErrorMsg('"All Categories" is an aggregate view and cannot be used as a category name.');
      return;
    }
    if (timingEnabled && (!availableFrom || !availableTo)) {
      setErrorMsg('Please select both Available From and Available To times.');
      return;
    }
    if (timingEnabled && availableFrom === availableTo) {
      setErrorMsg('Available From and Available To times cannot be identical.');
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      await onSave(
        newCategoryName.trim(),
        newCategoryDescription.trim(),
        isActive ? 'Active' : 'Inactive',
        {
          timing_enabled: timingEnabled,
          available_from: timingEnabled ? availableFrom : null,
          available_to: timingEnabled ? availableTo : null,
        }
      );
      onClose();
    } catch (err) {
      setErrorMsg(err.message || 'The category could not be saved.');
    } finally {
      setLoading(false);
    }
  };

  const isTimingInvalid = Boolean(timingEnabled && (!availableFrom || !availableTo || availableFrom === availableTo));

  const footerActions = (
    <div className="d-flex align-items-center justify-content-end gap-2 w-100">
      <Button
        variant="outline"
        onClick={onClose}
        disabled={loading}
        className="rounded-pill px-4 d-inline-flex align-items-center justify-content-center"
        style={{ minWidth: '132px', height: '38px' }}
      >
        Cancel
      </Button>
      <Button
        variant="primary"
        onClick={handleSubmit}
        loading={loading}
        disabled={isTimingInvalid}
        className="rounded-pill px-4 d-inline-flex align-items-center justify-content-center"
        style={{ minWidth: '132px', height: '38px' }}
      >
        Save Changes
      </Button>
    </div>
  );

  return (
    <Modal
      isOpen={isOpen}
      title={`Edit Category ${currentCategoryName ? `"${currentCategoryName}"` : ''}`}
      onClose={onClose}
      footerActions={footerActions}
    >
      <form onSubmit={handleSubmit}>
        {errorMsg && <div className="alert alert-danger py-2 small mb-3">{errorMsg}</div>}

        <Input
          label="Category Name"
          placeholder="e.g. Indian Meals, North Indian, Starters"
          value={newCategoryName}
          onChange={(e) => setNewCategoryName(e.target.value)}
          required
        />

        <Input
          label="Category Description (Optional)"
          placeholder="e.g. Authentic aromatic Indian meals, thalis and curries"
          value={newCategoryDescription}
          onChange={(e) => setNewCategoryDescription(e.target.value)}
        />

        <Toggle
          label="Category Active"
          checked={isActive}
          onChange={() => setIsActive(!isActive)}
        />

        <div className="mt-3 pt-2 border-top">
          <Toggle
            label="Enable Category Timing"
            checked={timingEnabled}
            onChange={() => setTimingEnabled(!timingEnabled)}
          />
          {timingEnabled && (
            <div className="row g-2 mt-2">
              <div className="col-6">
                <label className="form-label small fw-semibold text-secondary mb-1">Available From *</label>
                <input
                  type="time"
                  className="form-control form-control-sm rounded-3"
                  value={availableFrom}
                  onChange={(e) => { setAvailableFrom(e.target.value); setErrorMsg(''); }}
                  required
                />
              </div>
              <div className="col-6">
                <label className="form-label small fw-semibold text-secondary mb-1">Available To *</label>
                <input
                  type="time"
                  className="form-control form-control-sm rounded-3"
                  value={availableTo}
                  onChange={(e) => { setAvailableTo(e.target.value); setErrorMsg(''); }}
                  required
                />
              </div>
            </div>
          )}
        </div>
      </form>
    </Modal>
  );
};

export default RenameCategoryModal;
