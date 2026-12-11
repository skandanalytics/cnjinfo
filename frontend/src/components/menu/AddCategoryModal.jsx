import React, { useState } from 'react';
import Modal from '../common/Modal';
import Input from '../common/Input';
import Toggle from '../common/Toggle';
import Button from '../common/Button';
import { extractApiErrorMessage } from '../../utils/errorUtils';

export const AddCategoryModal = ({
  isOpen,
  onClose,
  onAdd,
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [timingEnabled, setTimingEnabled] = useState(false);
  const [availableFrom, setAvailableFrom] = useState('');
  const [availableTo, setAvailableTo] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMsg('Please enter a category name.');
      return;
    }
    if (/^\d+$/.test(trimmedName)) {
      setErrorMsg('Category name cannot be numeric only.');
      return;
    }

    if (['all', 'all categories', 'all category'].includes(trimmedName.toLowerCase())) {
      setErrorMsg('"All Categories" is an aggregate view and cannot be created as a category.');
      return;
    }

    if (!timingEnabled) {
      setErrorMsg('Please enable Category Timing and configure Start Time and End Time.');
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

    setErrorMsg('');
    setLoading(true);
    try {
      await onAdd({
        name: name.trim(),
        description: description.trim(),
        status: isActive ? 'Active' : 'Inactive',
        timing_enabled: timingEnabled,
        available_from: timingEnabled ? availableFrom : null,
        available_to: timingEnabled ? availableTo : null,
      });
      setName('');
      setDescription('');
      setIsActive(true);
      setTimingEnabled(false);
      setAvailableFrom('');
      setAvailableTo('');
      onClose();
    } catch (err) {
      console.error('Error creating category:', err);
      const apiErr = extractApiErrorMessage(err, 'Failed to create category. Please check the entered data.');
                     
      if (apiErr && (apiErr.toLowerCase().includes('unique') || apiErr.toLowerCase().includes('already exists'))) {
        setErrorMsg('A category with this name already exists.');
      } else {
        setErrorMsg(apiErr);
      }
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
        Add Category
      </Button>
    </div>
  );

  return (
    <Modal isOpen={isOpen} title="Create New Category" onClose={onClose} footerActions={footerActions}>
      <form onSubmit={handleSubmit}>
        {errorMsg && (
          <div className="alert alert-danger py-2 small mb-3">
            {errorMsg}
          </div>
        )}

        <Input 
          label="Category Name" 
          placeholder="e.g. Pasta, Chaat, Healthy Bowls, Pizza..." 
          value={name} 
          onChange={(e) => {
            setName(e.target.value);
            if (errorMsg) setErrorMsg('');
          }} 
          required 
        />
        
        <Input 
          label="Description (Optional)" 
          placeholder="Brief description of this category" 
          value={description} 
          onChange={(e) => setDescription(e.target.value)} 
        />

        <Toggle 
          label="Set Category Active" 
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

export default AddCategoryModal;
