'use strict';

/**
 * Central in-memory runtime state shared across main-process modules.
 */
class AppState {
  constructor() {
    this.mainWindow = null;
    this.quizUrl = '';
    this.quizId = '';
    this.userId = '';
    this.quizStatus = 'idle';
    this.canClose = true;
    this.lastFailedUrl = '';
    this.jitsiConfig = {};
    this.remoteConfig = {};
  }

  setQuizSession({ url, quizId, userId }) {
    if (url !== undefined) this.quizUrl = String(url);
    if (quizId !== undefined) this.quizId = String(quizId);
    if (userId !== undefined) this.userId = String(userId);
  }

  setJitsiConfig(cfg) {
    if (cfg && typeof cfg === 'object' && !Array.isArray(cfg)) {
      this.jitsiConfig = { ...cfg };
    }
  }

  getJitsiConfig() {
    return { ...this.jitsiConfig };
  }
}

module.exports = new AppState();
