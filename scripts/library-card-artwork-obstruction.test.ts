// Real Library route geometry, pixel-obstruction, accessibility, and selection-interaction
// regression for issue #56 (card corner badges/actions must not persistently cover artwork
// such as bottom-right "PIER 09" in 09-desktop-july.png).
import assert from 'node:assert/strict'
import sharp from 'sharp'
import type { Page } from 'playwright'
import { withLibraryRoute } from './test-support/library-route'
import { renderedArtwork } from './test-support/rendered-artwork'

async function makeTidalPosterPng(month: string): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="768" height="1080">
    <rect width="768" height="1080" fill="#f7f1df"/>
    <circle cx="484" cy="435" r="150" fill="#ff654e"/>
    <path fill="#348c99" d="M0 552 Q240 356 460 565 T800 520V938H0Z"/>
    <path fill="#143043" d="M0 680 Q240 846 480 667 T800 654V938H0Z"/>
    <g font-family="Helvetica, sans-serif" fill="#143043">
      <text x="54" y="160" font-size="124" font-weight="bold" letter-spacing="-5">TIDAL</text>
      <text x="57" y="217" font-size="22" letter-spacing="7">OPEN AIR • SERIES 01</text>
      <text x="57" y="1022" font-size="25" letter-spacing="2">${month} 2026</text>
      <text x="713" y="1022" text-anchor="end" font-size="25">PIER 09</text>
    </g>
  </svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}

async function makeCornerGridPng(width: number, height: number, fill: string): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="${width}" height="${height}" fill="${fill}"/>
    <rect x="14" y="14" width="60" height="60" fill="#143043"/>
    <rect x="${width - 74}" y="${height - 74}" width="60" height="60" fill="#143043"/>
    <rect x="14" y="${height - 74}" width="60" height="60" fill="#143043"/>
  </svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}

const mediaBuffers = new Map<string, Buffer>([
  ['tidal-july.png', await makeTidalPosterPng('JULY')],
  ['tidal-june.png', await makeTidalPosterPng('JUNE')],
  ['full-bleed.png', await makeCornerGridPng(480, 560, '#f0d8a8')],
  ['landscape.png', await makeCornerGridPng(640, 400, '#c8e0d8')]
])

const assets = [
  {
    id: 'tidal-july',
    title: 'Tidal',
    file_name: 'Tidal.png',
    thumbnail_path: '/media/active/tidal-july.png',
    width: 768,
    height: 1080,
    ai_caption: '潮汐 七月版',
    ai_caption_is_user_edited: 1,
    file_type: 'png',
    tags: []
  },
  {
    id: 'tidal-june',
    title: 'Tidal',
    file_name: 'Tidal.png',
    thumbnail_path: '/media/active/tidal-june.png',
    width: 768,
    height: 1080,
    ai_caption: '潮汐 六月版',
    ai_caption_is_user_edited: 1,
    file_type: 'png',
    tags: ['潮汐入选']
  },
  {
    id: 'full-bleed',
    title: 'Corner Study',
    file_name: 'Corner-Study.png',
    thumbnail_path: '/media/active/full-bleed.png',
    width: 480,
    height: 560,
    ai_caption: '满幅角标校样',
    ai_caption_is_user_edited: 1,
    file_type: 'png',
    tags: []
  },
  {
    id: 'landscape',
    title: 'Wide Study',
    file_name: 'Wide-Study.png',
    thumbnail_path: '/media/active/landscape.png',
    width: 640,
    height: 400,
    ai_caption: '横幅海报',
    ai_caption_is_user_edited: 1,
    file_type: 'png',
    tags: []
  }
] as any

interface Obstruction {
  tag: string
  className: string
  text: string
  opacity: number
  overlapArea: number
  overlapsPier09: boolean
  rect: { left: number; top: number; right: number; bottom: number }
}

async function settle(page: Page) {
  await page.evaluate(async () => {
    await Promise.allSettled(document.getAnimations().map(a => a.finished))
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
  })
}

