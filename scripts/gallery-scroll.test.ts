// Real component in a real browser: loading more pictures must neither move the page nor make unmoved pictures fly in.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = await mkdtemp(path.join(os.tmpdir(), 'dam-gallery-scroll-')), repo = process.cwd()
const server = await createServer({ configFile: false, root: repo, cacheDir: root, logLevel: 'error', server: { host: '127.0.0.1', port: 0 }, plugins: [react(), {
  name: 'gallery-scroll-page',
  resolveId: id => id === '/scroll-page.tsx' ? id : undefined,
  load: id => id === '/scroll-page.tsx' ? `
    import React, { useState } from 'react'
    import { createRoot } from 'react-dom/client'
    import { AnchoredGrid, captureGridAnchor } from '/src/renderer/components/gallery/AnchoredGrid.tsx'
    function Page() {
      const [count, setCount] = useState(80), [anchor, setAnchor] = useState(null), [width, setWidth] = useState(1100)
      Object.assign(window, { more: () => setCount(n => n + 80), open: id => { setAnchor(captureGridAnchor(id)); setWidth(800) }, close: () => { setAnchor(null); setWidth(1100) } })
      const items = Array.from({ length: count }, (_, i) => ({ id: 'a' + i, ratio: [1.5, .7, 1, 1.9, .8][i % 5] }))
      return <div className="library-content" style={{ height: 700, width, overflow: 'auto', overflowAnchor: 'none' }}>
        <div style={{ height: width === 800 ? 420 : 260 }} />
        <AnchoredGrid items={items} tileSize={260} anchor={anchor} ratio={item => item.ratio} render={item => <button>{item.id}</button>} /></div>
    }
    createRoot(document.getElementById('root')).render(<Page />)` : undefined,
  configureServer(target) { target.middlewares.use((request, response, next) => {
    if (request.url !== '/') return next()
    void target.transformIndexHtml('/', '<!doctype html><style>.anchored-grid{position:relative}.grid-slot{position:absolute}</style><div id="root"></div><script type="module" src="/scroll-page.tsx"></script>')
      .then(html => { response.setHeader('content-type', 'text/html'); response.end(html) })
  }) }
}] })
const browser = await chromium.launch()
try {
  await server.listen()
  const page = await browser.newPage({ viewport: { width: 1200, height: 760 } })
  await page.goto(server.resolvedUrls!.local[0])
  await page.locator('.grid-slot').first().waitFor()
  const at = () => page.locator('.library-content').evaluate(e => e.scrollTop)
  const top = (id: string) => page.locator(`[data-grid-asset="${id}"]`).evaluate(e => e.getBoundingClientRect().top)
  const call = (name: string, value?: string) => page.evaluate(([name, value]) => { (window as any)[name!](value) }, [name, value])
  const scrollTo = (value: number) => page.locator('.library-content').evaluate((e, value) => { e.scrollTop = value }, value).then(() => page.waitForTimeout(80))
  const settled = () => page.waitForTimeout(400)

  await scrollTo(3000)
  const moved = page.evaluate(() => new Promise<number>(resolve => {
    let count = 0
    const animate = Element.prototype.animate
    Element.prototype.animate = function (...input) { count++; return animate.apply(this, input) }
    setTimeout(() => { Element.prototype.animate = animate; resolve(count) }, 300)
  }))
  await call('more')
  assert.equal(await moved, 0, 'pictures that stay in place are not animated')
  assert.equal(await at(), 3000)

  await scrollTo(1200)
  const opened = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('[data-grid-asset]')).find(e => { const { top } = e.getBoundingClientRect(); return top > 100 && top < 400 })!.dataset.gridAsset!)
  const before = await top(opened)
  await call('open', opened)
  await settled()
  assert.ok(Math.abs(await top(opened) - before) <= 2, 'the opened picture keeps its height')

  await scrollTo(await at() + 2500)
  const place = await at()
  await call('more')
  await settled()
  assert.equal(await at(), place, 'more pictures arriving do not pull the page back to the opened one')
  await scrollTo(0)
  console.log('Gallery scroll checks passed')
} finally {
  await browser.close(); await server.close(); await rm(root, { recursive: true, force: true })
}
