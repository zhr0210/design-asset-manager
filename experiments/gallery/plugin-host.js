export function install({ selected, image, element }) {
  const $ = (id) => document.getElementById(id)
  const grid = $('grid')
  let popup,
    worker,
    sequence = 0,
    refs = new Map(),
    timeout
  function list(active) {
    grid.classList.toggle('list', active)
    grid.setAttribute('role', active ? 'list' : 'region')
    grid.setAttribute('aria-label', active ? '清单视图' : '素材')
  }
  function clear() {
    clearTimeout(timeout)
    worker?.terminate()
    worker = null
    popup?.close()
    popup = null
    refs.clear()
    $('preview').close()
    $('preview').replaceChildren()
    list(false)
    $('separate').hidden = $('contribution').hidden = $('controls').hidden = true
    $('enable').disabled = false
    $('pluginStatus').textContent = '已恢复内置画廊'
  }
  function update() {
    if (!worker) return
    refs = new Map([...selected.values()].map((item) => [crypto.randomUUID(), item]))
    $('separate').hidden = $('contribution').hidden = true
    worker.postMessage({ type: 'selection', sequence: ++sequence, refs: [...refs.keys()] })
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
    candidate.onmessage = ({ data }) => {
      if (worker !== candidate) return
      if (data.type === 'register') {
        if (
          data.api !== '0.1-experimental' ||
          data.view !== 'list' ||
          data.command !== 'preview' ||
          data.when !== 'selected' ||
          JSON.stringify(data.permissions) !== '["selection","preview"]'
        )
          return clear()
        clearTimeout(timeout)
        $('pluginStatus').textContent = '已启用 · 只读选区与预览'
        $('controls').hidden = false
        update()
        return
      }
      if (data.sequence !== sequence) return
      if (data.type === 'available')
        $('separate').hidden = $('contribution').hidden = !(data.enabled && refs.size)
      if (data.type === 'preview' && refs.has(data.ref)) {
        const item = refs.get(data.ref)
        const close = element('button', '关闭预览')
        close.onclick = () => $('preview').close()
        $('preview').replaceChildren(image(item), close)
        $('preview').showModal()
      }
    }
  }
  $('separate').onclick = () => {
    if (!worker || !refs.size) return
    popup?.close()
    popup = window.open('about:blank', '_blank', 'popup,width=380,height=650')
    if (!popup) {
      $('error').textContent = '请允许本机预览窗口'
      return
    }
    popup.document.title = '有序预览'
    popup.document.body.replaceChildren(...[...refs.values()].map(image))
  }
  $('contribution').onclick = () => worker?.postMessage({ type: 'invoke' })
  $('choose').onclick = () => list(true)
  $('builtin').onclick = () => list(false)
  $('disable').onclick = $('uninstall').onclick = clear
  $('crash').onclick = () => worker?.postMessage({ type: 'crash' })
  window.addEventListener('pagehide', clear)
  return update
}
