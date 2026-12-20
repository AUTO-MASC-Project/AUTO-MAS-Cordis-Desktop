'use strict'

const { pathToFileURL } = require('node:url')
const { resolveRuntime } = require('./environment.cjs')

// Keep the downloaded module and all npm activity outside the Electron main process.
const controller = new AbortController()
process.once('disconnect', () => controller.abort())
function send(message) {
  if (process.connected) process.send(message, () => {})
}

process.once('message', async request => {
  process.once('message', message => {
    if (message?.action === 'cancel') controller.abort()
  })
  try {
    const root = process.cwd()
    const source = await resolveRuntime(root, 'environment')
    const runtime = await import(pathToFileURL(source).href)
    controller.signal.throwIfAborted()
    if (request.action === 'options') {
      const value = await runtime.installationOptions(root, { registry: request.registry, dataDir: request.dataDir })
      send({ done: true, value })
    } else if (request.action === 'install') {
      await runtime.installEnvironment(root, {
        dataDir: request.dataDir, registry: request.registry, packages: request.packages,
        signal: controller.signal, onProgress: progress => send({ progress }),
      })
      send({ done: true, value: true })
    } else throw new Error('未知的安装操作。')
  } catch (error) {
    if (!controller.signal.aborted) console.error(error.message)
    process.exitCode = 1
  } finally {
    if (process.connected) process.disconnect()
  }
})
