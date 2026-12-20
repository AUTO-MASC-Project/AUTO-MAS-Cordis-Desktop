'use strict'

const bridge = window.installer
const $ = id => document.getElementById(id)
const labels = ['runtime', 'plugins', 'working']
let page = 0
let busy = false
let rows = []

function display(message, error = false) {
  const status = $('status').parentElement
  status.hidden = !message
  status.classList.toggle('error', error)
  $('status').textContent = message
  status.scrollTop = 0
}

function controls() {
  $('next').disabled = busy || (page === 0 ? !$('version').value : !$('confirm').hidden && !$('confirmed').checked)
  $('back').disabled = busy
  $('registry').disabled = busy
  $('version').disabled = busy || !$('version').value
  $('refresh').disabled = busy
  $('restore').disabled = busy
  $('count').textContent = '已选 ' + rows.filter(row => row.check.checked).length + ' 个插件'
}

function show(index) {
  page = index
  labels.forEach((id, i) => { $(id).hidden = i !== page })
  document.querySelectorAll('li').forEach((li, i) => {
    if (i === page) li.setAttribute('aria-current', 'step')
    else li.removeAttribute('aria-current')
  })
  $('back').hidden = page !== 1
  $('next').hidden = page === 2
  $('next').textContent = page === 0 ? '下载并继续' : '安装并启动'
  $('confirm').hidden = page !== 1 || $('legacy').hidden
  display('')
  controls()
}

async function perform(progress, request, done) {
  if (busy) return
  busy = true
  controls()
  display(progress)
  try {
    const result = await request()
    if (!result.ok) throw new Error(result.error)
    display('')
    done(result.data)
  } catch (error) {
    if (page === 2) show(1)
    display(error.message, true)
  } finally {
    busy = false
    controls()
  }
}

function resetVersion() {
  $('version').replaceChildren(new Option('请先刷新版本', ''))
  display('')
  controls()
}

function refresh() {
  resetVersion()
  perform('正在查询兼容版本', () => bridge.list($('registry').value.trim()), result => {
    const select = $('version')
    select.replaceChildren(...result.choices.map(v => new Option(v === result.recommended ? v + ' · 推荐' : v, v)))
    select.value = result.recommended || result.choices[0]
  })
}

function pluginRow(item) {
  const group = document.createElement('div')
  group.className = 'plugin'
  const label = document.createElement('label')
  const check = document.createElement('input')
  check.type = 'checkbox'
  check.checked = !!item.choices.length && (item.selected || item.required)
  check.disabled = !item.choices.length || item.required
  const title = document.createElement('span')
  title.textContent = item.title
  label.append(check, title)
  if (item.legacy) {
    const tag = document.createElement('em')
    tag.textContent = item.pinned ? '已锁定' : item.required ? '存储必需' : '原有'
    label.append(tag)
  }
  group.append(label)
  const select = document.createElement('select')
  if (item.choices.length) {
    select.setAttribute('aria-label', item.title + ' 版本')
    select.replaceChildren(...item.choices.map(v => new Option(v, v)))
    select.value = item.recommended || item.choices[0]
    select.disabled = !check.checked || item.pinned
    check.onchange = () => { select.disabled = !check.checked; controls() }
    group.append(select)
  } else {
    const message = document.createElement('small')
    message.textContent = item.error || '暂无兼容版本'
    group.append(message)
  }
  rows.push({ check, select, name: item.name })
  return group
}

function choose({ plugins, external, existing }) {
  rows = []
  $('choices').replaceChildren(...plugins.map(pluginRow))
  $('legacy').hidden = !existing
  $('legacy').textContent = external
    ? '已检测到外部数据库。请备份数据库和配置，并手动核对专项适配。其他未列出的插件可在市场安装。'
    : '请核对标记为「原有」的插件。未勾选或没有兼容版本的插件不会安装，原有配置会保留。'
  $('confirmed').checked = false
  show(1)
}

function start() {
  show(2)
  display('正在启动 AUTO-MASC')
}

function install() {
  const packages = Object.fromEntries(rows.filter(row => row.check.checked).map(row => [row.name, row.select.value]))
  const confirmed = $('confirmed').checked
  show(2)
  perform('正在核对插件', () => bridge.install({ packages, confirmed }), start)
}

$('registry').oninput = resetVersion
$('registry').onkeydown = e => { if (e.key === 'Enter') refresh() }
$('refresh').onclick = refresh
$('confirmed').onchange = controls
$('back').onclick = () => show(0)
$('next').onclick = () => {
  if (page === 0) perform('正在准备运行环境', () => bridge.prepare($('version').value), choose)
  else install()
}
for (const id of ['all', 'none']) {
  $(id).onclick = () => {
    for (const { check, select } of rows) {
      if (check.disabled) continue
      check.checked = id === 'all'
      select.disabled = !check.checked
    }
    controls()
  }
}
$('restore').onclick = () => {
  if (window.confirm('只恢复上一版本的程序，数据库和配置不会回退。请确认数据兼容且已备份。')) {
    perform('正在恢复上一版本', () => bridge.restore(), start)
  }
}

bridge.progress(message => display(message))
bridge.info().then(result => {
  if (!result.ok) return display(result.error, true)
  const info = result.data
  $('desktop').textContent = 'Desktop ' + info.version
  $('node').textContent = 'Node.js ' + info.nodeVersion
  $('registry').value = info.registry
  $('directory').textContent = info.dataDir
  $('repair').hidden = !info.error && !info.previous
  $('reason').textContent = info.error || '可以重新安装运行环境，也可以切回上一版本。'
  $('restore').hidden = !info.previous
  if (!info.previous) refresh()
  else resetVersion()
})
