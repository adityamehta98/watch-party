'use strict';

// Explicit departures close promptly. A lease also catches browser crashes and
// dropped close requests; a live host socket protects throttled background tabs.
class PlayerLifecycle {
  constructor({ now = Date.now, closeGraceMs = 15000, presenceMs = 60000 } = {}) {
    Object.assign(this, { now, closeGraceMs, presenceMs });
    this.windows = new Map();
    this.closeAt = null;
  }

  window({ id, action, sequence }) {
    if (!/^[a-z0-9]{12,64}$/.test(id || '') || !['open', 'close', 'activity'].includes(action) ||
        !Number.isSafeInteger(sequence) || sequence < 1) return false;
    const previous = this.windows.get(id);
    if (previous && sequence <= previous.sequence) return true;
    const now = this.now();
    if (!previous && this.windows.size >= 1000) {
      // Keep close records for out-of-order requests. At capacity, replace the
      // oldest inactive window so reloads cannot prevent a fresh window opening.
      let oldestId = null;
      let oldestSeen = Infinity;
      for (const [trackedId, tracked] of this.windows) {
        if (tracked.open && now - tracked.lastSeen < this.presenceMs) continue;
        if (tracked.lastSeen < oldestSeen) {
          oldestId = trackedId;
          oldestSeen = tracked.lastSeen;
        }
      }
      if (oldestId === null) return false;
      this.windows.delete(oldestId);
    }
    this.windows.set(id, { sequence, open: action !== 'close', lastSeen: now });
    if ([...this.windows.values()].some(window => window.open)) this.closeAt = null;
    else this.closeAt = now + this.closeGraceMs;
    return true;
  }

  playerClosed({ hostWindowIds = [] } = {}) {
    const now = this.now();
    for (const id of hostWindowIds) {
      // The old page can close before the theater's first HTTP check-in.
      // A late socket must never reopen a window that sent pagehide.
      if (!id) {
        // Older pages did not identify their window on the socket.
        for (const window of this.windows.values()) if (window.open) window.lastSeen = now;
      } else if (!this.windows.has(id)) {
        this.window({ id, action: 'open', sequence: 1 });
      } else {
        // Give a throttled tab a full lease to reconnect after a socket loss.
        const window = this.windows.get(id);
        if (window.open) window.lastSeen = now;
      }
    }
    if (!this.windows.size) return false;
    const present = [...this.windows.values()].some(window => window.open && now - window.lastSeen < this.presenceMs);
    if (present) this.closeAt = null;
    else if (this.closeAt === null) this.closeAt = now + this.closeGraceMs;
    return this.closeAt !== null && now >= this.closeAt;
  }
}

module.exports = { PlayerLifecycle };
