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
    if (method !== 'search') $('error').textContent = ''
    return result.value
  } catch (e) {
    if (method !== 'search')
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
  inputs,
  saving = false,
  operation,
  pointer = false,
  lastCoverage = ''
const { name: model, limit } = await rpc('model')
$('model').textContent = model + ' · 仅将附件和问题交给本机，无云端费用'
$('models').textContent = model + ' · 搜索覆盖见画廊。索引仅限本轮合成图。'
const { update: selectionChanged, layout } = install({ selected, image, element })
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
  if (item.revision) caption.append(element('p', '修改建议 · ' + item.revision))
  card.append(image(item), box, caption)
  return card
}
async function search() {
  const token = ++generation
  const q = $('query').value
  $('coverage').textContent = '本机查询中…'
  let page
  try {
    page = await rpc('search', q, $('folder').value, $('mode').value, [...selected.keys()])
  } catch {
    if (token === generation)
      $('coverage').textContent =
        '查询失败，请重新查询。' + (lastCoverage ? '上次结果 · ' + lastCoverage : '')
    return
  }
  if (token !== generation) return
  if (pointer) {
    $('coverage').textContent = '保留当前顺序，请重新查询以更新。'
    return
  }
  if (page.stale.length) {
    for (const ref of page.stale) selected.delete(ref)
    count()
  }
  $('grid').replaceChildren(...page.items.map(tile))
  layout()
  $('grid').scrollTop = 0
  lastCoverage = $('coverage').textContent =
    (page.stale.length ? '已取消换版素材勾选 · ' : '') +
    page.items.length +
    '/' +
    page.total +
    ' 张 · ' +
    (page.coverage
      ? '图文 ' + page.coverage + '/' + page.scope
      : (page.degraded ? '图文查询失败，已回退 · ' : q && $('mode').value !== 'text' ? '图文未就绪 · ' : '') +
        '文字 ' +
        page.scope +
        ' 张') +
    (page.total ? '' : ' · 无匹配')
}
$('grid').onpointerdown = () => (pointer = true)
$('grid').onkeydown = (e) => {
  if (['Enter', ' '].includes(e.key)) pointer = true
}
function release() {
  pointer = false
}
window.addEventListener('keyup', release)
window.addEventListener('blur', release)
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
  $('send').disabled = attachments.length < 1 || attachments.length > limit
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
  } catch {
    $('job').textContent = '任务未确认，请核对连接。'
    $('send').disabled = $('update').disabled = false
    return
  }
  await poll()
}
async function poll() {
  show('resume', false)
  show('cancel', true)
  try {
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
    task = null
  } catch {
    $('job').textContent = '未能确认分析结果，请核对原任务。'
    show('resume', true)
    return
  }
  show('cancel', false)
  $('send').disabled = $('update').disabled = false
}
$('resume').onclick = poll
$('cancel').onclick = async () => {
  try {
    await rpc('cancel', task)
    if (!$('resume').hidden) await poll()
  } catch {
    $('job').textContent = '取消未确认，请核对原任务。'
  }
}
$('review').onclick = () => {
  if (saving) return
  if (recover()) return
  inputs = attachments.map((a) => a.ref)
  const target = attachments[0]
  $('draft').readOnly = false
  $('field').value = 'prompt'
  $('field').disabled = false
  $('field').onchange = () => {
    $('target').textContent =
      '推演建议 → ' +
      target.name +
      ' · v' +
      target.version +
      ' · 原内容 ' +
      (target[$('field').value] || '空')
    $('draft').setAttribute('aria-label', $('field').selectedOptions[0].textContent)
  }
  $('field').onchange()
  $('draft').value = answer
  $('receipt').textContent = ''
  operation = null
  $('save').disabled = false
  show('lookup', false)
  $('inspector').showModal()
}
const recovery = 'gallery-review'
function receipt(result) {
  if (!['unknown', 'pending'].includes(result.state)) sessionStorage.removeItem(recovery)
  $('save').disabled = result.state !== 'pending'
  if (result.state === 'committed') show('review', false)
  $('receipt').textContent =
    result.state === 'committed'
      ? '已保存'
      : result.state === 'pending'
        ? '等待确认，仍使用原提案。'
        : result.staleAttachment
          ? '另一张附件已换版，请重新查询并确认。当前草稿未写入。'
          : result.state === 'conflict'
            ? '内容冲突，当前版本为 ' + result.current + '。草稿保留在上方。'
            : '未确认保存 · ' + result.state
  show('lookup', result.state === 'unknown' || result.state === 'pending')
}
$('save').onclick = async () => {
  if (saving) return
  saving = true
  $('field').disabled = $('draft').readOnly = $('save').disabled = $('dismiss').disabled = true
  show('lookup', false)
  try {
    if (!operation) operation = await rpc('propose', inputs, $('draft').value, $('field').value)
    sessionStorage.setItem(
      recovery,
      JSON.stringify({
        operation,
        field: $('field').value,
        description: $('target').textContent,
        draft: $('draft').value,
      }),
    )
    receipt(await rpc('review', operation, true))
  } catch {
    $('receipt').textContent = operation ? '结果未知，请查回执' : '未送审，检查连接或素材版本，草稿已保留'
    show('lookup', operation)
    $('field').disabled = $('draft').readOnly = $('save').disabled = !!operation
  } finally {
    saving = $('dismiss').disabled = false
  }
}
$('inspector').oncancel = (e) => {
  if (saving) e.preventDefault()
}
$('lookup').onclick = async () => {
  const id = operation
  $('lookup').disabled = true
  try {
    const result = await rpc('receipt', id)
    if (operation === id) receipt(result)
  } catch {
    $('receipt').textContent = '查回执失败，请恢复连接后重试'
  } finally {
    $('lookup').disabled = false
  }
}
$('dismiss').onclick = () => $('inspector').close()
await search()
function recover() {
  const recovered = sessionStorage.getItem(recovery)
  if (!recovered) return false
  $('draft').readOnly = true
  const saved = JSON.parse(recovered)
  $('field').value = saved.field
  $('field').disabled = true
  $('draft').setAttribute('aria-label', $('field').selectedOptions[0].textContent)
  operation = saved.operation
  $('target').textContent = saved.description
  $('draft').value = saved.draft
  $('save').disabled = true
  receipt({ state: 'unknown' })
  $('inspector').showModal()
  return true
}
recover()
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
