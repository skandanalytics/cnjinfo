import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useBranches } from '../hooks/useBranches';

export const BranchContext = createContext(null);

export function BranchProvider({ children }) {
  const { user } = useAuth();
  const { branches, loading: branchesLoading, refreshBranches } = useBranches(user);
  const pendingBranchIdRef = useRef(null);

  const [selectedBranch, setSelectedBranchState] = useState(() => {
    try {
      const stored = sessionStorage.getItem('foodie_admin_selected_branch');
      return stored !== null ? stored : null;
    } catch {
      return null;
    }
  });

  const isSuperAdmin = useMemo(() => {
    if (!user) return false;
    return Boolean(
      user?.backendRole === 'SUPER_ADMIN' ||
      user?.role === 'SUPER_ADMIN' ||
      user?.is_superuser === true ||
      (user?.employeeCode?.toUpperCase() === 'ADMIN' && (!user?.branchId || user?.branchId === 'null' || user?.branchId === 'undefined'))
    );
  }, [user]);

  const primaryBranch = useMemo(() => {
    if (!branches || branches.length === 0) return null;
    return (
      branches.find((b) => (b.is_primary || b.isMainBranch) && (b.status === 'Active' || b.is_active !== false)) ||
      branches.find((b) => b.is_primary || b.isMainBranch) ||
      branches.find((b) => b.status === 'Active' || b.is_active !== false) ||
      branches[0]
    );
  }, [branches]);

  // Accessible active branches (fallback to all accessible branches if none marked active)
  const accessibleSingleBranch = useMemo(() => {
    if (branchesLoading || !Array.isArray(branches) || branches.length !== 1) return null;
    return branches[0];
  }, [branchesLoading, branches]);

  // Sprint H.4 & Phase 5: Default Branch Auto-Selection & Single-Branch Resolution
  useEffect(() => {
    if (branchesLoading || !branches) return;

    // Zero accessible branches: clear stale selection safely
    if (branches.length === 0) {
      if (isSuperAdmin && selectedBranch !== null) {
        setSelectedBranchState(null);
      }
      return;
    }

    // Non-superadmin is locked to assigned branch
    if (!isSuperAdmin && user?.branchId) {
      const userBranch = String(user.branchId);
      if (selectedBranch !== userBranch) {
        setSelectedBranchState(userBranch);
        try {
          sessionStorage.setItem('foodie_admin_selected_branch', userBranch);
        } catch (e) {}
      }
      return;
    }

    // Phase 5 Task 5: Exactly one accessible branch -> never use 'ALL'
    if (accessibleSingleBranch) {
      const onlyId = String(accessibleSingleBranch.id);
      if (selectedBranch !== onlyId) {
        setSelectedBranchState(onlyId);
        try {
          sessionStorage.setItem('foodie_admin_selected_branch', onlyId);
          sessionStorage.setItem('foodie_public_branch', onlyId);
        } catch (e) {}
        window.dispatchEvent(new CustomEvent('foodie_branch_selected', { detail: { branchId: onlyId } }));
      }
      return;
    }

    const stored = typeof window !== 'undefined' ? sessionStorage.getItem('foodie_admin_selected_branch') : null;

    // Fresh Login: If user has no stored branch, default to 'ALL' when multiple branches exist, or first branch
    if (stored === null || stored === undefined || stored === '') {
      const defaultId = branches.length > 1 ? 'ALL' : String((primaryBranch || branches[0]).id);
      setSelectedBranchState(defaultId);
      try {
        sessionStorage.setItem('foodie_admin_selected_branch', defaultId);
        sessionStorage.setItem('foodie_public_branch', defaultId);
      } catch (e) {}
      window.dispatchEvent(new CustomEvent('foodie_branch_selected', { detail: { branchId: defaultId } }));
      return;
    }

    // Existing User: If previous branch was 'ALL', preserve 'ALL' (do not force first branch selection)
    if (stored === 'ALL') {
      if (selectedBranch !== 'ALL') {
        setSelectedBranchState('ALL');
      }
      return;
    }

    // Existing User: If branch already selected, restore previous branch without overwriting
    const branchExists = branches.some(b => String(b.id) === String(stored));
    if (branchExists) {
      if (pendingBranchIdRef.current === stored) {
        pendingBranchIdRef.current = null;
      }
      if (selectedBranch !== stored) {
        setSelectedBranchState(stored);
      }
    } else if (isSuperAdmin) {
      if (pendingBranchIdRef.current === stored) {
        return;
      }
      // Invalidate if the branch was physically removed from DB
      setSelectedBranchState('ALL');
      try {
        sessionStorage.setItem('foodie_admin_selected_branch', 'ALL');
      } catch (e) {}
    }
  }, [branchesLoading, branches, primaryBranch, accessibleSingleBranch, isSuperAdmin, user?.branchId, selectedBranch]);

  const setBranch = useCallback((nextBranchId) => {
    if (!isSuperAdmin && user?.branchId) {
      // Non-superadmin is locked to their assigned branch
      return;
    }
    if (accessibleSingleBranch) {
      const onlyId = String(accessibleSingleBranch.id);
      if (selectedBranch !== onlyId) {
        setSelectedBranchState(onlyId);
      }
      return;
    }
    const val = String(nextBranchId || 'ALL');
    if (val === selectedBranch) {
      return;
    }
    if (val !== 'ALL' && !branches.some(b => String(b.id) === val)) {
      pendingBranchIdRef.current = val;
      refreshBranches();
    } else {
      pendingBranchIdRef.current = null;
    }
    setSelectedBranchState(val);
    try {
      sessionStorage.setItem('foodie_admin_selected_branch', val);
      if (val === 'ALL') {
        sessionStorage.setItem('foodie_public_branch', 'ALL');
      } else {
        sessionStorage.setItem('foodie_public_branch', val);
      }
    } catch (e) {}

    window.dispatchEvent(new CustomEvent('foodie_branch_selected', { detail: { branchId: val } }));
    window.dispatchEvent(new CustomEvent('foodie_tables_updated'));
    window.dispatchEvent(new CustomEvent('foodie_products_updated'));
    window.dispatchEvent(new CustomEvent('foodie_inventory_updated'));
    window.dispatchEvent(new CustomEvent('foodie_offers_updated'));
    window.dispatchEvent(new CustomEvent('foodie_orders_updated'));
  }, [isSuperAdmin, user?.branchId, selectedBranch, accessibleSingleBranch, branches, refreshBranches]);

  useEffect(() => {
    if (!isSuperAdmin && user?.branchId) {
      const userBranch = String(user.branchId);
      if (selectedBranch !== userBranch) {
        setSelectedBranchState(userBranch);
        try {
          sessionStorage.setItem('foodie_admin_selected_branch', userBranch);
        } catch (e) {}
      }
    }
  }, [isSuperAdmin, user?.branchId, selectedBranch]);

  useEffect(() => {
    const handleSync = (e) => {
      if (!isSuperAdmin && user?.branchId) return;
      const nextId = e?.detail?.branchId;
      if (nextId !== undefined && nextId !== null && String(nextId) !== String(selectedBranch)) {
        const nextStr = String(nextId);
        if (nextStr !== 'ALL' && !branches.some(b => String(b.id) === nextStr)) {
          pendingBranchIdRef.current = nextStr;
          refreshBranches();
        }
        setSelectedBranchState(nextStr);
      }
    };
    const handleStorage = (e) => {
      if (!isSuperAdmin && user?.branchId) return;
      if (e.key === 'foodie_admin_selected_branch') {
        const val = e.newValue || 'ALL';
        setSelectedBranchState(val);
      }
    };
    window.addEventListener('foodie_branch_selected', handleSync);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('foodie_branch_selected', handleSync);
      window.removeEventListener('storage', handleStorage);
    };
  }, [selectedBranch, isSuperAdmin, user?.branchId]);

  // Validate selected branch against loaded branches to prevent stale branch references
  useEffect(() => {
    if (isSuperAdmin && !branchesLoading && branches.length > 0 && selectedBranch && selectedBranch !== 'ALL') {
      const branchExists = branches.some(b => String(b.id) === String(selectedBranch));
      if (!branchExists) {
        const firstBranch = primaryBranch || branches[0];
        const fallback = firstBranch ? String(firstBranch.id) : 'ALL';
        setSelectedBranchState(fallback);
        try {
          sessionStorage.setItem('foodie_admin_selected_branch', fallback);
          sessionStorage.setItem('foodie_public_branch', fallback);
        } catch (e) {}
      }
    }
  }, [isSuperAdmin, branchesLoading, branches, primaryBranch, selectedBranch]);

  // Clear stale branch state on logout / user switch
  useEffect(() => {
    if (!user) {
      pendingBranchIdRef.current = null;
      setSelectedBranchState(null);
      try {
        sessionStorage.removeItem('foodie_admin_selected_branch');
      } catch (e) {}
    }
  }, [user]);

  // Determine working branch ID for given mode (aggregation vs operational)
  const getWorkingBranchId = useCallback((isAggregation = false) => {
    if (!isSuperAdmin && user?.branchId) {
      return String(user.branchId);
    }
    if (branchesLoading && (!branches || branches.length === 0)) {
      return selectedBranch || null;
    }
    if (!branchesLoading && (!branches || branches.length === 0)) {
      return null;
    }
    if (accessibleSingleBranch) {
      return String(accessibleSingleBranch.id);
    }
    if (selectedBranch === 'ALL') {
      return 'ALL';
    }
    if (selectedBranch) {
      return String(selectedBranch);
    }
    return 'ALL';
  }, [isSuperAdmin, user?.branchId, selectedBranch, branchesLoading, branches, accessibleSingleBranch]);

  // Determine human-readable working branch name
  const getWorkingBranchName = useCallback((isAggregation = false) => {
    if (!isSuperAdmin && user?.branchId) {
      const assignedObj = branches.find(b => String(b.id) === String(user?.branchId));
      return user?.branchName || assignedObj?.name || 'Assigned Branch';
    }
    if (branchesLoading && (!branches || branches.length === 0)) {
      return 'Loading...';
    }
    if (!branchesLoading && (!branches || branches.length === 0)) {
      return 'No Branch';
    }
    if (accessibleSingleBranch) {
      return accessibleSingleBranch.name;
    }
    if (selectedBranch === 'ALL') {
      return 'All Branches';
    }
    if (selectedBranch) {
      const match = branches.find(b => String(b.id) === String(selectedBranch));
      return match ? match.name : `Branch #${selectedBranch}`;
    }
    return primaryBranch?.name || 'All Branches';
  }, [isSuperAdmin, user?.branchName, user?.branchId, selectedBranch, branches, branchesLoading, accessibleSingleBranch, primaryBranch]);

  const workingBranchId = useMemo(() => {
    return getWorkingBranchId(true);
  }, [getWorkingBranchId]);

  const workingBranchName = useMemo(() => {
    return getWorkingBranchName(true);
  }, [getWorkingBranchName]);

  const hasBranches = useMemo(() => {
    return branchesLoading ? true : (Array.isArray(branches) && branches.length > 0);
  }, [branchesLoading, branches]);

  // Bug 8: Check if a branch is Closed or Inactive (read-only mode)
  const isBranchReadOnly = useCallback((branchOrId) => {
    if (!branchOrId || branchOrId === 'ALL') return false;
    const bObj = typeof branchOrId === 'object'
      ? branchOrId
      : (branches || []).find((b) => String(b.id) === String(branchOrId));
    if (!bObj) return false;
    const st = String(bObj.status || '').trim().toLowerCase();
    return bObj.is_active === false || st === 'inactive' || st === 'closed';
  }, [branches]);

  const isSelectedBranchReadOnly = useMemo(() => {
    const activeId = isSuperAdmin ? selectedBranch : (user?.branchId || selectedBranch);
    return isBranchReadOnly(activeId);
  }, [isSuperAdmin, selectedBranch, user?.branchId, isBranchReadOnly]);

  const value = useMemo(() => ({
    selectedBranch,
    setSelectedBranch: setBranch,
    branches,
    branchesLoading,
    hasBranches,
    refreshBranches,
    primaryBranch,
    isSuperAdmin,
    workingBranchId,
    workingBranchName,
    getWorkingBranchId,
    getWorkingBranchName,
    isBranchReadOnly,
    isSelectedBranchReadOnly,
  }), [
    selectedBranch,
    setBranch,
    branches,
    branchesLoading,
    hasBranches,
    refreshBranches,
    primaryBranch,
    isSuperAdmin,
    workingBranchId,
    workingBranchName,
    getWorkingBranchId,
    getWorkingBranchName,
    isBranchReadOnly,
    isSelectedBranchReadOnly,
  ]);

  return (
    <BranchContext.Provider value={value}>
      {children}
    </BranchContext.Provider>
  );
}

export function useBranch() {
  const context = useContext(BranchContext);
  if (!context) {
    throw new Error('useBranch must be used within a BranchProvider');
  }
  return context;
}

