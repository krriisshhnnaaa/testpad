'use strict';

const path = require('path');
const { BrowserWindow } = require('electron');
const config = require('../config');
const log = require('../util/logger');

function createTestLinkWindow() {
  const win = new BrowserWindow({
    width: 1024,
    height: 700,
    minWidth: 720,
    minHeight: 540,
    show: false,
    autoHideMenuBar: true,
    title: 'Testpad Client',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      devTools: config.examWindow.allowDevTools,
      preload: path.join(__dirname, '..', '..', 'preload', 'testLinkWindow.js'),
    },
  });

  if (config.examWindow.contentProtection) {
    win.setContentProtection(true);
  }

  // Prevent navigation away from the local launcher UI
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) {
      event.preventDefault();
      log.warn('[LauncherWindow] Blocked unexpected navigation:', url);
    }
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  const launcherPath = path.join(__dirname, '..', '..', 'renderer', 'index.html');
  win.loadFile(launcherPath);

  return win;
}

module.exports = createTestLinkWindow;
