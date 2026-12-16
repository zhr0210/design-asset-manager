import { install } from './plugin-host.js'
if (location.hash) {
  sessionStorage.setItem('gallery-session', location.hash.slice(1))
  history.replaceState(null, '', location.pathname)
}
const key = sessionStorage.getItem('gallery-session')
const $ = (id) => document.getElementById(id)
const show = (id, visible) => ($(id).hidden = !visible)
function element(tag, text = '') {
  const el = document.createElement(tag)
  el.textContent = text
  return el
}
function image(item) {
  const img = element('img')
  img.src = 'data:image/png;base64,' + item.png
  img.alt = item.name
  return img
}
async function rpc(method, ...args) {
  try {
    const response = await fetch('/rpc', {
      method: 'POST',
      headers: { 'x-gallery': key },
      body: JSON.stringify({ method, args }),
    })
    const result = await response.json()
    if (result.error) throw Error(result.error)
    $('error').textContent = ''
    return result.value
  } catch (e) {
    $('error').textContent =
      e.message === 'STALE' ? '素材已换版，请重新查询并确认附件。' : '连接或任务不可用，请核对状态后重试。'
    throw e
  }
}
const selected = new Map()
let generation = 0,
  attachments = [],
  asking = false,
  task,
  answer,
  target,
  operation,
  pointer = false,
  queued
