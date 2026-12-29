'use strict';

const { screen } = require('electron');
const log = require('../util/logger');

/**
 * Monitors connected displays using Electron's native screen API
 * (replaces external platform binaries for basic multi-monitor checks).
 */
class DisplayMonitor {
  constructor() {
    this.listeners = new Set();
    this.onChange = this.onChange.bind(this);
  }

  getDisplaySummary() {
    const displays = screen.getAllDisplays();
    return {
      count: displays.length,
      displays: displays.map((d) => ({
        id: d.id,
        label: d.label || `Display ${d.id}`,
        bounds: d.bounds,
        scaleFactor: d.scaleFactor,
        internal: Boolean(d.internal),
      })),
    };
  }

  onChange() {
    const summary = this.getDisplaySummary();
    log.info('[DisplayMonitor] Display topology changed; count =', summary.count);
    for (const cb of this.listeners) {
      try {
        cb(summary);
      } catch (err) {
        log.warn('[DisplayMonitor] Listener error:', err.message);
      }
    }
  }

  start(callback) {
    if (callback) this.listeners.add(callback);
    screen.removeListener('display-added', this.onChange);
    screen.removeListener('display-removed', this.onChange);
    screen.removeListener('display-metrics-changed', this.onChange);

    screen.on('display-added', this.onChange);
    screen.on('display-removed', this.onChange);
    screen.on('display-metrics-changed', this.onChange);
  }

  stop() {
    this.listeners.clear();
    screen.removeListener('display-added', this.onChange);
    screen.removeListener('display-removed', this.onChange);
    screen.removeListener('display-metrics-changed', this.onChange);
  }
}

module.exports = new DisplayMonitor();
