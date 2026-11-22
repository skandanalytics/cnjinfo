/**
 * Centralized Table Refresh Coordinator
 * 
 * Guarantees:
 * 1. True in-flight request deduplication: Concurrent callers share the exact same in-flight Promise.
 * 2. Shared debounce layer: Multiple rapid triggers within 250ms are coalesced into a single fetch.
 * 3. Centralized coordinator: Single event queue that receives triggers from any page/websocket/storage.
 * 4. Request cancellation / supersession: Newer requests supersede older ones, preventing stale overwrites.
 * 5. Short-TTL caching: Rapid successive queries within 1500ms return cached data unless forced.
 * 
 * If 10 triggers fire within the debounce window, ONLY ONE table refresh request occurs.
 */

import { listTables, invalidateTablesCache } from './adminApi';

class TableCoordinator {
  constructor() {
    this.subscribers = new Set();
    this.debounceTimer = null;
    this.pendingSources = new Set();
    this.activeSequence = 0;
    this.currentBranchId = null;
    this.isListening = false;
    this.inFlightPromise = null;
    this.inFlightBranchKey = null;
    this.cachedData = null;
    this.cachedBranchKey = null;
    this.cachedTimestamp = 0;
    this.CACHE_TTL = 1500; // 1.5s short-TTL cache
  }

  /**
   * Initialize global listeners once across the application lifecycle.
   */
  initGlobalListeners() {
    if (this.isListening || typeof window === 'undefined') return;
    this.isListening = true;

    const handleEvent = (e) => {
      const source = e?.type || 'event';
      this.scheduleRefresh(this.currentBranchId, { source, silent: true });
    };

    const handleBranchSync = (e) => {
      const rawBranch = e?.detail?.branchId;
      const nextBranchId = (rawBranch && rawBranch !== 'ALL') ? Number(rawBranch) : null;
      if (String(nextBranchId || 'ALL') === String(this.currentBranchId || 'ALL') && this.cachedData) {
        return;
      }
      this.currentBranchId = nextBranchId;
      this.invalidateCache();
      this.scheduleRefresh(nextBranchId, { source: 'foodie_branch_selected', force: true, immediate: false });
    };

    const handleStorage = (e) => {
      if (e.key === 'foodie_data_sync' || e.key === 'foodie_orders_sync_trigger' || e.key === 'foodie_admin_selected_branch') {
        if (e.key === 'foodie_admin_selected_branch') {
          const raw = e.newValue;
          const nextVal = (raw && raw !== 'ALL') ? Number(raw) : null;
          if (String(nextVal || 'ALL') === String(this.currentBranchId || 'ALL') && this.cachedData) {
            return;
          }
          this.currentBranchId = nextVal;
          this.invalidateCache();
          this.scheduleRefresh(nextVal, { source: 'storage:branch_change', force: true, immediate: false });
        } else {
          this.scheduleRefresh(this.currentBranchId, { source: `storage:${e.key}`, silent: true });
        }
      }
    };

    window.addEventListener('foodie_tables_updated', handleEvent);
    window.addEventListener('foodie_orders_updated', handleEvent);
    window.addEventListener('foodie_data_sync_refetch', handleEvent);
    window.addEventListener('foodie_branch_selected', handleBranchSync);
    window.addEventListener('storage', handleStorage);
  }

  /**
   * Subscribe a component (e.g. Tables.jsx) to coordinator events.
   */
  subscribe(callback) {
    this.subscribers.add(callback);
    return () => {
      this.subscribers.delete(callback);
    };
  }

  notify(event) {
    for (const callback of this.subscribers) {
      try {
        callback(event);
      } catch (err) {
        console.error('[TableCoordinator] Subscriber error:', err);
      }
    }
  }

  /**
   * Invalidate local memory cache.
   */
  invalidateCache() {
    this.cachedData = null;
    this.cachedBranchKey = null;
    this.cachedTimestamp = 0;
    invalidateTablesCache();
  }

  /**
   * Schedule a debounced table refresh.
   * Coalesces all rapid-fire triggers within 250ms.
   */
  scheduleRefresh(branchId, { source = 'unspecified', force = false, silent = false, immediate = false } = {}) {
    this.pendingSources.add(source);
    if (branchId !== undefined) {
      this.currentBranchId = branchId;
    }

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    const run = () => {
      this.debounceTimer = null;
      const sources = Array.from(this.pendingSources);
      this.pendingSources.clear();
      return this.executeRefresh(this.currentBranchId, {
        sources,
        force,
        silent,
      });
    };

    if (immediate) {
      return run();
    }

    this.debounceTimer = setTimeout(run, 250);
  }

  /**
   * Execute table refresh with in-flight deduplication and sequence supersession.
   */
  async executeRefresh(branchId, { sources = ['direct'], force = false, silent = false } = {}) {
    const seq = ++this.activeSequence;
    const branchKey = String(branchId || 'ALL');
    const sourceStr = Array.isArray(sources) ? sources.join(', ') : String(sources);

    console.log(`Tables Fetch Trigger:\nsource = ${sourceStr}`);

    // 1. Check short-TTL cache if not forced
    const now = Date.now();
    if (!force && this.cachedData && this.cachedBranchKey === branchKey && (now - this.cachedTimestamp < this.CACHE_TTL)) {
      console.log(`[TableCoordinator] Cache hit for branchKey=${branchKey}`);
      this.notify({ type: 'success', data: this.cachedData, silent, sources, seq, cached: true });
      return this.cachedData;
    }

    this.notify({ type: 'start', silent, sources, seq });

    // 2. In-flight request deduplication
    if (!force && this.inFlightPromise && this.inFlightBranchKey === branchKey) {
      console.log(`[TableCoordinator] In-flight deduplication attached for branchKey=${branchKey}`);
      try {
        const data = await this.inFlightPromise;
        if (seq === this.activeSequence) {
          this.notify({ type: 'success', data, silent, sources, seq, deduplicated: true });
        }
        return data;
      } catch (err) {
        if (seq === this.activeSequence) {
          this.notify({ type: 'error', error: err, silent, sources, seq });
        }
        throw err;
      }
    }

    // 3. New network request execution
    this.inFlightBranchKey = branchKey;
    this.inFlightPromise = (async () => {
      try {
        const data = await listTables(branchId, { force, source: sourceStr });
        this.cachedData = data;
        this.cachedBranchKey = branchKey;
        this.cachedTimestamp = Date.now();
        return data;
      } finally {
        this.inFlightPromise = null;
        this.inFlightBranchKey = null;
      }
    })();

    try {
      const data = await this.inFlightPromise;
      // Request cancellation check: if a newer request began while this was in flight, discard result
      if (seq !== this.activeSequence) {
        console.log(`[TableCoordinator] Superseded request seq=${seq} (current active=${this.activeSequence}); discarding.`);
        return null;
      }

      this.notify({ type: 'success', data, silent, sources, seq });
      return data;
    } catch (err) {
      if (seq !== this.activeSequence) return null;
      console.error(`[TableCoordinator] Error fetching tables for seq=${seq}:`, err);
      this.notify({ type: 'error', error: err, silent, sources, seq });
      throw err;
    }
  }
}

export const tableCoordinator = new TableCoordinator();
