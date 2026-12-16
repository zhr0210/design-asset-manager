import { installInspector } from './inspector.js'
import { install } from './plugin-host.js'
if (location.hash) {
  sessionStorage.setItem('gallery-session', location.hash.slice(1))
  history.replaceState(null, '', location.pathname)
}
const renewing = sessionStorage.getItem('renewing')
const key = sessionStorage.getItem('gallery-session')
const scope = document.documentElement.dataset.scope
if (sessionStorage.getItem('scope') !== scope) {
  sessionStorage.clear()
  sessionStorage.setItem('gallery-session', key)
  sessionStorage.setItem('scope', scope)
}
const headers = { 'x-gallery': key, 'x-scope': scope }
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
      headers,
      body: JSON.stringify({ method, args }),
    })
    const result = await response.json()
    if (result.error) throw Object.assign(Error(result.error), { code: result.error })
    if (method !== 'search') $('error').textContent = ''
    return result.value
  } catch (e) {
    if (e.code === 'EXPIRED') {
      invalidateLibrary()
      invalidate()
      selected.clear()
      count()
      attachments = []
      answer = null
      renderAttachments()
      const container = document.querySelector('dialog[open]') ?? $('dock')
      container.append($('renew'))
      show('renew', true)
      $('renew').focus()
      $('error').textContent = '会话已到期，请重新申请并核对素材。'
      throw e
    }
    if (method !== 'search')
      $('error').textContent =
        e.message === 'STALE' ? '素材已换版，请重新查询并确认附件。' : '连接或任务不可用，请核对状态后重试。'
    throw e
  }
}
function useRenewedSession(next) {
  sessionStorage.setItem('gallery-session', next)
  sessionStorage.removeItem('renewing')
  sessionStorage.removeItem('analysis')
  location.reload()
}
async function checkRenewal(next) {
  try {
    const response = await fetch('/rpc', {
      method: 'POST',
      headers: { ...headers, 'x-gallery': next },
      body: JSON.stringify({ method: 'model', args: [] }),
    })
    if (!(await response.json()).value) return false
    useRenewedSession(next)
    return true
  } catch {
    return false
  }
}
$('renew').onclick = async () => {
  $('renew').disabled = true
  const next = sessionStorage.getItem('renewing') ?? crypto.randomUUID()
  sessionStorage.setItem('renewing', next)
  try {
    await rpc('renew', next)
    useRenewedSession(next)
  } catch {
    if (!(await checkRenewal(next))) {
      $('renew').disabled = false
      $('renew').textContent = '重新申请会话失败，请重试'
    }
  }
}
$('inspector').addEventListener('close', () => $('dock').append($('renew')))
const selected = new Map()
let generation = 0,
  attachments = [],
  asking = false,
  task,
  answer,
  displayed,
  lastCoverage = ''