const model = await rpc('model')
$('model').textContent = model + ' · 仅将附件和问题交给本机，无云端费用'
$('models').textContent = model + ' · 搜索覆盖见画廊。索引仅限本轮合成图。'
const selectionChanged = install({ selected, image, element })
function count() {
  selectionChanged()
  $('count').textContent = selected.size ? '已选 ' + selected.size : ''
  show('clear', selected.size)
}
function tile(item) {
  const card = element('figure'),
    box = element('input'),
    caption = element('figcaption')
  box.type = 'checkbox'
  box.setAttribute('aria-label', '勾选 ' + item.name)
  box.checked = selected.has(item.ref)
  box.onchange = () => {
    if (box.checked) selected.set(item.ref, item)
    else selected.delete(item.ref)
    count()
  }
  caption.append(
    element('b', item.name + ' · ' + item.folder + ' · v' + item.version),
    element('span', item.reason + ' · ' + item.color),
  )
  if (item.prompt) caption.append(element('p', item.prompt))
  card.append(image(item), box, caption)
  return card
}
async function search() {
  const token = ++generation
  const q = $('query').value
  $('coverage').textContent = '本机查询中…'
  const page = await rpc('search', q, $('folder').value, $('mode').value)
  if (token !== generation) return
  function publish() {
    if (token !== generation) return
    $('grid').replaceChildren(...page.items.map(tile))
    $('grid').scrollTop = 0
    $('coverage').textContent =
      page.items.length +
      '/' +
      page.total +
      ' 张 · ' +
      (page.coverage
        ? '图文 ' + page.coverage + '/' + page.scope
        : (q && $('mode').value !== 'text' ? '图文未就绪 · ' : '') + '文字 ' + page.scope + ' 张') +
      (page.total ? '' : ' · 无匹配')
  }
  if (pointer) queued = publish
  else publish()
}
$('grid').onpointerdown = () => (pointer = true)
function release() {
  pointer = false
  setTimeout(() => {
    queued?.()
    queued = null
  }, 0)
}
window.addEventListener('pointerup', release)
window.addEventListener('pointercancel', release)
$('folder').onchange = $('mode').onchange = $('refresh').onclick = $('search').onclick = search
$('query').onkeydown = (e) => {
  if (e.key === 'Enter' && !e.isComposing && !e.repeat && e.keyCode !== 229) search()
}
$('query').oninput = () => {
  generation++
  $('coverage').textContent = '回车搜索'
}
$('clear').onclick = () => {
  selected.clear()
  for (const box of $('grid').querySelectorAll('input')) box.checked = false
  count()
}
$('reset').onclick = () => {
  $('folder').value = $('query').value = ''
  search()
}
$('toggle').onclick = () => {
  show('folders', $('folders').hidden)
  $('toggle').setAttribute('aria-expanded', String(!$('folders').hidden))
}
$('settings').onclick = () => {
  show('workspace', false)
  show('preferences', true)
  $('return').focus()
}
$('return').onclick = () => {
  show('preferences', false)
  show('workspace', true)
  $('settings').focus()
}
function sync() {
  attachments = [...selected.values()]
  $('attachments').replaceChildren(
    ...attachments.map((a, i) => {
      const li = element('li')
      li.append(image(a), element('span', i + 1 + ' · ' + a.name + ' v' + a.version))
      return li
    }),
  )
  $('send').disabled = attachments.length < 1 || attachments.length > 2 || model === '未配置本机助手'
  $('job').textContent = $('send').disabled ? '请确认本机模型就绪并勾选一至两张图片。' : ''
  show('review', false)
}
function toggle(on) {
  asking = on
  if (on && !attachments.length) sync()
  for (const id of ['query', 'search', 'ask', 'filters']) show(id, !on)
  for (const id of ['assistant', 'question', 'send']) show(id, on)
  $(on ? 'question' : 'query').focus()
}
$('ask').onclick = () => toggle(true)
$('back').onclick = () => toggle(false)
window.addEventListener('keydown', (e) => {
  if (
    e.key === 'Escape' &&
    !e.isComposing &&
    asking &&
    !$('workspace').hidden &&
    !document.querySelector('dialog[open]')
  )
    toggle(false)
})
$('update').onclick = sync
$('send').onclick = async () => {
  const question = $('question').value.trim()
  if (!question || task) return
  $('send').disabled = $('update').disabled = true
  show('review', false)
  $('job').textContent = '正在准备本机分析…'
  try {
    task = await rpc(
      'start',
      attachments.map((a) => a.ref),
      question,
      true,
    )
    show('cancel', true)
    while (task) {
      const job = await rpc('status', task)
      if (job.state === 'done') {
        answer = job.output
        $('job').textContent = '模型推演 · ' + answer
        show('review', true)
        break
      }
      if (job.state !== 'running') {
        $('job').textContent = job.state === 'cancelled' ? '已取消' : '分析失败，请核对后重试'
        break
      }
      await new Promise((r) => setTimeout(r, 250))
    }
  } catch {
    $('job').textContent = '未能确认分析结果'
  } finally {
    task = null
    show('cancel', false)
    $('send').disabled = $('update').disabled = false
  }
}
$('cancel').onclick = () => rpc('cancel', task)
$('review').onclick = () => {
  target = attachments[0]
  $('target').textContent =
    '推演建议 → ' + target.name + ' · v' + target.version + ' · 原内容 ' + (target.prompt || '空')
  $('draft').value = answer
  $('receipt').textContent = ''
  operation = null
  $('save').disabled = false
  show('lookup', false)
  $('inspector').showModal()
}
const recovery = 'gallery-review'
function receipt(result) {
  if (['committed', 'rejected'].includes(result.state)) sessionStorage.removeItem(recovery)
  $('receipt').textContent =
    result.state === 'committed'
      ? '已保存'
      : result.state === 'conflict'
        ? '内容冲突，当前版本为 ' + result.current + '。草稿保留在上方。'
        : '未确认保存 · ' + result.state
  show('lookup', result.state === 'unknown' || result.state === 'pending')
}
$('save').onclick = async () => {
  $('save').disabled = true
  try {
    operation = await rpc('propose', target.ref, $('draft').value)
    sessionStorage.setItem(
      recovery,
      JSON.stringify({ operation, description: $('target').textContent, draft: $('draft').value }),
    )
    receipt(await rpc('review', operation, true))
  } catch {
    $('receipt').textContent = operation ? '结果未知，请查回执' : '未送审，检查连接或素材版本，草稿已保留'
    show('lookup', operation)
    $('save').disabled = !!operation
  }
}
$('lookup').onclick = async () => receipt(await rpc('receipt', operation))
$('dismiss').onclick = () => $('inspector').close()
await search()
const recovered = sessionStorage.getItem(recovery)
if (recovered) {
  const saved = JSON.parse(recovered)
  operation = saved.operation
  $('target').textContent = saved.description
  $('draft').value = saved.draft
  $('save').disabled = true
  receipt({ state: 'unknown' })
  $('inspector').showModal()
}
const commands = new Map([
  ['全部', $('reset').onclick],
  ['刷新', search],
])
const pins = []
function renderPins() {
  $('pins').replaceChildren()
  $('commands').replaceChildren()
  function add(parent, label, action) {
    const button = element('button', label)
    button.onclick = action
    $(parent).append(button)
  }
  for (const key of pins) add('pins', key, commands.get(key))
  for (const key of commands.keys()) {
    const index = pins.indexOf(key)
    add('commands', (index < 0 ? '固定 ' : '取消固定 ') + key, () => {
      if (index < 0) pins.push(key)
      else pins.splice(index, 1)
      renderPins()
    })
    if (index > 0)
      add('commands', '上移 ' + key, () => {
        pins.splice(index, 1)
        pins.splice(index - 1, 0, key)
        renderPins()
      })
  }
}
renderPins()
