'use strict'

const { join } = require('node:path')
const { pathToFileURL } = require('node:url')
const { BrowserWindow, app, ipcMain } = require('electron')
const { createInstaller, defaultRegistry, restore } = require('./environment.cjs')

function openInstaller({ dataDir, cli, error, previous, registry = defaultRegistry }) {
  const page = pathToFileURL(join(__dirname, 'install.html')).href
  const window = new BrowserWindow({
    title: '安装 AUTO-MASC', icon: join(__dirname, 'app-icon.png'), width: 1020, height: 740,
    minWidth: 760, minHeight: 580, show: false, backgroundColor: '#f7f8fa',
    webPreferences: { preload: join(__dirname, 'install-preload.cjs'), sandbox: true,
      nodeIntegration: false, contextIsolation: true, webviewTag: false, partition: 'masc-install' },
  })
  window.removeMenu()
  const contents = window.webContents
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', event => event.preventDefault())
  contents.on('will-attach-webview', event => event.preventDefault())
  contents.session.setPermissionRequestHandler((_contents, _permission, grant) => grant(false))
  const controller = new AbortController()
  const installer = createInstaller(dataDir, cli, controller.signal, message => {
    if (!window.isDestroyed()) contents.send('install:progress', message)
  })
  let task
  let ready
  let closing = false
  const channels = []
  function handle(action, operation) {
    const channel = 'install:' + action
    channels.push(channel)
    ipcMain.handle(channel, async (event, input) => {
      if (event.sender !== contents || event.senderFrame?.url !== page || event.senderFrame.parent ||
        task || closing || ready) throw new Error('当前无法执行此操作。')
      try {
        task = Promise.resolve(operation(input))
        const data = await task
        if (action === 'install' || action === 'restore') {
          ready = data
          resolveResult(data)
          return { ok: true }
        }
        return { ok: true, data }
      } catch (cause) {
        return { ok: false, error: cause.message }
      } finally { task = undefined }
    })
  }
  handle('info', () => ({ dataDir, registry, error, previous,
    nodeVersion: process.versions.node, version: app.getVersion() }))
  handle('list', installer.list)
  handle('prepare', installer.prepare)
  handle('install', installer.install)
  handle('restore', async () => {
    await installer.discard()
    return restore(dataDir, controller.signal)
  })

  let resolveResult
  const result = new Promise((resolve, reject) => {
    resolveResult = resolve
    window.loadURL(page).then(() => { if (!window.isDestroyed()) window.show() }, reject)
  })
  window.on('close', event => {
    if (ready) return
    event.preventDefault()
    if (closing) return
    closing = true
    controller.abort()
    Promise.resolve(task).catch(() => {}).then(installer.discard).catch(console.error).finally(() => {
      window.destroy()
      app.quit()
    })
  })
  window.on('closed', () => { for (const channel of channels) ipcMain.removeHandler(channel) })
  return { window, result }
}

module.exports = { openInstaller }