async function parkAtRest(page: Page) {
  await page.mouse.move(1, 1)
  await page.getByRole('textbox', { name: '搜索素材' }).focus()
  await settle(page)
}

async function inspectCardObstructions(page: Page, assetId: string, options: { excludeSelectionControl?: boolean } = {}) {
  return page.evaluate(({ id, excludeSelection }) => {
    const article = document.querySelector<HTMLElement>(`article[data-asset-id="${id}"]`)
    if (!article) throw Error(`Missing card article for ${id}`)
    const img = article.querySelector<HTMLImageElement>('img')
    if (!img) throw Error(`Missing artwork img for ${id}`)
    const imgStyle = getComputedStyle(img)
    if (imgStyle.objectFit !== 'contain') throw Error(`Expected object-fit: contain, got ${imgStyle.objectFit}`)
    if (!img.naturalWidth || !img.naturalHeight) throw Error(`Image not decoded for ${id}`)

    const box = img.getBoundingClientRect()
    const scale = Math.min(box.width / img.naturalWidth, box.height / img.naturalHeight)
    const artW = img.naturalWidth * scale
    const artH = img.naturalHeight * scale
    const artRect = {
      left: box.left + (box.width - artW) / 2,
      top: box.top + (box.height - artH) / 2,
      right: box.left + (box.width + artW) / 2,
      bottom: box.top + (box.height + artH) / 2,
      width: artW,
      height: artH
    }

    // "PIER 09" in the 768x1080 Tidal poster sits at SVG x=[560..720], y=[990..1035].
    const pier09Rect = {
      left: artRect.left + artRect.width * (560 / 768),
      top: artRect.top + artRect.height * (990 / 1080),
      right: artRect.left + artRect.width * (720 / 768),
      bottom: artRect.top + artRect.height * (1035 / 1080)
    }

    const intersect = (a: { left: number; top: number; right: number; bottom: number }, b: { left: number; top: number; right: number; bottom: number }) => {
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left)
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      return w > 0.5 && h > 0.5 ? Math.round(w * h) : 0
    }

    const effectiveOpacity = (el: Element): { visible: boolean; opacity: number } => {
      let opacity = 1
      let node: Element | null = el
      while (node && node !== article.parentElement) {
        const s = getComputedStyle(node)
        if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse') {
          return { visible: false, opacity: 0 }
        }
        opacity *= Number.parseFloat(s.opacity || '1')
        if (opacity <= 0.01) return { visible: false, opacity: 0 }
        node = node.parentElement
      }
      return { visible: true, opacity }
    }

    const hasPaint = (el: Element): boolean => {
      if (el.tagName.toLowerCase() === 'svg') return true
      const hasDirectText = Array.from(el.childNodes).some(n => n.nodeType === Node.TEXT_NODE && Boolean(n.textContent?.trim()))
      if (hasDirectText) return true
      const s = getComputedStyle(el)
      const bg = s.backgroundColor
      const hasBg = Boolean(bg && bg !== 'transparent' && !/^rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0(?:\.0+)?\s*\)$/.test(bg))
      const hasBorder = Number.parseFloat(s.borderTopWidth) > 0 || Number.parseFloat(s.borderRightWidth) > 0 ||
        Number.parseFloat(s.borderBottomWidth) > 0 || Number.parseFloat(s.borderLeftWidth) > 0
      const hasShadow = s.boxShadow !== 'none'
      return hasBg || hasBorder || hasShadow
    }

    const selectInput = article.querySelector<HTMLInputElement>(`#asset-card-select-${id}`)
    const selectContainer = selectInput?.closest('label') ?? selectInput

    const obstructions: Obstruction[] = []
    for (const el of article.querySelectorAll('*')) {
      if (el === img || el.contains(img) || el.closest('.asset-open')) continue
      if (excludeSelection && selectContainer && (el === selectContainer || selectContainer.contains(el))) continue
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0.5 || rect.height <= 0.5) continue
      const vis = effectiveOpacity(el)
      if (!vis.visible || !hasPaint(el)) continue
      const overlapArea = intersect(rect, artRect)
      if (overlapArea > 0) {
        obstructions.push({
          tag: el.tagName.toLowerCase(),
          className: typeof el.className === 'string' ? el.className : '',
          text: (el.textContent || '').trim().slice(0, 40),
          opacity: Math.round(vis.opacity * 100) / 100,
          overlapArea,
          overlapsPier09: intersect(rect, pier09Rect) > 0,
          rect: { left: Math.round(rect.left), top: Math.round(rect.top), right: Math.round(rect.right), bottom: Math.round(rect.bottom) }
        })
      }
    }

    return {
      artRect: { width: Math.round(artRect.width), height: Math.round(artRect.height) },
      ratioDelta: Math.abs(artRect.width / artRect.height - img.naturalWidth / img.naturalHeight),
      obstructions
    }
  }, { id: assetId, excludeSelection: Boolean(options.excludeSelectionControl) })
}

