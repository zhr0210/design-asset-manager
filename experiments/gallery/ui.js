import { installDetails } from './details.js'
import { installCommands } from './commands.js'
import { installInbox } from './inbox.js'
import { installSession } from './session.js'
import { installAssistant } from './assistant.js'
import { install } from './plugin-host.js'
const $ = (id) => document.getElementById(id)
const show = (id, visible) => ($(id).hidden = !visible)
function element(tag, text = '') {
  const el = document.createElement(tag)
  el.textContent = text
  return el
}
let gridLoads = new AbortController()
async function loadImage(img, ref, signal, onError) {
  try {
    const blob = await rpc.preview(ref, signal)
    if (!img.isConnected || signal?.aborted) return
    const url = URL.createObjectURL(blob)
    try {
      img.src = url
      await img.decode()
    } finally {
      URL.revokeObjectURL(url)
    }
  } catch {
    if (!img.isConnected || signal?.aborted) return
    if (onError) return onError()
    const retry = element('button', '预览失败，重试')
    retry.className = 'retry-preview'
    retry.onclick = () => {
      img.removeAttribute('src')
      retry.replaceWith(img)
      void loadImage(img, ref, signal)
    }
    img.replaceWith(retry)
  }
}
const visible = new IntersectionObserver(
  (entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting || !target.isConnected) continue
      visible.unobserve(target)
      void loadImage(target, target.dataset.ref, gridLoads.signal)
    }
  },
  { root: $('grid'), rootMargin: '160px' },
)
function resetImages() {
  visible.disconnect()
  gridLoads.abort()
  gridLoads = new AbortController()
}
function thumbnail(item) {
  const img = element('img')
  img.decoding = 'async'
  img.alt = item.name
  return img
}
function image(item) {
  const img = thumbnail(item)
  if (item.png) img.src = 'data:image/png;base64,' + item.png
  else void loadImage(img, item.ref)
  return img
}
function gridImage(item) {
  const img = thumbnail(item)
  img.dataset.ref = item.ref
  visible.observe(img)
  return img
}
const selected = new Map()
let generation = 0,
  displayed,
  lastCoverage = ''
const rpc = installSession({
  changed: () => {
    details.reset()
    invalidateLibrary()
  },
  expired: () => {
    invalidateLibrary()
    invalidate()
    selected.clear()
    count()
    syncAttachments()
  },
})
const { registerPreview, renderPins } = installCommands({ element, search })
const {
  update: selectionChanged,
  layout,
  invalidateLibrary,
} = install({
  selected,
  image,
  element,
  removeStale,
  readPreview: (ref) => rpc('preview', ref),
  renderPins,
  registerPreview,
})
function count() {
  selectionChanged()
  $('count').textContent = selected.size ? '已选 ' + selected.size : ''
  show('clear', selected.size)
}
function removeStale(refs) {
  if (!refs.length) return
  for (const ref of refs) selected.delete(ref)
  for (const box of $('grid').querySelectorAll('input')) {
    if (refs.includes(box.value)) {
      box.checked = false
      box.disabled = true
    }
  }
  count()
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
  const title = element('b')
  const file = element('span', item.name)
  file.title = item.name
  const folder = element('span', item.folder)
  folder.className = 'folder'
  const dot = element('i')
  dot.style.backgroundColor = item.color
  dot.title = item.color
  folder.replaceChildren(dot, element('span', item.folder))
  folder.title = item.folder
  title.append(file, element('small', 'v' + item.version))
  const evidence = element('span', item.reason === '全部' ? '' : item.reason)
  evidence.title = item.reason
  const meta = element('div')
  meta.className = 'meta'
  meta.append(folder, evidence)
  caption.append(title, meta)
  if (item.prompt) caption.append(element('p', item.prompt))
  if (item.revision) caption.append(element('p', '修改建议 · ' + item.revision))
  for (const [field, source] of Object.entries(item.origins ?? {})) {
    const info = element('details')
    info.append(
      element('summary', field === 'prompt' ? '提示词来源' : '修改建议来源'),
      element(
        'p',
        source.model +
          ' · 本机 · ' +
          source.inputs.map((i) => i.name + ' v' + i.version).join(' → ') +
          (source.edited ? ' · 内容有修改 · 人工确认' : ' · 人工确认'),
      ),
      element('p', '提问 · ' + source.question),
    )
    info.ontoggle = () => {
      if (info.open) info.scrollIntoView({ block: 'nearest' })
    }
    caption.append(info)
  }
  const img = gridImage(item)
  card.append(img, box, caption)
  details.attach(card, item, img, box)
  return card
}
const held = new Set()
let interaction = 0
function hold(key) {
  held.add(key)
  interaction++
}
const details = installDetails({
  rpc,
  element,
  loadImage,
  search,
  filterColor,
  replace(card, ref, item, action, preservePanel = false) {
    const pendingSearch = $('grid').inert
    if (!pendingSearch) generation++
    removeStale([ref])
    if (!pendingSearch && $('query').value.trim() && (action.add || action.accept || action.remove)) {
      if (!preservePanel) {
        void search({ previousCard: card, updatedRef: item.ref })
        return null
      }
      item = { ...item, reason: '标签已更新，请重新查询' }
      lastCoverage = '结果可能已变化，请重新查询。'
    }
    if (!pendingSearch) $('coverage').textContent = lastCoverage
    const updated = tile(item)
    const restore = card === document.activeElement
    card.replaceWith(updated)
    if (restore) updated.focus({ preventScroll: true })
    layout()
    return updated
  },
})
function invalidate() {
  details.reset()
  generation++
  displayed = null
  lastCoverage = ''
  held.clear()
  resetImages()
  $('pager').hidden = true
  $('grid').replaceChildren()
  layout()
}
let color,
  offset = 0
