'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const ALLOWED_EVENTS = new Set(['display-changed', 'window-blur']);

/**
 * Self-contained camera/audio recorder running inside the sandboxed preload.
 * Audio falls back gracefully to video-only, and chunks are streamed over IPC
 * to the main process so renderer/preload never hold direct filesystem access.
 */
function createRecorderController() {
  let activeStream = null;
  let mediaRecorder = null;
  let activeHandleId = null;
  let activeUploadId = null;
  let healthTimer = null;
  let segmentTimer = null;
  let sessionConfig = null;
  let running = false;

  async function acquireMediaStream(constraints) {
    const video = constraints?.video || {
      width: { ideal: 640 },
      height: { ideal: 480 },
      frameRate: { ideal: 15, max: 24 },
    };

    try {
      return await navigator.mediaDevices.getUserMedia({ audio: true, video });
    } catch {
      return navigator.mediaDevices.getUserMedia({ audio: false, video });
    }
  }

  function pickMimeType() {
    const candidates = [
      'video/mp4;codecs=avc1.64003E,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    for (const mime of candidates) {
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    }
    return '';
  }

  async function startSegment() {
    if (!activeStream || !sessionConfig) return;

    const mimeType = pickMimeType();
    const extension = mimeType.startsWith('video/mp4') ? 'mp4' : 'webm';
    const opened = await ipcRenderer.invoke('_recording-open', {
      quizId: sessionConfig.quizId,
      userId: sessionConfig.userId,
      extension,
    });

    activeHandleId = opened.handleId;
    activeUploadId = opened.uploadId;

    const options = {};
    if (mimeType) options.mimeType = mimeType;
    if (sessionConfig.videoBitsPerSecond) {
      options.videoBitsPerSecond = sessionConfig.videoBitsPerSecond;
    }

    const recorder = new MediaRecorder(activeStream, options);
    const segHandle = activeHandleId;
    const segUpload = activeUploadId;

    recorder.ondataavailable = async (event) => {
      if (!event.data || event.data.size === 0) return;
      const buffer = new Uint8Array(await event.data.arrayBuffer());
      await ipcRenderer.invoke('_recording-write', segHandle, buffer);
    };

    recorder.onstop = async () => {
      await ipcRenderer.invoke('_recording-close', segHandle, segUpload);
    };

    const chunkMs = Math.max(1000, (sessionConfig.chunkIntervalSec || 10) * 1000);
    recorder.start(chunkMs);
    mediaRecorder = recorder;
  }

  async function stopCurrentSegment() {
    if (!mediaRecorder || mediaRecorder.state === 'inactive') return;
    const rec = mediaRecorder;
    mediaRecorder = null;
    await new Promise((resolve) => {
      const prev = rec.onstop;
      rec.onstop = async (event) => {
        if (prev) await prev(event);
        resolve();
      };
      rec.stop();
    });
  }

  function startHealthCheck() {
    if (healthTimer) clearInterval(healthTimer);
    healthTimer = setInterval(() => {
      if (!activeStream) return;
      const videoTracks = activeStream.getVideoTracks();
      const alive = videoTracks.some((t) => t.readyState === 'live');
      if (!alive) {
        ipcRenderer.send('cameraDisconnected', {
          timestamp: Date.now(),
          quizId: sessionConfig?.quizId || '',
          userId: sessionConfig?.userId || '',
        });
      }
    }, 5000);
  }

  return {
    async start(opts = {}) {
      if (running) return { ok: true, alreadyRunning: true };
      sessionConfig = {
        quizId: opts.quizId || ipcRenderer.sendSync('_quizId') || 'default-quiz',
        userId: opts.userId || ipcRenderer.sendSync('_userId') || 'default-user',
        chunkIntervalSec: opts.chunkIntervalSec || 10,
        maxSegmentSec: opts.maxSegmentSec || 60,
        videoBitsPerSecond: opts.videoBitsPerSecond || 400000,
        constraints: opts.constraints,
      };

      activeStream = await acquireMediaStream(sessionConfig.constraints);
      running = true;

      await startSegment();
      startHealthCheck();

      const rotateMs = Math.max(10000, sessionConfig.maxSegmentSec * 1000);
      segmentTimer = setInterval(async () => {
        if (!running) return;
        await stopCurrentSegment();
        if (running) await startSegment();
      }, rotateMs);

      return {
        ok: true,
        videoTracks: activeStream.getVideoTracks().length,
        audioTracks: activeStream.getAudioTracks().length,
      };
    },

    async stop() {
      running = false;
      if (healthTimer) {
        clearInterval(healthTimer);
        healthTimer = null;
      }
      if (segmentTimer) {
        clearInterval(segmentTimer);
        segmentTimer = null;
      }
      await stopCurrentSegment();
      if (activeStream) {
        for (const track of activeStream.getTracks()) track.stop();
        activeStream = null;
      }
      return { ok: true };
    },
  };
}

const recorder = createRecorderController();

contextBridge.exposeInMainWorld('api', {
  getAppVersion: () => ipcRenderer.sendSync('_app-version'),
  getAppPath: () => ipcRenderer.sendSync('_appPath'),
  getQuizURL: () => ipcRenderer.sendSync('_quizURL'),
  getQuizId: () => ipcRenderer.sendSync('_quizId'),
  setQuizId: (id) => ipcRenderer.sendSync('_quizId', id),
  getUserId: () => ipcRenderer.sendSync('_userId'),
  setUserId: (id) => ipcRenderer.sendSync('_userId', id),
  setQuizStatus: (status) => ipcRenderer.sendSync('_quiz-status', status),
  setCloseable: (canClose) => ipcRenderer.send('_change-closeable-state', canClose),
  getJitsiConstants: () => ipcRenderer.sendSync('_jitsi-constants'),
  setJitsiConstants: (data) => ipcRenderer.sendSync('_set-jitsi-constants', data),
  openUrl: (url) => ipcRenderer.send('_open-url', url),
  retryPageLoad: () => ipcRenderer.send('_retry-page-load'),
  zoom: (delta) => ipcRenderer.send('_zoom-event', delta),
  closeWindow: () => ipcRenderer.send('_close'),
  listDevices: () => ipcRenderer.invoke('_listDevices'),
  getDisplays: () => ipcRenderer.invoke('_getDisplays'),
  uploadAllFiles: (meta) => ipcRenderer.invoke('_upload-all-files', meta),
  uploadFile: (id) => ipcRenderer.send('_uploadFile', id),
  getRecordingPath: (quizId, userId) => ipcRenderer.sendSync('_getRecordingPath', quizId, userId),
  recorder,
  onEvent: (channel, handler) => {
    if (!ALLOWED_EVENTS.has(channel) || typeof handler !== 'function') return () => {};
    const wrapped = (_event, payload) => handler(payload);
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  },
});
