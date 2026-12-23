import { installLightbox } from './lightbox.js'
export function installDetails({ rpc, element, loadImage, search, filterColor, replace }) {
  const $ = (id) => document.getElementById(id)
  const panel = $('assetDetails'),
    status = $('detailStatus'),
    open = installLightbox(rpc)
  let current, pendingClick
  function button(label, fn) {
    const b = element('button', label)
    b.onclick = fn
    return b
  }
  function close(restore = true) {
    clearTimeout(pendingClick)
    const old = current
    current = undefined
    if (old?.request) void rpc('cancelTags', old.request).catch(() => {})
    old?.preview?.abort()
    clearInterval(old?.timer)
    old?.card.classList.remove('viewing')
    panel.hidden = true
    if (restore && old) (old.card.isConnected ? old.card : $('refresh')).focus({ preventScroll: true })
  }
  $('assetDetailsClose').onclick = () => close()
  window.addEventListener(
    'keydown',
    (e) => {
      if (
        e.key === 'Escape' &&
        !e.isComposing &&
        !panel.hidden &&
        !$('workspace').hidden &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault()
        e.stopImmediatePropagation()
        close()
      }
    },
    true,
  )
  function fail(ctx, e) {
    if (current !== ctx) return
    status.textContent =
      {
        CONFLICT: '另一端已换版，请重新查询并核对后再编辑。',
        STALE: '素材已换版，请重新查询。',
        TRUNCATED: '输出已截断，没有添加建议。',
        FORMAT: '标签格式异常，没有添加建议。',
        INVALID: '请核对标签，避免重复或留空。',
        PARTIAL: '只保存了一部分，请重新查询后核对。',
      }[e.code] ??
      (ctx.request
        ? '本机标签模型不可用，请核对权重、引擎与设备资源后重试。'
        : '无法确认结果，请重新查询后核对。')
  }
  function renderPalette(ctx, colors) {
    const palette = $('assetPalette')
    const strip = element('div')
    const values = element('div')
    palette.replaceChildren(element('h3', '配色与占比 · 像素采样'), strip, values)
    if (!colors.length) {
      palette.append(element('small', '没有可测量的颜色'))
      return
    }
    for (const { hex, ratio } of colors) {
      const code = hex.toUpperCase()
      const percent = ratio < 0.005 ? '<1%' : Math.round(ratio * 100) + '%'
      const copy = button('', async () => {
        try {
          await navigator.clipboard.writeText(code)
          if (ctx === current) status.textContent = '已复制 ' + code
        } catch {
          if (ctx === current) status.textContent = '请手动复制 ' + code
        }
      })
      copy.title = '复制颜色 ' + code + ' · ' + percent
      copy.setAttribute('aria-label', copy.title)
      copy.style.backgroundColor = hex
      copy.style.flex = String(ratio)
      strip.append(copy)
      const chip = button('', () => filterColor(hex))
      const dot = element('i')
      dot.style.backgroundColor = hex
      chip.title = '按颜色筛选 ' + code
      chip.append(dot, element('span', code), element('small', percent))
      values.append(chip)
    }
    palette.append(element('small', '点击色带复制色值 · 点击色值筛选'))
  }
  function busy(on) {
    for (const b of panel.querySelectorAll('section button,section input'))
      b.disabled = on || (b.id === 'runTags' && !current?.enabled)
  }
  async function perform(ctx, operation) {
    if (ctx !== current || ctx.busy) return
    ctx.busy = true
    busy(true)
    try {
      await operation()
    } catch (error) {
      fail(ctx, error)
    } finally {
      clearInterval(ctx.timer)
      ctx.request = null
      ctx.busy = false
      if (current === ctx) busy(false)
    }
  }
  function apply(ctx, action) {
    return perform(ctx, async () => {
      const id = crypto.randomUUID()
      let partial = false
      const result = await rpc('applyTags', ctx.item.ref, {
        ...action,
        expectedVersion: ctx.item.version,
        requestId: id,
      }).catch(async (error) => {
        if (error.code !== 'PARTIAL') throw error
        partial = true
        const { ref, version } = await rpc('latest', ctx.item.ref)
        return { ref, version }
      })
      if (current !== ctx) {
        if (ctx.card.isConnected) {
          const card = replace(ctx.card, ctx.item.ref, { ...ctx.item, ...result }, action, !!current)
          if (card && current?.card === ctx.card) await show({ ...ctx.item, ...result }, card, true)
        }
        return
      }
      if (action.add && !partial) $('addTag').reset()
      const item = { ...ctx.item, ...result }
      const card = replace(ctx.card, ctx.item.ref, item, action)
      if (card) await show(item, card, true)
      else close(false)
      if (partial && current?.item === item && !$('detailBody').hidden)
        status.textContent = '只保存了一部分，下面是素材库里的现状。请核对后继续。'
    })
  }
  function infer(ctx) {
    return perform(ctx, async () => {
      const t = performance.now()
      ctx.request = crypto.randomUUID()
      const tick = () => {
        status.textContent = '本机加载 / 推理中 · ' + ((performance.now() - t) / 1000).toFixed(1) + ' s'
      }
      tick()
      ctx.timer = setInterval(tick, 150)
      const result = await rpc('inferTags', ctx.item.ref, true, ctx.request)
      if (ctx !== current) return
      ctx.request = null
      const data = await rpc('detail', ctx.item.ref)
      if (ctx !== current) return
      renderPending(ctx, data.pendingTags)
      status.textContent =
        '本机完成 · ' +
        result.elapsedMs +
        ' ms' +
        (!result.tags.length
          ? ' · 无可识别标签'
          : !data.pendingTags.length
            ? ' · 没有新建议，识别到的标签都已确认或忽略'
            : '')
    })
  }
  function renderPending(ctx, rows) {
    const list = $('tagSuggestions')
    list.replaceChildren()
    for (const row of rows) {
      const line = element('div')
      const tag = element('span', row.tag)
      tag.title = [
        row.model,
        row.elapsedMs !== undefined && row.elapsedMs + ' ms',
        row.inputVersion !== undefined && 'v' + row.inputVersion,
        new Date(row.at).toLocaleString(),
      ]
        .filter(Boolean)
        .join(' · ')
      if (!list.lastElementChild || list.lastElementChild.dataset.group !== tag.title)
        list.append(element('small', tag.title))
      line.dataset.group = tag.title
      line.append(
        tag,
        button('采纳', () => apply(ctx, { accept: [row.tag] })),
        button('忽略', () => apply(ctx, { reject: [row.tag] })),
      )
      list.append(line)
    }
    if (rows.length) list.append(button('全部采纳', () => apply(ctx, { accept: rows.map((r) => r.tag) })))
  }
  async function show(item, card, keep = false) {
    const top = keep ? $('detailBody').scrollTop : 0
    close(false)
    const ctx = (current = { item, card })
    const grid = $('grid'),
      scroll = grid.scrollTop
    panel.hidden = false
    grid.scrollTop = scroll
    card.classList.add('viewing')
    $('assetTitle').textContent = item.name
    $('assetVersion').textContent = 'v' + item.version
    $('detailBody').hidden = true
    status.textContent = '读取中…'
    try {
      const d = await rpc('detail', item.ref)
      if (current !== ctx) return
      $('detailBody').hidden = false
      $('tagInference').querySelector('small').textContent = d.tagModel
        ? d.tagModel + ' · 固定 JSON 格式 · 仅本机'
        : '未启用本机标签模型，请以 --local 启动。'
      ctx.enabled = !!d.tagModel
      busy(false)
      status.textContent = ''
      const preview = $('assetDetailsPreview')
      const retry = $('previewRetry')
      retry.onclick = () => {
        retry.hidden = true
        const thumb = element('img')
        thumb.alt = ''
        preview.replaceChildren(thumb, element('span', '查看大图'))
        ctx.preview = new AbortController()
        void loadImage(thumb, item.ref, ctx.preview.signal, () => {
          if (current === ctx) retry.hidden = false
        })
      }
      retry.onclick()
      preview.onclick = () => open(item, preview)
      renderPalette(ctx, d.palette)
      $('assetMetadata').replaceChildren(
        ...[
          d.folder,
          d.width + ' × ' + d.height,
          (d.bytes / 1024).toFixed(1) + ' KB',
          'SHA ' + d.sha.slice(0, 8),
        ].map((t) => element('span', t)),
      )
      $('assetTags').replaceChildren(
        ...d.tags.map((tag) => {
          const chip = element('span')
          const remove = button('×', () => apply(ctx, { remove: [tag] }))
          remove.setAttribute('aria-label', '删除标签 ' + tag)
          chip.append(
            button(tag, () => {
              close(false)
              $('query').value = tag
              $('folder').value = ''
              $('mode').value = 'text'
              search()
            }),
            remove,
          )
          return chip
        }),
      )
      const form = $('addTag')
      if (!keep) form.reset()
      form.onsubmit = (e) => {
        e.preventDefault()
        const input = form.querySelector('input')
        if (input.value.trim()) void apply(ctx, { add: [input.value.trim()] })
      }

      $('runTags').onclick = () => infer(ctx)
      renderPending(ctx, d.pendingTags)
      $('assetDescription').textContent = d.description || '暂无描述'
      $('assetOcr').textContent = d.ocr || '暂无文字'
      const creative = $('assetCreative')
      creative.replaceChildren()
      for (const [title, text, source] of [
        ['推演提示词', d.prompt, d.promptSource],
        ['修改建议', d.revision, d.revisionSource],
      ]) {
        creative.append(element('h3', title), element('p', text || '尚未保存'))
        if (source)
          creative.append(
            element(
              'small',
              source.model +
                ' · ' +
                source.inputs.map((i) => i.name + ' v' + i.version).join(' → ') +
                (source.edited ? ' · 已编辑' : ''),
            ),
          )
      }
      $('detailBody').scrollTop = top
    } catch (e) {
      fail(ctx, e)
    }
  }
  function attach(card, item, img, box) {
    card.tabIndex = 0
    box.onclick = (e) => e.stopPropagation()
    const enlarge = button('⤢', () => open(item, enlarge))
    enlarge.className = 'enlarge'
    enlarge.setAttribute('aria-label', '放大预览 ' + item.name)
    enlarge.title = '放大预览'
    card.append(enlarge)
    card.onclick = (e) => {
      if (e.target.closest('button,input,details') || e.detail > 1) return
      clearTimeout(pendingClick)
      if (current?.item.ref === item.ref) return
      if (e.target === img && !current)
        pendingClick = setTimeout(() => {
          if (card.isConnected && !document.querySelector('dialog[open]')) void show(item, card)
        }, 520)
      else void show(item, card)
    }
    card.onkeydown = (e) => {
      if (e.target === card && e.key === 'Enter') {
        e.preventDefault()
        void show(item, card)
        $('assetDetailsClose').focus({ preventScroll: true })
      }
    }
    img.ondblclick = () => {
      clearTimeout(pendingClick)
      if (current?.item.ref !== item.ref) void show(item, card)
      void open(item, card)
    }
  }
  return {
    attach,
    reset() {
      close(false)
      $('lightbox').close()
    },
  }
}