async function inspectSelectionControl(page: Page, assetId: string) {
  return page.evaluate((id) => {
    const input = document.querySelector<HTMLInputElement>(`#asset-card-select-${id}`)
    if (!input) throw Error(`Missing selection checkbox #asset-card-select-${id}`)
    const wrapper = (input.closest('label') ?? input) as HTMLElement
    const rect = wrapper.getBoundingClientRect()
    const cx = rect.left + rect.width / 2
    const cy = rect.top + rect.height / 2
    const hitEl = document.elementFromPoint(cx, cy)
    const hit = Boolean(hitEl && (wrapper.contains(hitEl) || hitEl === input))

    // Visual indicator may be the wrapper itself, the input, or a styled sibling span inside the label.
    const candidates = [wrapper, input, ...Array.from(wrapper.querySelectorAll('*'))]
    let maxVisibleOpacity = 0
    for (const el of candidates) {
      let op = 1
      let hidden = false
      let node: Element | null = el
      while (node) {
        const s = getComputedStyle(node)
        if (s.display === 'none' || s.visibility === 'hidden') { hidden = true; break }
        op *= Number.parseFloat(s.opacity || '1')
        node = node.parentElement
      }
      if (!hidden) {
        const r = el.getBoundingClientRect()
        if (r.width >= 12 && r.height >= 12) maxVisibleOpacity = Math.max(maxVisibleOpacity, op)
      }
    }

    return {
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      hit,
      visibleOpacity: Math.round(maxVisibleOpacity * 100) / 100,
      ariaLabel: input.getAttribute('aria-label'),
      describedBy: input.getAttribute('aria-describedby'),
      checked: input.checked
    }
  }, assetId)
}

