'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('installer', Object.freeze({
  info: () => ipcRenderer.invoke('install:info'),
  list: registry => ipcRenderer.invoke('install:list', registry),
  prepare: version => ipcRenderer.invoke('install:prepare', version),
  install: options => ipcRenderer.invoke('install:install', options),
  restore: () => ipcRenderer.invoke('install:restore'),
  progress: listener => ipcRenderer.on('install:progress', (_event, message) => listener(message)),
}))
