'use strict'

const { cp, readFile } = require('node:fs/promises')
const { basename, join } = require('node:path')

// electron-builder strips nested node_modules from extraResources. npm publishes
// its own dependency tree, which must stay intact in the offline desktop shell.
module.exports = async ({ appOutDir, electronPlatformName, packager }) => {
  const resources = electronPlatformName === 'darwin'
    ? join(appOutDir, packager.appInfo.productFilename + '.app', 'Contents', 'Resources')
    : join(appOutDir, 'resources')
  const root = join(__dirname, '..', 'node_modules', 'npm')
  const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  if (version !== require('../package.json').devDependencies.npm) throw new Error('npm 版本与桌面清单不匹配。')
  await cp(root, join(resources, 'npm'), {
    recursive: true, filter: source => basename(source) !== '.bin',
  })
}
