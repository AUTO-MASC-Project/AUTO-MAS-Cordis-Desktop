'use strict'

const { execFile, spawn } = require('node:child_process')
const { isAbsolute, join } = require('node:path')
const { promisify } = require('node:util')
const { dialog, shell } = require('electron')

const run = promisify(execFile)

// Windows Electron can start in Node mode with pipes even when its inherited console input is unavailable.
const windowsNodeConsole = `
$ErrorActionPreference = 'Stop'
[Console]::Title = 'AUTO-MASC Node.js'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Console]::InputEncoding
$start = [System.Diagnostics.ProcessStartInfo]::new($env:MAS_TERMINAL_NODE, '-i')
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.RedirectStandardInput = $true
$start.RedirectStandardOutput = $true
$start.RedirectStandardError = $true
$node = [System.Diagnostics.Process]::Start($start)
try {
  $output = $node.StandardOutput.BaseStream.CopyToAsync([Console]::OpenStandardOutput())
  $errors = $node.StandardError.BaseStream.CopyToAsync([Console]::OpenStandardError())
  $node.StandardInput.AutoFlush = $true
  while (!$node.HasExited) {
    $line = [Console]::ReadLine()
    if ($null -eq $line -or $node.HasExited) { break }
    $node.StandardInput.WriteLine($line)
    if ($line.Trim() -eq '.exit') { break }
  }
  $node.StandardInput.Close()
  $node.WaitForExit()
  $output.GetAwaiter().GetResult()
  $errors.GetAwaiter().GetResult()
} finally {
  if (!$node.HasExited) { $node.Kill() }
  $node.Dispose()
}
`

function launch(file, args, options) {
  return new Promise((resolve, reject) => {
    const process = spawn(file, args, { detached: true, stdio: 'ignore', ...options })
    process.once('error', reject)
    process.once('spawn', () => { process.unref(); resolve() })
  })
}

async function openNodeTerminal(directory) {
  const env = { ...process.env }
  for (const key of ['MAS_TOKEN', 'MAS_API_TOKEN', 'MAS_MANAGED_DESKTOP', 'ELECTRON_RUN_AS_NODE']) delete env[key]
  const executable = process.execPath
  if (process.platform === 'win32') {
    env.ELECTRON_RUN_AS_NODE = '1'
    env.MAS_TERMINAL_NODE = executable
    env.MAS_TERMINAL_DIRECTORY = directory
    const powershell = join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const consoleScript = Buffer.from(windowsNodeConsole, 'utf16le').toString('base64')
    const script = 'Start-Process -FilePath (Join-Path $PSHOME "powershell.exe") ' +
      `-ArgumentList '-NoLogo -NoProfile -EncodedCommand ${consoleScript}' ` +
      '-WorkingDirectory $env:MAS_TERMINAL_DIRECTORY -WindowStyle Normal'
    await run(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { env, windowsHide: true, timeout: 3500 })
    return
  }
  if (process.platform === 'darwin') {
    const script = [
      'on run argv',
      'set nodeCommand to "cd " & quoted form of (item 1 of argv) & " && env ELECTRON_RUN_AS_NODE=1 " & quoted form of (item 2 of argv) & " -i"',
      'tell application "Terminal"',
      'activate',
      'do script nodeCommand',
      'end tell',
      'end run',
    ].join('\n')
    await run('/usr/bin/osascript', ['-e', script, directory, executable], { env, timeout: 3500 })
    return
  }

  // Terminals that share an existing server may ignore the spawning process's cwd and environment.
  const command = ['/bin/sh', '-c', 'cd "$1" && exec env ELECTRON_RUN_AS_NODE=1 "$2" -i', 'auto-masc-node', directory, executable]
  for (const [terminal, flag] of [['x-terminal-emulator', '-e'], ['gnome-terminal', '--'], ['konsole', '-e'], ['xterm', '-e']]) {
    try {
      await launch(terminal, [flag, ...command], { env, cwd: directory })
      return
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  throw new Error('没有找到可用的系统终端')
}

async function performTrayAction(operation) {
  if (operation?.kind === 'show-message' && typeof operation.title === 'string' && typeof operation.message === 'string') {
    void dialog.showMessageBox({ type: 'info', title: operation.title.slice(0, 160), message: operation.message.slice(0, 1000),
      detail: typeof operation.detail === 'string' ? operation.detail.slice(0, 8000) : undefined }).catch(console.error)
    return
  }
  const directory = operation?.directory
  if (typeof directory !== 'string' || directory.includes('\0') || !isAbsolute(directory)) throw new Error('无效的数据目录')
  if (operation.kind === 'open-node-terminal') return openNodeTerminal(directory)
  if (operation.kind === 'open-folder') {
    const error = await shell.openPath(directory)
    if (error) throw new Error(error)
    return
  }
  throw new Error('不支持的桌面操作')
}

module.exports = { performTrayAction }