async function checkPier09PixelsUnobstructed(page: Page) {
  const image = page.locator('#asset-card-open-tidal-july img')
  const { pixels } = await renderedArtwork(image)
  const meta = await sharp(pixels).metadata()
  assert.ok(meta.width && meta.height, 'Rendered artwork dimensions missing')

  // Extract bottom-right PIER 09 region: x=[72%..99%], y=[89%..98%].
  const left = Math.floor(meta.width * 0.72)
  const top = Math.floor(meta.height * 0.89)
  const width = Math.max(1, Math.floor(meta.width * 0.99) - left)
  const height = Math.max(1, Math.floor(meta.height * 0.98) - top)

  const [rendered, reference] = await Promise.all([
    sharp(pixels).extract({ left, top, width, height }).ensureAlpha().raw().toBuffer(),
    sharp(mediaBuffers.get('tidal-july.png')!)
      .resize(meta.width, meta.height, { fit: 'fill' })
      .extract({ left, top, width, height })
      .ensureAlpha()
      .raw()
      .toBuffer()
  ])

  let backgroundPixels = 0
  let obstructedBackgroundPixels = 0
  let pierInkPixels = 0
  let referenceInkPixels = 0
  for (let i = 0; i < rendered.length; i += 4) {
    const rr = rendered[i], rg = rendered[i + 1], rb = rendered[i + 2]
    const sr = reference[i], sg = reference[i + 1], sb = reference[i + 2]
    // Compare only away from anti-aliased text edges: pixels that are pure poster cream (#f7f1df) in the source.
    const isSourceCream = Math.abs(sr - 247) <= 3 && Math.abs(sg - 241) <= 3 && Math.abs(sb - 223) <= 3
    if (isSourceCream) {
      backgroundPixels++
      if (Math.max(Math.abs(rr - sr), Math.abs(rg - sg), Math.abs(rb - sb)) > 16) {
        obstructedBackgroundPixels++
      }
    }
    // Ink is judged against the poster at the same size, so a small thumbnail is not mistaken for a covered one.
    if (sr < 190) {
      referenceInkPixels++
      if (Math.max(Math.abs(rr - sr), Math.abs(rg - sg), Math.abs(rb - sb)) <= 60) pierInkPixels++
    }
  }

  return {
    backgroundPixels,
    obstructedBackgroundPixels,
    obstructedRatio: Math.round((obstructedBackgroundPixels / Math.max(1, backgroundPixels)) * 1000) / 1000,
    pierInkPixels,
    referenceInkPixels
  }
}

