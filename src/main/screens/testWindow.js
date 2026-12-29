'use strict';

const path = require('path');
const { BrowserWindow } = require('electron');
const config = require('../config');
const state = require('../state');
const log = require('../util/logger');
const { parseAndValidateExamUrl } = require('../util/urlValidator');

function ensureFullScreen(win) {
  if (!win || win.isDestroyed()) return;
  if (!win.isFullScreen()) {
    win.setFullScreen(true);
  }
}

function createTestWindow(examUrl) {
  const win = new BrowserWindow({
    show: false,
    frame: !config.examWindow.kiosk,
    kiosk: config.examWindow.kiosk,
    alwaysOnTop: config.examWindow.kiosk,
    resizable: !config.examWindow.kiosk,
    autoHideMenuBar: true,
    title: 'Testpad Client — Exam Session',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      devTools: config.examWindow.allowDevTools,
      preload: path.join(__dirname, '..', '..', 'preload', 'testWindow.js'),
    },
  });

  if (config.examWindow.contentProtection) {
    win.setContentProtection(true);
  }

  // Block popups and validate navigations against ALLOWED_EXAM_HOSTS
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (targetUrl.startsWith('file://')) return;
    const check = parseAndValidateExamUrl(targetUrl, config.allowedExamHosts);
    if (!check.ok) {
      event.preventDefault();
      log.warn('[ExamWindow] Blocked navigation:', targetUrl, '-', check.error);
    }
  });

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    log.error('[ExamWindow] Failed to load URL:', validatedUrl, errorCode, errorDescription);
    state.lastFailedUrl = validatedUrl;
    const retryPath = path.join(__dirname, '..', '..', 'renderer', 'retry.html');
    win.loadFile(retryPath, { query: { reason: errorDescription, url: validatedUrl } });
  });

  win.once('ready-to-show', () => {
    ensureFullScreen(win);
    win.show();
  });

  // Periodically maintain fullscreen while session is active
  let fullscreenTimer = null;
  if (config.examWindow.kiosk) {
    fullscreenTimer = setInterval(() => {
      if (win.isDestroyed()) {
        clearInterval(fullscreenTimer);
        return;
      }
      ensureFullScreen(win);
    }, config.examWindow.fullscreenCheckIntervalMs);
  }

  win.on('blur', () => {
    log.info('[ExamWindow] Window lost focus');
    if (!win.isDestroyed()) {
      win.webContents.send('window-blur', { timestamp: Date.now() });
    }
  });

  win.on('close', (event) => {
    if (!state.canClose) {
      event.preventDefault();
      log.info('[ExamWindow] Close prevented because session is locked.');
    }
  });

  win.on('closed', () => {
    if (fullscreenTimer) clearInterval(fullscreenTimer);
  });

  win.loadURL(examUrl);
  return win;
}

module.exports = createTestWindow;
