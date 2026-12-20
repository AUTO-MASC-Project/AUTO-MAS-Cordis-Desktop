'use strict'

const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { readFile, realpath, rename, writeFile, mkdir, rm, lstat } = require('node:fs/promises')
const { createRequire } = require('node:module')
const { isAbsolute, join, relative, sep } = require('node:path')
const semver = require('semver')

const runtime = '@auto-mas/runtime'
const launcher = 2
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]+$/u.test(id)
const releaseRoot = (dataDir, id) => join(dataDir, 'environment', 'releases', id)
const stateFile = dataDir => join(dataDir, 'environment', 'state.json')
const json = async path => JSON.parse(await readFile(path, 'utf8'))
const defaultRegistry = 'https://registry.npmjs.org/'

async function readState(dataDir) {
  let state
  try { state = await json(stateFile(dataDir)) }
  catch (error) { if (error.code === 'ENOENT') return; throw error }
  if (state?.format !== 1 || !validId(state.current) || ['previous', 'pending'].some(key =>
    state[key] !== undefined && !validId(state[key])) || state.pinned !== undefined &&
    (!Array.isArray(state.pinned) || state.pinned.some(name => typeof name !== 'string'))) {
    throw new Error('运行环境记录无效，请检查 environment/state.json。')
  }
  return state
}

async function select(dataDir, state, id, registry, signal) {
  const target = await describe(releaseRoot(dataDir, id))
  const current = state && await describe(releaseRoot(dataDir, state.current)).catch(() => undefined)
  // Never replace an intact previous release with a missing current release.
  const next = current
    ? { ...state, pending: id, pendingRegistry: registry }
    : { ...state, format: 1, current: id, registry, pending: undefined, pendingRegistry: undefined, failed: undefined }
  if (next.current === next.previous) {
    delete next.previous
    delete next.previousRegistry
  }
  const path = stateFile(dataDir)
  const temp = path + '.' + randomUUID()
  await writeFile(temp, JSON.stringify(next) + '\n', { flag: 'wx', mode: 0o600 })
  try {
    if (JSON.stringify(await readState(dataDir)) !== JSON.stringify(state)) throw new Error('运行环境已经变更，请重启桌面端。')
    signal?.throwIfAborted()
    await rename(temp, path)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
  // The old launch script may itself be the reason the user requested repair.
  return target
}

function compatible(pkg) {
  return pkg.name === runtime && pkg.autoMasRuntime?.launcher === launcher &&
    (!pkg.engines?.node || semver.satisfies(process.versions.node, pkg.engines.node))
}

async function resolveRuntime(root, subpath) {
  const dir = await realpath(join(root, 'node_modules', runtime))
  const entry = createRequire(join(root, 'package.json')).resolve(runtime + '/' + subpath)
  const path = relative(dir, entry)
  if (isAbsolute(path) || path.startsWith('..' + sep)) throw new Error('Runtime 启动入口位于安装目录之外。')
  return entry
}

async function describe(root) {
  const dir = join(root, 'node_modules', runtime)
  if (!(await lstat(dir)).isDirectory()) throw new Error('缺少 Runtime 安装目录。')
  const pkg = await json(join(dir, 'package.json'))
  if (!compatible(pkg)) throw new Error('此版本的 Runtime 与桌面启动器或 Node.js 不兼容。')
  const project = await json(join(root, 'package.json'))
  if (!project.private || !semver.valid(pkg.version) || project.dependencies?.[runtime] !== pkg.version) {
    throw new Error('运行环境的 npm 项目与已安装的 Runtime 版本不一致。')
  }
  const entry = await resolveRuntime(root, 'desktop')
  return { root, entry, version: pkg.version }
}

async function restore(dataDir, signal) {
  const state = await readState(dataDir)
  if (!state?.previous) throw new Error('未找到上次运行的环境。')
  return select(dataDir, state, state.previous, state.previousRegistry ?? state.registry, signal)
}

function registryUrl(value) {
  const url = URL.parse(value)
  if (!url || url.username || url.password || url.search || url.hash ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))) {
    throw new Error('请输入有效的 HTTPS 软件源地址。')
  }
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url.href
}

async function runtimeVersions(registry, signal) {
  const name = runtime
  const response = await fetch(new URL(name.replace('/', '%2f'), registry), {
    signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]), headers: { accept: 'application/json' },
  })
  if (!response.ok) throw new Error(name + ' 读取失败，HTTP ' + response.status)
  const data = await response.json()
  if (data?.name !== name || !data.versions) throw new Error(name + ' 的 npm 版本清单无效。')
  const choices = Object.entries(data.versions)
    .filter(([v, pkg]) => semver.valid(v) === v && pkg?.version === v && pkg.name === name && !pkg.deprecated && compatible(pkg))
    .map(([v]) => v).sort(semver.rcompare)
  const stable = choices.filter(v => !semver.prerelease(v))
  const recommended = stable.includes(data['dist-tags']?.latest) ? data['dist-tags'].latest : stable[0]
  return { choices, recommended }
}

