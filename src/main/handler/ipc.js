'use strict';

const { app, ipcMain, desktopCapturer } = require('electron');
const config = require('../config');
const state = require('../state');
const log = require('../util/logger');
const { parseAndValidateExamUrl, buildValidateTokenUrl } = require('../util/urlValidator');
const { uploadDb } = require('../upload/db');
const recordingWriter = require('../upload/recordingWriter');
const uploader = require('../upload/uploader');
const displayMonitor = require('../monitor/displayMonitor');
const createTestWindow = require('../screens/testWindow');

let registered = false;

function registerIpcHandlers() {
  if (registered) return;
  registered = true;

  // --- App metadata & window controls ---
  ipcMain.on('_app-version', (event) => {
    event.returnValue = app.getVersion();
  });

  ipcMain.on('_appPath', (event) => {
    event.returnValue = app.getAppPath();
  });

  ipcMain.on('get-app-packed', (event) => {
    event.returnValue = app.isPackaged;
  });

  ipcMain.on('_quizURL', (event) => {
    event.returnValue = state.quizUrl;
  });

  ipcMain.on('_quizId', (event, value) => {
    if (value !== undefined) state.setQuizSession({ quizId: value });
    event.returnValue = state.quizId;
  });

  ipcMain.on('_userId', (event, value) => {
    if (value !== undefined) state.setQuizSession({ userId: value });
    event.returnValue = state.userId;
  });

  ipcMain.on('_quiz-status', (event, value) => {
    if (typeof value === 'string') {
      state.quizStatus = value;
      log.info('[IPC] Quiz status:', value);
    }
    event.returnValue = state.quizStatus;
  });

  ipcMain.on('_change-closeable-state', (_event, canClose) => {
    state.canClose = Boolean(canClose);
  });

  ipcMain.on('_close', () => {
    state.canClose = true;
    if (state.mainWindow && !state.mainWindow.isDestroyed()) {
      state.mainWindow.close();
    }
  });

  ipcMain.on('_zoom-event', (_event, delta) => {
    const win = state.mainWindow;
    if (!win || win.isDestroyed()) return;
    const numeric = Number(delta);
    if (!Number.isFinite(numeric)) return;
    const factor = Math.min(2.0, Math.max(0.5, (numeric + 100) / 100));
    win.webContents.setZoomFactor(factor);
  });

  // --- Jitsi / live proctoring session metadata ---
  ipcMain.on('_jitsi-constants', (event) => {
    event.returnValue = state.getJitsiConfig();
  });

  ipcMain.on('_set-jitsi-constants', (event, data) => {
    state.setJitsiConfig(data);
    event.returnValue = true;
  });

  // --- Display & capture device enumeration ---
  ipcMain.handle('_listDevices', async () => {
    const sources = await desktopCapturer.getSources({ types: ['screen'] });
    return sources.map((s) => ({ id: s.id, name: s.name, displayId: s.display_id }));
  });

  ipcMain.handle('_getDisplays', async () => displayMonitor.getDisplaySummary());

  // --- URL validation & exam window lifecycle ---
  ipcMain.handle('validateInviteLink', async (_event, rawLink) => {
    const check = parseAndValidateExamUrl(rawLink, config.allowedExamHosts);
    if (!check.ok) return check;
    if (!check.isInvite) return { ok: true, url: check.url, validated: true };

    const validateUrl = buildValidateTokenUrl(check.url);
    try {
      const resp = await fetch(validateUrl);
      const data = await resp.json();
      if (data && data.error) {
        return { ok: false, error: String(data.error) };
      }
      return { ok: true, url: check.url, validated: true, details: data };
    } catch (err) {
      return { ok: false, error: `Could not validate invite link: ${err.message}` };
    }
  });

  ipcMain.handle('startQuiz', async (_event, rawLink, sessionMeta = {}) => {
    const check = parseAndValidateExamUrl(rawLink, config.allowedExamHosts);
    if (!check.ok) return check;

    state.setQuizSession({
      url: check.url,
      quizId: sessionMeta.quizId || state.quizId || 'default-quiz',
      userId: sessionMeta.userId || state.userId || 'default-user',
    });

    const previousWindow = state.mainWindow;
    const examWindow = createTestWindow(check.url);
    state.mainWindow = examWindow;

    examWindow.once('ready-to-show', () => {
      if (previousWindow && !previousWindow.isDestroyed() && previousWindow !== examWindow) {
        previousWindow.destroy();
      }
    });

    return { ok: true, url: check.url };
  });

  ipcMain.on('_open-url', (_event, rawLink) => {
    const check = parseAndValidateExamUrl(rawLink, config.allowedExamHosts);
    if (!check.ok) {
      log.warn('[IPC] Blocked _open-url:', check.error);
      return;
    }
    if (state.mainWindow && !state.mainWindow.isDestroyed()) {
      state.mainWindow.loadURL(check.url);
    }
  });

  ipcMain.on('_retry-page-load', () => {
    const target = state.lastFailedUrl || state.quizUrl;
    if (target && state.mainWindow && !state.mainWindow.isDestroyed()) {
      state.mainWindow.loadURL(target);
    }
  });

  // --- Recording & SQLite upload queue ---
  ipcMain.on('_getRecordingPath', (event, quizId, userId) => {
    try {
      event.returnValue = recordingWriter.getSessionDir(quizId || state.quizId, userId || state.userId);
    } catch (err) {
      log.error('[IPC] _getRecordingPath error:', err);
      event.returnValue = '';
    }
  });

  ipcMain.handle('_recording-open', async (_event, opts = {}) => {
    const quizId = opts.quizId || state.quizId || 'default-quiz';
    const userId = opts.userId || state.userId || 'default-user';
    const { handleId, filePath } = recordingWriter.openSegment({
      quizId,
      userId,
      extension: opts.extension || 'webm',
    });
    const maxWaitMs = Date.now() + (config.upload.segmentWaitSeconds * 1000);
    const uploadId = await uploadDb.createRecord({ quizId, userId, filePath, maxWaitMs });
    return { handleId, filePath, uploadId };
  });

  ipcMain.handle('_recording-write', async (_event, handleId, chunk) => {
    const bytesWritten = await recordingWriter.writeChunk(handleId, chunk);
    return { ok: true, bytesWritten };
  });

  ipcMain.handle('_recording-close', async (_event, handleId, uploadId) => {
    const info = await recordingWriter.closeSegment(handleId);
    if (uploadId) {
      await uploadDb.markReadyForUpload(uploadId);
      uploader.processPending().catch((err) => log.warn('[IPC] Immediate upload failed:', err.message));
    }
    return { ok: true, ...info };
  });

  ipcMain.on('_uploadFile', async (_event, id) => {
    try {
      await uploadDb.markReadyForUpload(id);
      uploader.processPending().catch((err) => log.warn('[IPC] Upload trigger error:', err.message));
    } catch (err) {
      log.error('[IPC] _uploadFile error:', err);
    }
  });

  ipcMain.handle('_upload-all-files', async (_event, data = {}) => {
    const userId = data.userId || state.userId;
    const quizId = data.quizId || state.quizId;
    const count = await uploader.forceUploadSession(userId, quizId);
    return { ok: true, processed: count };
  });

  ipcMain.on('cameraDisconnected', (_event, details) => {
    log.warn('[IPC] Camera disconnected:', details);
  });
}

module.exports = { registerIpcHandlers };
