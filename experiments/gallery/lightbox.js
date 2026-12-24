export function installLightbox(rpc) {
  const $ = (id) => document.getElementById(id)
  const modal = $('lightbox'),
    canvas = $('zoomCanvas'),
    img = $('lightboxImage')
  let zoom = 100,
    fit = true,
    controller,
    trigger
  function scale(value) {
    if (!modal.open || !img.naturalWidth) return
    fit = value === undefined
    const percent =
      value ??
      Math.floor(
        100 *
          Math.min(
            (canvas.clientWidth - 16) / img.naturalWidth,
            (canvas.clientHeight - 16) / img.naturalHeight,
          ),
      )
    zoom = Math.min(500, Math.max(10, percent))
    img.style.width = (img.naturalWidth * zoom) / 100 + 'px'
    $('zoomLevel').textContent = zoom + '%'
    $('zoomOut').disabled = zoom <= 10
    $('zoomIn').disabled = zoom >= 500
    canvas.scrollLeft = (canvas.scrollWidth - canvas.clientWidth) / 2
    canvas.scrollTop = (canvas.scrollHeight - canvas.clientHeight) / 2
  }
  new ResizeObserver(() => {
    if (fit) scale()
  }).observe(canvas)
  const actions = {
    zoomOut: () => scale(zoom - 10),
    zoomIn: () => scale(zoom + 10),
    zoomFit: () => scale(),
    zoomReset: () => scale(100),
    lightboxClose: () => modal.close(),
  }
  for (const [id, action] of Object.entries(actions)) $(id).onclick = action
  modal.onkeydown = (e) => {
    const action = {
      '+': actions.zoomIn,
      '=': actions.zoomIn,
      '-': actions.zoomOut,
      0: actions.zoomReset,
      f: actions.zoomFit,
    }[e.key]
    if (action && !e.metaKey && !e.ctrlKey) {
      e.preventDefault()
      action()
    }
  }
  canvas.onwheel = (e) => {
    if (
      e.ctrlKey ||
      e.metaKey ||
      (canvas.scrollHeight <= canvas.clientHeight && canvas.scrollWidth <= canvas.clientWidth)
    ) {
      e.preventDefault()
      scale(zoom - Math.sign(e.deltaY) * 10)
    }
  }
  modal.onclose = () => {
    if (modal.open) return
    controller?.abort()
    img.removeAttribute('src')
    trigger?.focus({ preventScroll: true })
  }
  return async (item, from) => {
    if (document.querySelector('dialog[open]')) return
    trigger = from
    controller?.abort()
    controller = new AbortController()
    const { signal } = controller
    img.removeAttribute('src')
    img.style.width = ''
    $('zoomError').textContent = '读取原图…'
    $('lightboxTitle').textContent = item.name
    $('zoomLevel').textContent = ''
    modal.showModal()
    try {
      const blob = await rpc.fullImage(item.ref, signal)
      if (signal.aborted || !modal.open) return
      const url = URL.createObjectURL(blob)
      try {
        img.src = url
        await img.decode()
      } finally {
        URL.revokeObjectURL(url)
      }
      if (signal.aborted || !modal.open) return
      $('lightboxTitle').textContent = item.name + '  ·  ' + img.naturalWidth + ' × ' + img.naturalHeight
      $('zoomError').textContent = ''
      scale()
    } catch {
      if (!signal.aborted) $('zoomError').textContent = '无法读取原图，请关闭后重新查询。'
    }
  }
}