function runNode(root, cli, args, { signal, progress, request }) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', MAS_NPM_CLI: cli }
    for (const key of Object.keys(env)) {
      if (/^npm_config_/iu.test(key) || ['MAS_TOKEN', 'MAS_API_TOKEN', 'NODE_PATH', 'NODE_OPTIONS'].includes(key)) delete env[key]
    }
    const child = spawn(process.execPath, args, {
      cwd: root, env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', ...(request ? ['ipc'] : [])],
    })
    // Let the installation worker abort its own npm child before removing the staged project.
    function cancel() {
      if (request?.action === 'install' && child.connected) child.send({ action: 'cancel' }, () => {})
      else child.kill()
    }
    signal.addEventListener('abort', cancel, { once: true })
    let diagnostics = ''
    let answer
    let failure
    child.stderr.setEncoding('utf8').on('data', line => { diagnostics = (diagnostics + line).slice(-3000) })
    child.on('error', error => { failure = error })
    if (request) {
      child.on('message', msg => {
        if (typeof msg?.progress === 'string') progress(msg.progress)
        if (msg?.done) answer = msg.value
      })
      child.send(request, error => {
        if (error) { failure = error; child.kill() }
      })
    }
    child.once('close', code => {
      signal.removeEventListener('abort', cancel)
      if (signal.aborted || failure) reject(signal.reason || failure)
      else if (code === 0 && (!request || answer !== undefined)) resolve(answer)
      else reject(new Error(diagnostics.trim() || '安装进程意外结束，请检查网络和磁盘空间。'))
    })
  })
}

// Bootstrap only the chosen Runtime. Its environment API handles all plugin installation.
function createInstaller(dataDir, cli, signal, progress) {
  let catalog
  let staged
  const releases = join(dataDir, 'environment', 'releases')
  const worker = join(__dirname, 'environment-worker.cjs')
  async function list(value) {
    const registry = registryUrl(value)
    const result = await runtimeVersions(registry, signal)
    if (!result.choices.length) throw new Error('该软件源尚无兼容的 Runtime，请检查软件源或稍后重试。')
    catalog = { registry, ...result }
    return result
  }

  async function prepare(version) {
    if (!catalog?.choices.includes(version)) throw new Error('请选择兼容的 Runtime 版本。')
    const { registry } = catalog
    if (!staged || staged.version !== version || staged.registry !== registry) {
      await discard()
      const id = randomUUID()
      const root = join(releases, id)
      await mkdir(root, { recursive: true })
      staged = { id, root, registry, version }
    }
    const { root } = staged
    if (!staged.bootstrapped) {
      progress('正在下载 Runtime ' + version + ' 和核心组件')
      const manifest = { name: 'masc-environment', private: true }
      await writeFile(join(root, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
      await runNode(root, cli, [cli, 'install', runtime + '@' + version, '--save-exact', '--prefix', root, '--workspaces=false',
        '--registry=' + registry, '--ignore-scripts', '--strict-peer-deps', '--legacy-peer-deps=false', '--include=optional',
        '--package-lock=true', '--force=false', '--no-audit', '--no-fund', '--engine-strict', '--fetch-retries=2',
        '--userconfig=' + join(root, '.user-npmrc'), '--globalconfig=' + join(root, '.global-npmrc')], { signal, progress })
      if ((await describe(root)).version !== version) throw new Error('已安装的 Runtime 版本与所选版本不一致。')
      staged.bootstrapped = true
    }

    progress('正在核对原有插件与可用版本')
    staged.options = undefined
    staged.state = await readState(dataDir)
    staged.options = await runNode(root, cli, [worker], {
      signal, progress, request: { action: 'options', registry, dataDir },
    })
    return staged.options
  }

  async function install({ packages, confirmed }) {
    if (!staged?.options) throw new Error('请先选择 Runtime。')
    if (staged.options.existing && !confirmed) throw new Error('请确认已备份原有数据，并核对原有插件。')
    const { registry, root, id } = staged
    for (const [name, version] of Object.entries(packages)) {
      if (!staged.options.plugins.some(item => item.name === name && item.choices.includes(version))) throw new Error('未找到兼容版本：' + name)
    }
    for (const item of staged.options.plugins) {
      if (item.required && !Object.hasOwn(packages, item.name)) throw new Error('当前环境需要兼容的 ' + item.name + '，请选择其他 Runtime 版本。')
    }
    progress('正在安装并校验所选插件')
    await runNode(root, cli, [worker], { signal, progress, request: { action: 'install', registry, packages, dataDir } })
    const result = await select(dataDir, staged.state, id, registry, signal)
    staged = undefined
    return result
  }

  async function discard() {
    if (staged) {
      const { root } = staged
      staged = undefined
      await rm(root, { force: true, recursive: true, maxRetries: 4, retryDelay: 250 })
    }
  }
  return { list, prepare, install, discard }
}

module.exports = { readState, releaseRoot, resolveRuntime, describe, restore, defaultRegistry, createInstaller }