let limit = 0
async function loadModel() {
  const model = await rpc('model').catch(() => ({ name: '本机助手信息不可用，请刷新重试', limit: 0 }))
  limit = model.limit
  $('model').textContent = model.name + ' · 仅将附件和问题交给本机，无云端费用'
  $('models').textContent = model.name + ' · 搜索覆盖见画廊。索引仅限本轮合成图。'
  if (!task && asking && !answer) renderAttachments()
}
const { update: selectionChanged, layout, invalidateLibrary } = install({ selected, image, element })
async function observeLibrary() {
  try {
    const result = await fetch('/changes', { method: 'POST', headers })
    if ((await result.text()) === 'changed') {
      invalidateLibrary()
      location.reload()
      return
    }
  } catch {}
  setTimeout(observeLibrary, 1000)
}
void observeLibrary()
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
  box.value = item.ref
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
const held = new Set()
function invalidate() {
  generation++
  displayed = null
  lastCoverage = ''
  held.clear()
  $('grid').replaceChildren()
  layout()
}
async function search() {
  const criteria = JSON.stringify([$('query').value, $('folder').value, $('mode').value])
  if (displayed !== criteria) invalidate()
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
  if (page.stale.length) {
    for (const ref of page.stale) selected.delete(ref)
    count()
  }
  if (held.size && displayed === criteria) {
    for (const box of $('grid').querySelectorAll('input:checked')) {
      if (page.stale.includes(box.value)) {
        box.disabled = true
        box.checked = false
      }
    }
    $('coverage').textContent =
      (page.stale.length ? '已取消换版素材勾选 · ' : '') + '保留当前顺序，请重新查询以更新。'
    return
  }
  displayed = criteria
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
$('grid').onpointerdown = (e) => held.add(e.pointerId)
$('grid').onkeydown = (e) => {
  if (['Enter', ' '].includes(e.key)) held.add(e.key)
}
window.addEventListener('keyup', (e) => held.delete(e.key))
window.addEventListener('blur', () => held.clear())
for (const event of ['pointerup', 'pointercancel'])
  window.addEventListener(event, (e) => held.delete(e.pointerId))
$('folder').onchange = $('mode').onchange = $('refresh').onclick = $('search').onclick = search
$('query').onkeydown = (e) => {
  if (e.key === 'Enter' && !e.isComposing && !e.repeat && e.keyCode !== 229) search()
}
$('query').oninput = () => {
  invalidate()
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
  answer = null
  attachments = [...selected.values()]
  renderAttachments()
}
function renderAttachments() {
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
  task = crypto.randomUUID()
  sessionStorage.setItem('analysis', JSON.stringify({ task, question, attachments }))
  try {
    await rpc(
      'start',
      attachments.map((a) => a.ref),
      question,
      true,
      task,
    )
  } catch (e) {
    if (['STALE', 'INVALID', 'CONSENT', 'NO_MODEL', 'DENIED'].includes(e.code)) {
      $('job').textContent = '未启动分析，请核对模型和附件。'
      finishTask()
      return
    }
    $('job').textContent = '任务未确认，请核对连接。'
    show('resume', true)
    show('cancel', true)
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
        answer = { id: task, output: job.output, images: attachments }
        $('job').textContent = '模型推演 · ' + answer.output
        show('review', true)
        break
      }
      if (job.state !== 'running') {
        $('job').textContent = job.state === 'cancelled' ? '已取消' : '分析失败，请核对后重试'
        break
      }
      await new Promise((r) => setTimeout(r, 250))
    }
  } catch (e) {
    if (e.code === 'STALE') {
      $('job').textContent = '本次会话未找到原任务，请核对后再发送。'
      finishTask()
      return
    }
    $('job').textContent = '未能确认分析结果，请核对原任务。'
    show('resume', true)
    return
  }
  finishTask()
}
function finishTask() {
  task = null
  sessionStorage.removeItem('analysis')
  show('cancel', false)
  show('resume', false)
  $('update').disabled = false
  $('send').disabled = !attachments.length || attachments.length > limit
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
const recover = installInspector({ rpc, current: () => answer })
if (renewing) void checkRenewal(renewing)
void loadModel()
void search()
const activeTask = JSON.parse(sessionStorage.getItem('analysis'))
if (activeTask) {
  task = activeTask.task
  attachments = activeTask.attachments
  $('question').value = activeTask.question
  renderAttachments()
  toggle(true)
  $('send').disabled = $('update').disabled = true
  $('job').textContent = '任务未确认，请核对原任务。'
  show('resume', true)
  show('cancel', true)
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

$('exitOffers').onclick = () => $('external').close()
$('external').onclose = () => $('dock').append($('renew'))
$('inbox').onclick = async () => {
  const offers = $('offers')
  offers.textContent = '正在核对…'
  $('external').showModal()
  try {
    const { items, history } = await rpc('inbox')
    offers.textContent = items.length ? '' : '暂无待审提案'
    for (const item of items) {
      const row = element('article')
      row.append(
        element('b', item.caller + ' · ' + item.action + ' · ' + item.target),
        element('small', '提案号 ' + item.id),
        image(item),
      )
      if (item.companion) row.append(element('p', '参考图 · ' + item.companion))
      if (item.source) row.append(element('p', '来源 · ' + item.source))
      if (item.text) row.append(element('p', '原内容 · ' + (item.before || '空')), element('p', item.text))
      const decision = element('div')
      const accept = element('button', '批准提案'),
        reject = element('button', '拒绝提案')
      decision.append(accept, reject)
      const decide = async (yes) => {
        accept.disabled = reject.disabled = true
        try {
          const result = await rpc('decide', item.id, yes)
          decision.textContent =
            result.state === 'committed'
              ? '已保存'
              : result.state === 'rejected'
                ? '已拒绝'
                : '版本冲突，未保存'
        } catch (e) {
          decision.textContent =
            e.code === 'STALE' ? '提案已失效或已处理，请核对结果' : '结果未知，请核对回执'
        }
      }
      accept.onclick = () => decide(true)
      reject.onclick = () => decide(false)
      row.append(decision)
      offers.append(row)
    }
    if (history.length) offers.append(element('h3', '已处理回执'))
    for (const record of history) {
      const result =
        record.state === 'committed' ? '已保存' : record.state === 'rejected' ? '已拒绝' : '版本冲突，未保存'
      offers.append(
        element('p', record.caller + ' · ' + record.target + ' · ' + result + ' · 提案号 ' + record.id),
      )
    }
  } catch {
    offers.textContent = '未能读取提案，请检查连接后重试。'
  }
}