function criteria() {
  return { query: $('query').value.trim(), folder: $('folder').value, mode: $('mode').value, color }
}
function criteriaKey() {
  return JSON.stringify(criteria())
}
function filterColor(hex) {
  color = hex === color ? undefined : hex
  $('colorFilter').hidden = !color
  $('colorFilter').textContent = color ? color.toUpperCase() + ' ×' : ''
  $('colorFilter').style.borderColor = color || ''
  search()
}
$('colorFilter').onclick = () => filterColor()
async function search({ previousCard, updatedRef, start = 0 } = {}) {
  const input = criteria()
  const key = JSON.stringify(input)
  if (displayed !== key || start !== offset) {
    details.reset()
    suspendGrid(true)
  }
  const token = ++generation
  const before = interaction
  const q = input.query
  $('coverage').textContent = '本机查询中…'
  let page
  try {
    if (q && input.mode !== 'text' && document.documentElement.hasAttribute('data-local')) {
      const warming = await rpc('warming')
      if (token !== generation) return
      if (warming) $('coverage').textContent = '正在加载本机 EmbeddingGemma 2 索引（首次冷启动）…'
    }
    const visibleRefs = Array.from($('grid').querySelectorAll('input'), (box) => box.value)
    const check = new Set([...selected.keys(), ...visibleRefs])
    page = await rpc('search', { ...input, offset: start }, [...check])
  } catch {
    if (token === generation)
      $('coverage').textContent =
        '查询失败，请重新查询。' + (lastCoverage ? '上次结果 · ' + lastCoverage : '')
    return
  }
  if (token !== generation) return
  removeStale(page.stale)
  if ((held.size || before !== interaction) && displayed === key && !$('grid').inert) {
    $('coverage').textContent =
      (page.stale.length ? '已取消换版素材勾选 · ' : '') + '保留当前顺序，请重新查询以更新。'
    return
  }
  suspendGrid(false)
  displayed = key
  offset = start
  $('pager').hidden = !!page.readOnly || (!offset && page.items.length >= page.total)
  $('prevPage').disabled = !offset
  $('nextPage').disabled = offset + page.items.length >= page.total
  $('pager').querySelector('span').textContent = 1 + offset / 100 + ' / ' + Math.ceil(page.total / 100)
  const restore = previousCard && previousCard === document.activeElement
  details.reset()
  resetImages()
  const cards = page.items.map(tile)
  $('grid').replaceChildren(...cards)
  layout()
  $('grid').scrollTop = 0
  if (restore) {
    const next = cards[page.items.findIndex((item) => item.ref === updatedRef)]
    ;(next ?? $('query')).focus()
  }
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
    (page.total ? '' : !page.scope && !$('folder').value ? ' · 资料库为空' : ' · 无匹配')
}
$('grid').onpointerdown = (e) => hold(e.pointerId)
$('grid').onkeydown = (e) => {
  if (['Enter', ' '].includes(e.key)) hold(e.key)
}
window.addEventListener('keyup', (e) => held.delete(e.key))
window.addEventListener('blur', () => held.clear())
for (const event of ['pointerup', 'pointercancel'])
  window.addEventListener(event, (e) => held.delete(e.pointerId))
$('prevPage').onclick = () => search({ start: Math.max(0, offset - 100) })
$('nextPage').onclick = () => search({ start: offset + 100 })
$('folder').onchange = $('mode').onchange = $('refresh').onclick = search
function submitQuery() {
  if (criteriaKey() !== displayed || $('grid').inert) search()
}
$('search').onclick = submitQuery
$('query').onkeydown = (e) => {
  if (e.key === 'Enter' && !e.isComposing && !e.repeat && e.keyCode !== 229) submitQuery()
}
function suspendGrid(stale) {
  $('pager').inert = stale
  $('grid').inert = stale
  $('grid').setAttribute('aria-hidden', String(stale))
}
function editQuery(e) {
  if (criteriaKey() === displayed && !$('grid').inert) return
  if (!e.isComposing && !$('query').value.trim() && criteriaKey() !== displayed) return search()
  generation++
  details.reset()
  suspendGrid(criteriaKey() !== displayed)
  $('coverage').textContent = $('grid').inert ? '回车搜索' : lastCoverage
}
$('query').oninput = editQuery
$('query').oncompositionend = editQuery
$('clear').onclick = () => {
  selected.clear()
  for (const box of $('grid').querySelectorAll('input')) box.checked = false
  count()
}
$('reset').onclick = () => {
  $('folder').value = $('query').value = ''
  filterColor()
}
function drawer(open) {
  show('folders', open)
  $('toggle').setAttribute('aria-expanded', String(open))
}
$('toggle').onclick = () => drawer($('folders').hidden)
document.addEventListener('click', (event) => {
  if (!event.target.closest('#toggle') && !$('folders').hidden) drawer(false)
})
window.addEventListener(
  'keydown',
  (event) => {
    if (
      event.key === 'Escape' &&
      !event.isComposing &&
      !$('folders').hidden &&
      !document.querySelector('dialog[open]')
    ) {
      event.stopImmediatePropagation()
      drawer(false)
      $('toggle').focus()
    }
  },
  true,
)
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
new ResizeObserver(([entry]) => {
  if (entry.contentRect.height)
    $('workspace').style.setProperty('--dock-height', $('dock').offsetHeight + 'px')
}).observe($('dock'))
const syncAttachments = installAssistant({
  selected,
  rpc,
  element,
  image,
  show,
})
void search()
installInbox({ rpc, image, element })
