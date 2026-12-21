'use strict'

// makensis searches its working directory before !addincludedir. Shadow just
// these includes, leaving node_modules and the portable/uninstaller builds intact.
const { execFileSync } = require('node:child_process')
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { basename, dirname, join } = require('node:path')
const { getPath7za } = require('app-builder-lib/out/toolsets/7zip')

const templates = join(dirname(require.resolve('app-builder-lib/package.json')), 'templates/nsis')
const output = join(__dirname, '../release/nsis')
mkdirSync(output, { recursive: true })

function override(file, replacements) {
  let text = readFileSync(join(templates, file), 'utf8').replaceAll('\r\n', '\n')
  for (const [anchor, replacement] of replacements) {
    if (text.split(anchor).length !== 2) {
      throw new Error('electron-builder 的 NSIS 模板已变化，请检查 ' + file + ' 中的 ' + anchor)
    }
    text = text.replace(anchor, () => replacement)
  }
  writeFileSync(join(output, basename(file)), text)
}

// Extract while the old program is still available. Leave registry, shortcuts,
// uninstaller and updater cache management to electron-builder.
override('installSection.nsh', [
  ['!insertmacro uninstallOldVersion SHELL_CONTEXT', '!insertmacro masStagePayload\n!insertmacro uninstallOldVersion SHELL_CONTEXT'],
])
override('include/installer.nsh', [
  ['!insertmacro extractEmbeddedAppPackage', '!insertmacro masCopyPayload'],
])

override('include/installUtil.nsh', [
  // Per-machine upgrades may also call the current user's uninstaller.
  ['old-uninstaller.exe', 'old-uninstaller-$rootKey.exe'],
  ['  OneMoreAttempt:', '  OneMoreAttempt:\n    !insertmacro masPrepareLegacy'],
  ['    Sleep 1000\n    Goto UninstallLoop', '    !insertmacro masRestoreLegacy\n    Sleep 1000\n    Goto UninstallLoop'],
  ['  DoesNotExist:\n    SetErrors', '  DoesNotExist:\n    !insertmacro masRestoreLegacy\n    !insertmacro masUninstallLaunchFailed'],
  ['MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY OneMoreAttempt\n      Return', '!insertmacro masUninstallFailed'],
])

// The builder's KiB estimate can omit elevate.exe, which is added to the
// archive separately. Read the actual archives with the same bundled 7-Zip.
async function describePayload(args) {
  if (!args.length || args.length % 2) throw new Error('缺少 NSIS 安装归档。')
  const sevenZip = await getPath7za()
  const defines = []
  for (let i = 0; i < args.length; i += 2) {
    const list = execFileSync(sevenZip, ['l', '-slt', '-ba', args[i + 1]], {
      encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024,
    })
    let count = 0
    let bytes = 0
    for (const entry of list.trim().split(/\r?\n\r?\n/)) {
      if (/^Attributes = D/m.test(entry)) continue
      const size = /^Size = (\d+)$/m.exec(entry)
      if (!size) throw new Error('无法读取 NSIS 归档文件大小。')
      count++
      bytes += Number(size[1])
    }
    if (!count || !bytes) throw new Error('NSIS 安装归档为空。')
    defines.push('!define MAS_PAYLOAD_' + args[i] + ' "' + count + ':' + bytes + '"')
  }
  writeFileSync(join(output, 'payload.nsh'), defines.join('\n') + '\n')
}

describePayload(process.argv.slice(2))
