import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, realpath } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const readJson = async path => JSON.parse(await readFile(path, 'utf8'))

async function installLocal() {
  const [directory, ...args] = process.argv.slice(2)
  const npm = process.env.npm_execpath
  if (!directory || args.length || !npm) throw new Error('用法：npm run install:local -- <npm 归档目录>')
  const folder = await realpath(resolve(directory))
  const index = await readJson(join(folder, 'index.json'))
  if (!Array.isArray(index)) throw new Error('npm 归档索引无效')
  const releases = new Map(index.map(entry => [`${entry.name}@${entry.version}`, entry]))
  const lock = await readJson(join(root, 'package-lock.json'))
  const archives = new Set()
  for (const [location, pkg] of Object.entries(lock.packages)) {
    const name = /(?:^|\/)node_modules\/(@auto-mas\/[^/]+)$/u.exec(location)?.[1]
    // Runtime 内置模块随外层归档一起校验，锁文件没有为它们记录独立摘要。
    if (!name || pkg.inBundle) continue
    const key = `${name}@${pkg.version}`
    const release = releases.get(key)
    const filename = `${name.slice(1).replace('/', '-')}-${pkg.version}.tgz`
    if (release?.file !== filename || release.integrity !== pkg.integrity) {
      throw new Error(`npm 归档与锁文件不匹配：${key}`)
    }
    const archive = await realpath(join(folder, filename))
    if (dirname(archive) !== folder) throw new Error(`npm 归档必须位于索引所在目录：${filename}`)
    if (!archives.has(archive)) {
      const hash = createHash('sha512')
      for await (const chunk of createReadStream(archive)) hash.update(chunk)
      if (`sha512-${hash.digest('base64')}` !== pkg.integrity) throw new Error(`npm 归档完整性校验失败：${key}`)
      archives.add(archive)
    }
  }
  if (!archives.size) throw new Error('锁文件未包含 AUTO-MAS 运行时依赖')
  const run = args => execFileSync(process.execPath, [npm, ...args], { cwd: root, stdio: 'inherit' })
  run(['cache', 'add', ...archives])
  run(['ci', '--prefer-offline'])
}

installLocal().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