await withLibraryRoute(async (page) => {
  page.setDefaultTimeout(5000)
  const failures: string[] = []
  const check = (ok: boolean, message: string) => {
    if (!ok) failures.push(message)
  }

  // 1. Desktop 1440x900 filtered to "七月版" (exact 09-desktop-july.png layout).
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.locator('#asset-card-open-tidal-july img').waitFor()
  await page.locator('#asset-card-open-tidal-july img').evaluate((el: HTMLImageElement) => el.decode())

  const search = page.getByRole('textbox', { name: '搜索素材' })
  await search.fill('七月版')
  await search.press('Enter')
  await page.locator('#asset-card-open-tidal-june').waitFor({ state: 'detached' })
  await parkAtRest(page)

  const julyRest = await inspectCardObstructions(page, 'tidal-july')
  check(julyRest.ratioDelta < 0.01, `Tidal July aspect ratio drifted: ${julyRest.ratioDelta}`)
  check(
    julyRest.obstructions.length === 0,
    `Desktop resting Tidal July card has persistent overlays covering artwork: ${JSON.stringify(julyRest.obstructions)}`
  )

  const pierPixelsLight = await checkPier09PixelsUnobstructed(page)
  check(
    pierPixelsLight.obstructedRatio < 0.02 && pierPixelsLight.referenceInkPixels > 10 && pierPixelsLight.pierInkPixels >= pierPixelsLight.referenceInkPixels * 0.7,
    `Desktop light theme PIER 09 pixels obstructed: ${JSON.stringify(pierPixelsLight)}`
  )

  // Clear filter and verify all poster aspect ratios & tagged cards at rest.
  await search.clear()
  await search.press('Enter')
  await page.locator('#asset-card-open-landscape img').waitFor()
  await page.locator('.lc-card-open img').evaluateAll(imgs => Promise.all(imgs.map(img => (img as HTMLImageElement).decode())))
  await parkAtRest(page)

  for (const id of ['tidal-july', 'tidal-june', 'full-bleed', 'landscape']) {
    const rest = await inspectCardObstructions(page, id)
    check(
      rest.obstructions.length === 0,
      `Card "${id}" has persistent overlays covering artwork at rest: ${JSON.stringify(rest.obstructions)}`
    )
  }

  // 2. Dark theme + forced-colors / reduced-transparency must still keep artwork clear at rest.
  await page.getByRole('button', { name: '切换明暗外观' }).click()
  await page.locator('.lc-workspace.dark').waitFor()
  await parkAtRest(page)
  const julyDarkRest = await inspectCardObstructions(page, 'tidal-july')
  check(
    julyDarkRest.obstructions.length === 0,
    `Dark theme resting Tidal July card has persistent overlays covering artwork: ${JSON.stringify(julyDarkRest.obstructions)}`
  )
  const pierPixelsDark = await checkPier09PixelsUnobstructed(page)
  check(
    pierPixelsDark.obstructedRatio < 0.02 && pierPixelsDark.referenceInkPixels > 10 && pierPixelsDark.pierInkPixels >= pierPixelsDark.referenceInkPixels * 0.7,
    `Dark theme PIER 09 pixels obstructed: ${JSON.stringify(pierPixelsDark)}`
  )
  await page.getByRole('button', { name: '切换明暗外观' }).click()
  await page.locator('.lc-workspace:not(.dark)').waitFor()

  const cdp = await page.context().newCDPSession(page)
  for (const [feature, value] of [['forced-colors', 'active'], ['prefers-reduced-transparency', 'reduce']]) {
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: feature, value }] })
    await parkAtRest(page)
    const emulated = await inspectCardObstructions(page, 'tidal-july')
    check(
      emulated.obstructions.length === 0,
      `${feature}=${value} resting Tidal July card covers artwork: ${JSON.stringify(emulated.obstructions)}`
    )
    await cdp.send('Emulation.setEmulatedMedia', { features: [] })
  }
  await cdp.detach()

  // 3. Keyboard accessibility & selection interaction must remain intact.
  const openBtn = page.locator('#asset-card-open-tidal-july')
  const selectInput = page.locator('#asset-card-select-tidal-july')
  await openBtn.focus()
  await page.keyboard.press('Tab')
  check(
    await page.evaluate(() => document.activeElement?.id === 'asset-card-select-tidal-july'),
    `Tab from card open button must reach #asset-card-select-tidal-july (got ${await page.evaluate(() => document.activeElement?.id)})`
  )
  await settle(page)
  const focusedSelect = await inspectSelectionControl(page, 'tidal-july')
  check(focusedSelect.ariaLabel === '选择 Tidal', `Selection aria-label changed: ${focusedSelect.ariaLabel}`)
  check(Boolean(focusedSelect.describedBy), 'Selection checkbox lost aria-describedby')
  check(focusedSelect.visibleOpacity >= 0.8, `Focused selection control must be visible (opacity=${focusedSelect.visibleOpacity})`)
  check(focusedSelect.width >= 24 && focusedSelect.height >= 24, `Focused selection target below 24x24: ${focusedSelect.width}x${focusedSelect.height}`)
  check(focusedSelect.hit, 'Focused selection control is obscured from pointer hit-testing')

  const inspectorClose = page.getByRole('button', { name: '关闭素材详情', exact: true })
  await page.keyboard.press('Space')
  check(await selectInput.isChecked(), 'Space on focused selection checkbox must select card')
  await page.locator('.selectionbar').getByText('1 份已选').waitFor()
  check((await inspectorClose.count()) === 0, 'Selecting via Space must not open side inspector')

  await page.keyboard.press('Enter')
  check(!(await selectInput.isChecked()), 'Enter on focused selection checkbox must unselect card')
  await page.locator('.selectionbar').waitFor({ state: 'detached' })
  check((await inspectorClose.count()) === 0, 'Unselecting via Enter must not open side inspector')

  // Card open keyboard interactions (Enter -> inspector, Space -> large view).
  await openBtn.focus()
  await page.keyboard.press('Enter')
  await inspectorClose.waitFor()
  await inspectorClose.focus()
  await page.keyboard.press('Escape')
  await inspectorClose.waitFor({ state: 'detached' })
  check(await openBtn.evaluate(el => el === document.activeElement), 'Closing inspector must restore focus to card open button')

  await page.keyboard.press('Space')
  const large = page.getByRole('dialog', { name: '快速查看' })
  await large.waitFor()
  await page.keyboard.press('Escape')
  await large.waitFor({ state: 'detached' })
  check(await openBtn.evaluate(el => el === document.activeElement), 'Closing the large view must restore focus to card open button')

  // 4. Pointer hover & selection interaction + selected state clarity.
  await parkAtRest(page)
  const julyCard = page.locator('article[data-asset-id="tidal-july"]')
  await julyCard.hover()
  await settle(page)
  const hoveredSelect = await inspectSelectionControl(page, 'tidal-july')
  check(hoveredSelect.visibleOpacity >= 0.8, `Hovered card must reveal selection control (opacity=${hoveredSelect.visibleOpacity})`)
  check(hoveredSelect.width >= 24 && hoveredSelect.height >= 24, `Hovered selection target below 24x24: ${hoveredSelect.width}x${hoveredSelect.height}`)
  check(hoveredSelect.hit, 'Hovered selection control is not clickable at its center')

  const selectTrigger = julyCard.locator('label:has(#asset-card-select-tidal-july), #asset-card-select-tidal-july').first()
  await selectTrigger.click()
  check(await selectInput.isChecked(), 'Pointer click must select card')
  await page.locator('.selectionbar').getByText('1 份已选').waitFor()
  check((await inspectorClose.count()) === 0, 'Pointer selection must not open side inspector')

  // Moving mouse away while selected keeps selection visible, and non-selection badges still must not cover PIER 09.
  await parkAtRest(page)
  const selectedRestControl = await inspectSelectionControl(page, 'tidal-july')
  check(selectedRestControl.visibleOpacity >= 0.8, `Selected card must keep selection indicator visible at rest (opacity=${selectedRestControl.visibleOpacity})`)
  const selectedNonSelectObstructions = await inspectCardObstructions(page, 'tidal-july', { excludeSelectionControl: true })
  check(
    selectedNonSelectObstructions.obstructions.every(o => !o.overlapsPier09),
    `Selected card still covers PIER 09 with non-selection badge: ${JSON.stringify(selectedNonSelectObstructions.obstructions)}`
  )

  // Unselect by clicking selection trigger again, then open inspector by clicking artwork.
  await julyCard.hover()
  await settle(page)
  await selectTrigger.click()
  check(!(await selectInput.isChecked()), 'Second pointer click must unselect card')
  await page.locator('.selectionbar').waitFor({ state: 'detached' })

  await openBtn.click()
  await inspectorClose.waitFor()
  await inspectorClose.click()
  await inspectorClose.waitFor({ state: 'detached' })

  // 5. Narrow viewport (900x720) preserves unobstructed artwork & reachable selection.
  await page.setViewportSize({ width: 900, height: 720 })
  await parkAtRest(page)
  const narrowRest = await inspectCardObstructions(page, 'tidal-july')
  check(
    narrowRest.obstructions.length === 0,
    `Narrow 900x720 resting Tidal July card covers artwork: ${JSON.stringify(narrowRest.obstructions)}`
  )
  await julyCard.hover()
  await settle(page)
  const narrowHover = await inspectSelectionControl(page, 'tidal-july')
  check(
    narrowHover.visibleOpacity >= 0.8 && narrowHover.width >= 24 && narrowHover.height >= 24 && narrowHover.hit,
    `Narrow 900x720 hover selection control unreachable: ${JSON.stringify(narrowHover)}`
  )

  assert.deepEqual(failures, [], `Library card artwork obstruction / interaction failures:\n${failures.join('\n')}`)
  console.log('PASS library-card-artwork-obstruction: artwork corners (including PIER 09) remain unobstructed at rest across themes/viewports while keyboard and pointer selection stay accessible')
}, {
  assets,
  media: async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop() || ''
    const body = mediaBuffers.get(name)
    if (!body) return route.abort()
    await route.fulfill({ contentType: 'image/png', body })
  }
})
