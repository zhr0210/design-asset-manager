export function install({ selected, image, element, readPreview, registerPreview, renderPins, removeStale }) {
  const $ = (id) => document.getElementById(id)
  const grid = $('grid')
  let popup,
    worker,
    epoch = 0,
    sequence = 0,
    refs = new Map(),
    timeout
  function layout() {
    if (worker && grid.classList.contains('list')) {
      clearTimeout(timeout)
      timeout = setTimeout(clear, 1500)
      worker.postMessage({ type: 'layout', epoch: ++epoch, count: grid.children.length })
    }
  }
  function list(active) {
    if (!active) {
      ++epoch
      clearTimeout(timeout)
      grid.querySelectorAll('.row-label').forEach((el) => el.remove())
    }
    grid.classList.toggle('list', active)
    grid.setAttribute('role', active ? 'list' : 'region')
    grid.setAttribute('aria-label', active ? '清单视图' : '素材')
    layout()
  }
  function clear() {
    clearTimeout(timeout)
    worker?.terminate()
    worker = null
    registered = refreshing = wantsPreview = false
    popup?.close()
    popup = null
    registerPreview(null)
    refs.clear()
    $('preview').close()
    $('preview').replaceChildren()
    list(false)
    $('separate').hidden = $('contribution').hidden = $('controls').hidden = true
    $('enable').disabled = false
    $('pluginStatus').textContent = '已恢复内置画廊'
  }
  let registered = false,
    refreshing = false
  function update() {
    if (!worker || !registered) return
    popup?.close()
    popup = null
    refs = new Map([...selected.values()].map((item) => [crypto.randomUUID(), item]))
    $('separate').hidden = $('contribution').hidden = true
    worker.postMessage({ type: 'selection', sequence: ++sequence, refs: [...refs.keys()] })
  }
  let wantsPreview = false,
    previewGeneration = 0
  function dismiss() {
    ++previewGeneration
    wantsPreview = refreshing = false
    $('preview').close()
  }
  $('preview').oncancel = dismiss
  async function verified(stillOpen) {
    const current = sequence
    const instance = worker
    const items = [...refs.values()]
    const results = await Promise.allSettled(items.map((item) => readPreview(item.ref)))
    if (worker !== instance || current !== sequence || !stillOpen()) return
    const stale = []
    const valid = new Map()
    let offline = false
    results.forEach((result, i) => {
      const item = items[i]
      if (result.status === 'fulfilled') valid.set(item.ref, { ...item, ...result.value })
      else if (result.reason.code === 'STALE') stale.push(item.ref)
      else offline = true
    })
    if (stale.length) {
      removeStale(stale)
      $('error').textContent = '素材已换版，已取消旧版勾选。'
    }
    if (offline) $('error').textContent = '连接或任务不可用，请核对状态后重试。'
    if (offline || !valid.size) {
      dismiss()
      popup?.close()
      return
    }
    return valid
  }
  $('enable').onclick = () => {
    $('enable').disabled = true
    $('pluginStatus').textContent = '正在启用…'
    const candidate = new Worker('plugin.js')
    worker = candidate
    timeout = setTimeout(clear, 1500)
    candidate.onerror = (e) => {
      e.preventDefault()
      if (candidate === worker) clear()
    }
    candidate.onmessage = async ({ data }) => {
      if (worker !== candidate) return
      if (!data || typeof data !== 'object') return clear()
      if (data.type === 'register') {
        if (
          registered ||
          data.panel !== 'selection-preview' ||
          data.api !== document.documentElement.dataset.api ||
          data.view !== 'list' ||
          data.command !== 'preview' ||
          data.when !== 'selected' ||
          JSON.stringify(data.permissions) !== '["selection","preview"]'
        )
          return clear()
        clearTimeout(timeout)
        $('pluginStatus').textContent = '已启用 · 只读选区与预览'
        registered = true
        registerPreview(() => {
          if (!$('contribution').hidden) {
            wantsPreview = true
            candidate.postMessage({ type: 'invoke' })
          }
        })
        $('controls').hidden = false
        update()
        return
      }
      if (!registered) return clear()
      if (data.type === 'snapshot' && refreshing) {
        update()
        return
      }
      if (data.type === 'rows') {
        if (data.epoch !== epoch || !grid.classList.contains('list')) return
        if (
          !Array.isArray(data.labels) ||
          data.labels.length !== grid.children.length ||
          data.labels.some((s) => typeof s !== 'string' || s.length > 20) ||
          !Number.isInteger(data.thumbnail) ||
          data.thumbnail < 60 ||
          data.thumbnail > 140
        )
          return clear()
        clearTimeout(timeout)
        grid.style.setProperty('--thumbnail', data.thumbnail + 'px')
        Array.from(grid.children).forEach((row, i) => {
          row.querySelector('.row-label')?.remove()
          const label = element('small', data.labels[i])
          label.className = 'row-label'
          row.querySelector('figcaption').prepend(label)
        })
        return
      }
      if (data.sequence !== sequence) return
      if (data.type === 'available') {
        $('separate').hidden = $('contribution').hidden = !(data.enabled && refs.size)
        renderPins()
        if (wantsPreview) {
          refreshing = false
          if (refs.size) worker.postMessage({ type: 'invoke' })
          else dismiss()
        }
      }
      if (data.type === 'preview' && refs.has(data.ref)) {
        if (!wantsPreview) return
        const requested = refs.get(data.ref)
        const generation = ++previewGeneration
        const valid = await verified(() => generation === previewGeneration && wantsPreview)
        if (!valid || candidate !== worker || !wantsPreview) return
        const item = valid.get(requested.ref)
        if (!item) {
          if (!selected.size) dismiss()
          return
        }
        const close = element('button', '关闭预览')
        close.onclick = dismiss
        const reload = element('button', '重新读取选区')
        reload.onclick = () => {
          reload.disabled = true
          $('preview').replaceChildren(element('p', '正在重新读取选区…'), close)
          refreshing = true
          worker.postMessage({ type: 'reread' })
        }
        $('preview').replaceChildren(image(item), reload, close)
        if (!document.querySelector('dialog[open]')) $('preview').showModal()
      }
    }
  }
  $('separate').onclick = async () => {
    if (!worker || !refs.size) return
    popup?.close()
    popup = window.open('about:blank', '_blank', 'popup,width=380,height=650')
    if (!popup) {
      $('error').textContent = '请允许本机预览窗口'
      return
    }
    popup.document.title = '有序预览'
    const sheet = popup.document.createElement('link')
    sheet.rel = 'stylesheet'
    sheet.href = new URL('/style.css', location.href).href
    popup.document.head.append(sheet)
    popup.document.body.className = 'preview-window'
    popup.document.body.textContent = '正在核对选区…'
    const target = popup
    const items = await verified(() => target === popup && !target.closed)
    if (target === popup && !target.closed && items)
      target.document.body.replaceChildren(
        ...[...items.values()].map((item, i) => {
          const card = element('figure')
          card.append(
            image(item),
            element('figcaption', '#' + (i + 1) + ' · ' + item.name + ' · v' + item.version),
          )
          return card
        }),
      )
  }
  $('choose').onclick = () => list(true)
  $('builtin').onclick = () => list(false)
  $('disable').onclick = clear
  $('uninstall').onclick = () => {
    clear()
    $('enable').hidden = true
    $('pluginStatus').textContent = '已卸载参考插件'
  }
  $('crash').onclick = () => worker?.postMessage({ type: 'crash' })
  window.addEventListener('pagehide', clear)
  function invalidateLibrary() {
    worker?.postMessage({ type: 'library', sequence: ++sequence })
    clear()
  }
  return { update, layout, invalidateLibrary }
}
