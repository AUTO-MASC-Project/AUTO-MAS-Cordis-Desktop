'use strict'

const { createRequire } = require('node:module')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')

// Keep the downloaded module and all npm activity outside the Electron main process.
process.once('message', async request => {
  try {
    const root = process.cwd()
    const source = createRequire(join(root, 'package.json')).resolve('@auto-mas/runtime/environment')
    const runtime = await import(pathToFileURL(source).href)
    if (request.action === 'legacy') {
      process.send({ done: true, value: await runtime.legacyPackages(request.dataDir) })
    } else if (request.action === 'install') {
      await runtime.installEnvironment(root, {
        dataDir: request.dataDir, registry: request.registry, packages: request.packages,
        onProgress: progress => process.send({ progress }),
      })
      process.send({ done: true, value: true })
    } else throw new Error('未知的安装操作。')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
})
