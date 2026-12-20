'use strict'

const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { readFile, rename, writeFile, mkdir, rm, lstat } = require('node:fs/promises')
const { createRequire } = require('node:module')
const { join } = require('node:path')
const semver = require('semver')

const runtime = '@auto-mas/runtime'
const desktop = '@auto-mas/auto-mas-plugin-desktop'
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
    state[key] !== undefined && !validId(state[key]))) throw new Error('运行环境记录无效，请检查 environment/state.json。')
  return state
}

async function select(dataDir, state, current, registry) {
  const path = stateFile(dataDir)
  const temp = path + '.' + randomUUID()
  const next = { ...state, format: 1, current, previous: state?.current, pending: undefined, registry }
  if (next.failed === current) delete next.failed
  await writeFile(temp, JSON.stringify(next) + '\n', { flag: 'wx', mode: 0o600 })
  await rename(temp, path)
}

function compatible(pkg) {
  return pkg.name === runtime && pkg.autoMasRuntime?.launcher === launcher &&
    (!pkg.engines?.node || semver.satisfies(process.versions.node, pkg.engines.node))
}

async function describe(root) {
  const dir = join(root, 'node_modules', runtime)
  if (!(await lstat(dir)).isDirectory()) throw new Error('缺少 Runtime 安装目录。')
  const pkg = await json(join(dir, 'package.json'))
  if (!compatible(pkg)) throw new Error('此版本的 Runtime 与桌面启动器或 Node.js 不兼容。')
  const entry = createRequire(join(root, 'package.json')).resolve(runtime + '/desktop')
  return { root, entry, version: pkg.version }
}

async function restore(dataDir) {
  const state = await readState(dataDir)
  if (!state?.previous) throw new Error('未找到上次运行的环境。')
  const prior = await describe(releaseRoot(dataDir, state.previous))
  await select(dataDir, state, state.previous, state.registry)
  return prior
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

async function versions(registry, name, accept, signal) {
  const response = await fetch(new URL(name.replace('/', '%2f'), registry), {
    signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]), headers: { accept: 'application/json' },
  })
  if (!response.ok) throw new Error(name + ' 读取失败，HTTP ' + response.status)
  const data = await response.json()
  if (data?.name !== name || !data.versions) throw new Error(name + ' 的 npm 版本清单无效。')
  const choices = Object.entries(data.versions)
    .filter(([v, pkg]) => semver.valid(v) === v && pkg?.version === v && pkg.name === name && !pkg.deprecated && accept(pkg))
    .map(([v]) => v).sort(semver.rcompare)
  const stable = choices.filter(v => !semver.prerelease(v))
  const recommended = stable.includes(data['dist-tags']?.latest) ? data['dist-tags'].latest : stable[0]
  return { choices, recommended }
}

