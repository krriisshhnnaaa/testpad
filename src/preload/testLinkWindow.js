'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const ALLOWED_EVENTS = new Set(['display-changed']);

contextBridge.exposeInMainWorld('api', {
  getAppVersion: () => ipcRenderer.sendSync('_app-version'),
  getAppPath: () => ipcRenderer.sendSync('_appPath'),
  isPackaged: () => ipcRenderer.sendSync('get-app-packed'),
  getDisplays: () => ipcRenderer.invoke('_getDisplays'),
  listDevices: () => ipcRenderer.invoke('_listDevices'),
  validateInviteLink: (link) => ipcRenderer.invoke('validateInviteLink', link),
  startQuiz: (link, meta) => ipcRenderer.invoke('startQuiz', link, meta),
  closeApp: () => ipcRenderer.send('_close'),
  onEvent: (channel, handler) => {
    if (!ALLOWED_EVENTS.has(channel) || typeof handler !== 'function') return () => {};
    const wrapped = (_event, payload) => handler(payload);
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  },
});
