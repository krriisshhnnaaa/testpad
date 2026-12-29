'use strict';

const { app, BrowserWindow, systemPreferences } = require('electron');
const { autoUpdater } = require('electron-updater');
const config = require('./config');
const state = require('./state');
const log = require('./util/logger');
const { uploadDb } = require('./upload/db');
const recordingWriter = require('./upload/recordingWriter');
const uploader = require('./upload/uploader');
const displayMonitor = require('./monitor/displayMonitor');
const { registerIpcHandlers } = require('./handler/ipc');
const createTestLinkWindow = require('./screens/testLinkWindow');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

app.on('second-instance', () => {
  if (state.mainWindow && !state.mainWindow.isDestroyed()) {
    if (state.mainWindow.isMinimized()) state.mainWindow.restore();
    state.mainWindow.focus();
  }
});

function configureAutoUpdater() {
  if (!app.isPackaged || !config.updateFeedUrl) return;
  try {
    autoUpdater.logger = log;
    autoUpdater.setFeedURL({ provider: 'generic', url: config.updateFeedUrl });
    autoUpdater.checkForUpdatesAndNotify().catch((err) => {
      log.warn('[Updater] Check failed:', err.message);
    });
  } catch (err) {
    log.warn('[Updater] Setup error:', err.message);
  }
}

async function requestMacMediaPermissions() {
  if (process.platform !== 'darwin') return;
  try {
    await systemPreferences.askForMediaAccess('camera');
    await systemPreferences.askForMediaAccess('microphone');
  } catch (err) {
    log.warn('[Permissions] Media access prompt failed:', err.message);
  }
}

async function bootstrap() {
  await app.whenReady();

  const userDataDir = app.getPath('userData');
  await uploadDb.init(userDataDir);
  recordingWriter.init(userDataDir);
  registerIpcHandlers();
  uploader.start();

  await requestMacMediaPermissions();

  displayMonitor.start((summary) => {
    if (state.mainWindow && !state.mainWindow.isDestroyed()) {
      state.mainWindow.webContents.send('display-changed', summary);
    }
  });

  state.mainWindow = createTestLinkWindow();
  configureAutoUpdater();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      state.mainWindow = createTestLinkWindow();
    }
  });
}

app.on('before-quit', async () => {
  uploader.stop();
  displayMonitor.stop();
  await recordingWriter.closeAll();
  await uploadDb.close();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

bootstrap().catch((err) => {
  log.error('[Main] Fatal startup error:', err);
  app.quit();
});
