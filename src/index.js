/**
 * cty-offline-outbox-sync-web
 * Offline Outbox Auto-Retry Manager
 * Public-Source Corporate Royalty License (PSCRL)
 * Copyright (c) 2026 CraftThingy Digital Innovation & Alif Nurhidayat
 */

export class OfflineOutbox extends EventTarget {
  constructor(options = {}) {
    super();
    this.storageKey = options.storageKey || 'cty_offline_outbox_queue';
    this.retryInterval = options.retryInterval || 6000;
    this.onSync = options.onSync || null; // Async function (item) => Promise<any>
    
    this.queue = JSON.parse(localStorage.getItem(this.storageKey) || '[]');
    this.isProcessing = false;

    // Listen to network status changes automatically
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this.dispatchEvent(new CustomEvent('network-status-change', { detail: { online: true } }));
        this.processQueue();
      });
      window.addEventListener('offline', () => {
        this.dispatchEvent(new CustomEvent('network-status-change', { detail: { online: false } }));
      });
    }
  }

  /**
   * Enqueues data for submission. Deduplicates by uuid.
   * @param {string} uuid Unique identifier for the row/entity
   * @param {object} postData Fields and values to update
   */
  enqueue(uuid, postData) {
    const existingIdx = this.queue.findIndex(item => item.uuid === uuid);
    
    if (existingIdx !== -1) {
      // Merge updates
      Object.assign(this.queue[existingIdx].postData, postData);
      this.queue[existingIdx].timestamp = Date.now();
    } else {
      this.queue.push({
        uuid: uuid,
        postData: postData,
        timestamp: Date.now(),
        attempts: 0
      });
    }

    this.save();
    this.notifyStatus();
    this.processQueue();
  }

  /**
   * Saves the queue to local storage
   */
  save() {
    localStorage.setItem(this.storageKey, JSON.stringify(this.queue));
  }

  /**
   * Dispatches status update events
   */
  notifyStatus(isOfflineError = false) {
    const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
    this.dispatchEvent(new CustomEvent('status-change', {
      detail: {
        pendingCount: this.queue.length,
        online: online && !isOfflineError,
        queue: [...this.queue]
      }
    }));
  }

  /**
   * Processes the first item in the queue recursively
   */
  async processQueue() {
    if (this.isProcessing || this.queue.length === 0) return;
    
    const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
    if (!online) {
      this.notifyStatus(true);
      return;
    }

    this.isProcessing = true;
    const item = this.queue[0];
    
    this.dispatchEvent(new CustomEvent('sync-start', { detail: { item } }));

    try {
      if (typeof this.onSync !== 'function') {
        throw new Error("onSync callback is not registered or not a function.");
      }

      const result = await this.onSync(item);
      
      // Success! Remove from outbox
      this.queue.shift();
      this.save();

      this.dispatchEvent(new CustomEvent('sync-success', { detail: { item, result } }));
      
      this.isProcessing = false;
      this.notifyStatus();
      
      // Recursively process next item
      this.processQueue();
    } catch (err) {
      console.warn("Outbox sync failed, will retry:", err);
      item.attempts++;
      this.save();

      this.dispatchEvent(new CustomEvent('sync-failure', { detail: { item, error: err } }));
      
      this.isProcessing = false;
      this.notifyStatus(true);

      // Retry after configured delay
      setTimeout(() => this.processQueue(), this.retryInterval);
    }
  }

  /**
   * Clear all pending items in the queue
   */
  clear() {
    this.queue = [];
    this.save();
    this.notifyStatus();
  }

  /**
   * Get all queued items
   */
  getQueue() {
    return [...this.queue];
  }

  /**
   * Callback binder helper
   */
  on(event, callback) {
    this.addEventListener(event, (e) => callback(e.detail));
  }
}

if (typeof window !== 'undefined') {
  window.OfflineOutbox = OfflineOutbox;
}
