export function install({ selected, image, element, readPreview, registerPreview, renderPins }) {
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
    registered = refreshing = false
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
  $('preview').onclose = () => {
    refreshing = false
  }
  async function verified(item) {
    try {
      return { ...item, ...(await readPreview(item.ref)) }
    } catch {
      if (selected.get(item.ref) === item) {
        selected.delete(item.ref)
        $('preview').close()
        grid.querySelectorAll('input').forEach((box) => {
          if (box.value === item.ref) {
            box.checked = false
            box.disabled = true
          }
        })
        $('count').textContent = selected.size ? '已选 ' + selected.size : ''
        $('clear').hidden = !selected.size
        update()
      }
      return null
    }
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
          if (!$('contribution').hidden) candidate.postMessage({ type: 'invoke' })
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
        if (refreshing) {
          refreshing = false
          if (refs.size) worker.postMessage({ type: 'invoke' })
          else $('preview').close()
        }
      }
      if (data.type === 'preview' && refs.has(data.ref)) {
        const item = await verified(refs.get(data.ref))
        if (!item || candidate !== worker || data.sequence !== sequence) return
        const close = element('button', '关闭预览')
        close.onclick = () => $('preview').close()
        const reload = element('button', '重新读取选区')
        reload.onclick = () => {
          reload.disabled = true
          $('preview').replaceChildren(element('p', '正在重新读取选区…'), close)
          refreshing = true
          worker.postMessage({ type: 'reread' })
        }
        $('preview').replaceChildren(image(item), reload, close)
        if (!$('preview').open) $('preview').showModal()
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
    const target = popup
    const items = await Promise.all([...refs.values()].map(verified))
    if (target === popup && !target.closed && items.every(Boolean))
      target.document.body.replaceChildren(...items.map(image))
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
