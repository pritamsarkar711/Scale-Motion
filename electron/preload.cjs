'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * The only surface the renderer sees. Every method maps to a validated
 * main-process handler; nothing from Node leaks into the page.
 */
const api = {
  isDesktop: true,
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
  },
  info: () => ipcRenderer.invoke('app:info'),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  openFiles: (options) => ipcRenderer.invoke('dialog:open', options),
  chooseFolder: () => ipcRenderer.invoke('dialog:choose-folder'),
  saveFileToFolder: (payload) => ipcRenderer.invoke('file:save-to-folder', payload),
  saveFile: (payload) => ipcRenderer.invoke('file:save', payload),
  writeTemp: (payload) => ipcRenderer.invoke('file:write-temp', payload),
  readFile: (payload) => ipcRenderer.invoke('file:read', payload),
  engines: {
    list: () => ipcRenderer.invoke('engine:list'),
    install: (payload) => ipcRenderer.invoke('engine:install', payload),
    remove: (id) => ipcRenderer.invoke('engine:remove', id),
    installModel: (payload) => ipcRenderer.invoke('engine:model', payload),
    run: (payload) => ipcRenderer.invoke('engine:run', payload),
    onLog: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on('engine:log', listener);
      return () => ipcRenderer.removeListener('engine:log', listener);
    },
  },
  models: {
    list: () => ipcRenderer.invoke('models:list'),
    download: (payload) => ipcRenderer.invoke('models:download', payload),
    cancel: (id) => ipcRenderer.invoke('models:cancel', id),
    read: (payload) => ipcRenderer.invoke('models:read', payload),
    remove: (id) => ipcRenderer.invoke('models:remove', id),
    reveal: () => ipcRenderer.invoke('models:reveal'),
    onProgress: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on('models:progress', listener);
      return () => ipcRenderer.removeListener('models:progress', listener);
    },
  },
  storage: {
    free: () => ipcRenderer.invoke('storage:free'),
  },
  power: {
    get: () => ipcRenderer.invoke('power:state'),
    onChange: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on('power:change', listener);
      return () => ipcRenderer.removeListener('power:change', listener);
    },
  },
  focusWindow: () => ipcRenderer.invoke('window:focus'),
};

contextBridge.exposeInMainWorld('scaleMotion', api);