function runNode(root, cli, args, { signal, progress, request }) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', MAS_NPM_CLI: cli }
    for (const key of Object.keys(env)) {
      if (/^npm_config_/iu.test(key) || ['MAS_TOKEN', 'MAS_API_TOKEN', 'NODE_PATH', 'NODE_OPTIONS'].includes(key)) delete env[key]
    }
    const child = spawn(process.execPath, args, {
      cwd: root, env, windowsHide: true, signal, stdio: ['ignore', 'ignore', 'pipe', ...(request ? ['ipc'] : [])],
    })
    let diagnostics = ''
    let answer
    child.stderr.setEncoding('utf8').on('data', line => { diagnostics = (diagnostics + line).slice(-3000) })
    child.once('error', reject)
    if (request) {
      child.on('message', msg => {
        if (typeof msg?.progress === 'string') progress(msg.progress)
        if (msg?.done) answer = msg.value
      })
      child.send(request, error => { if (error) reject(error) })
    }
    child.once('close', code => {
      if (code === 0 && (!request || answer !== undefined)) resolve(answer)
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
    const result = await versions(registry, runtime, compatible, signal)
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
    if (!staged.legacy) {
      progress('正在下载 Runtime ' + version + ' 和核心组件')
      const manifest = { name: 'masc-environment', private: true, dependencies: { [runtime]: version } }
      await writeFile(join(root, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
      await runNode(root, cli, [cli, 'install', '--registry=' + registry, '--ignore-scripts', '--strict-peer-deps',
        '--legacy-peer-deps=false', '--no-audit', '--no-fund', '--engine-strict', '--fetch-retries=2',
        '--userconfig=' + join(root, '.user-npmrc'), '--globalconfig=' + join(root, '.global-npmrc')], { signal, progress })
      if ((await describe(root)).version !== version) throw new Error('已安装的 Runtime 版本与所选版本不一致。')
      progress('正在读取已有插件')
      const pkg = await json(join(root, 'node_modules', runtime, 'package.json'))
      staged.adapters = pkg.autoMasRuntime.adapters || []
      staged.sdk = pkg.dependencies?.['@auto-mas/plugin-sdk']
      staged.state = await readState(dataDir)
      let oldPackages = {}
      if (staged.state) {
        const previous = releaseRoot(dataDir, staged.state.current)
        try { oldPackages = (await json(join(previous, 'package.json'))).dependencies || {} }
        catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error }
      }
      staged.oldPackages = oldPackages
      let backend
      try { backend = (await json(join(dataDir, 'storage-state.json'))).active?.profile?.backend }
      catch (error) { if (error.code !== 'ENOENT') throw error }
      staged.driver = backend && backend !== 'sqlite' ? '@auto-mas/auto-mas-plugin-storage-' + backend : undefined
      if (staged.state?.pinned?.includes(runtime) && oldPackages[runtime] !== version) {
        throw new Error('Runtime 已锁定，请恢复原版本或先在插件市场解除锁定。')
      }
      staged.legacy = oldPackages[runtime]
        ? Object.keys(oldPackages).filter(name => name !== runtime)
        : await runNode(root, cli, [worker], { signal, progress, request: { action: 'legacy', dataDir } })
      if (staged.driver && !staged.legacy.includes(staged.driver)) staged.legacy.push(staged.driver)
      staged.existing = !!(staged.state || backend || staged.legacy.length || await lstat(join(dataDir, 'mas.db')).catch(() => false))
    }

    progress('正在核对专项适配与插件版本')
    const names = new Map([[desktop, '桌面强化']])
    for (const { name, title } of staged.adapters) {
      if (/^@auto-mas\/auto-mas-plugin-adapter-[a-z0-9-]+$/u.test(name)) names.set(name, title)
    }
    for (const name of staged.legacy) {
      if (!names.has(name) && /^(?:@[a-z0-9][a-z0-9_.-]*\/)?[a-z0-9][a-z0-9_.-]*$/u.test(name)) names.set(name, name)
    }
    const plugins = await Promise.all(Array.from(names, async ([name, title]) => {
      const pinned = staged.state?.pinned?.includes(name)
      const item = { name, title, desktop: name === desktop, legacy: staged.legacy.includes(name), pinned,
        required: name === staged.driver || pinned }
      try {
        const result = await versions(registry, name, pkg => {
          const peer = pkg.peerDependencies?.[runtime]
          const sdk = pkg.peerDependencies?.['@auto-mas/plugin-sdk']
          return (!pinned || pkg.version === staged.oldPackages[name]) &&
            (!sdk || semver.satisfies(staged.sdk, sdk)) && (!pkg.autoMas || pkg.autoMas.abi === 1) &&
            (peer ? semver.satisfies(version, peer) : !name.startsWith('@auto-mas/')) &&
            (!pkg.engines?.node || semver.satisfies(process.versions.node, pkg.engines.node))
        }, signal)
        if (result.choices.includes(staged.oldPackages[name])) result.recommended = staged.oldPackages[name]
        return { ...item, ...result }
      } catch (error) {
        signal.throwIfAborted()
        return { ...item, choices: [], error: error.message }
      }
    }))
    staged.plugins = plugins
    return { plugins, external: !!staged.driver, existing: staged.existing }
  }

  async function install({ packages, confirmed }) {
    if (!staged?.plugins) throw new Error('请先选择 Runtime。')
    if (staged.existing && !confirmed) throw new Error('请确认已备份原有数据，并核对原有插件。')
    const { registry, root, id } = staged
    for (const [name, version] of Object.entries(packages)) {
      if (!staged.plugins.some(item => item.name === name && item.choices.includes(version))) throw new Error('未找到兼容版本：' + name)
    }
    for (const item of staged.plugins) {
      if (item.required && !Object.hasOwn(packages, item.name)) throw new Error('当前环境需要兼容的 ' + item.name + '，请选择其他 Runtime 版本。')
    }
    progress('正在安装并校验所选插件')
    await runNode(root, cli, [worker], { signal, progress, request: { action: 'install', registry, packages, dataDir } })
    const result = await describe(root)
    signal.throwIfAborted()
    if (JSON.stringify(await readState(dataDir)) !== JSON.stringify(staged.state)) throw new Error('运行环境已经变更，请重启桌面端。')
    await select(dataDir, staged.state, id, registry)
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

module.exports = { readState, releaseRoot, describe, restore, defaultRegistry, createInstaller }
