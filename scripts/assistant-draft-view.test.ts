// Real panel in a real browser: what someone is writing must win over the last unanswered question.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = await mkdtemp(path.join(os.tmpdir(), 'dam-assistant-draft-')), repo = process.cwd()
const server = await createServer({ configFile: false, root: repo, cacheDir: root, logLevel: 'error', server: { host: '127.0.0.1', port: 0 }, plugins: [react(), {
  name: 'assistant-draft-page',
  resolveId: id => id === '/draft-page.tsx' ? id : undefined,
  load: id => id === '/draft-page.tsx' ? `
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import AssistantPanel from '/src/renderer/components/assistant/AssistantPanel.tsx'
    let listener = () => {}
    const state = { sessionId: 's', version: 1, libraryIdentity: 'l', generation: 'g', attachments: [], turns: [], error: '', pinned: false, phase: 'stopped',
      capability: { ready: true, reason: '', maxImages: 2, tools: true, library: true, engine: 'Host' },
      reply: { id: 'r', question: '原来的问题', text: '', order: [], tools: [], steps: [], found: [] }, draft: { id: 'd1', text: '改过的问题' } }
    const api = { read: async () => structuredClone(state), act: async () => structuredClone(state), onChanged: f => { listener = f; return () => {} } }
    Object.assign(window, { update: change => { Object.assign(state, change); state.version++; listener() } })
    createRoot(document.getElementById('root')).render(<AssistantPanel api={api} />)` : undefined,
  configureServer(target) { target.middlewares.use((request, response, next) => {
    if (request.url !== '/') return next()
    void target.transformIndexHtml('/', '<!doctype html><div id="root"></div><script type="module" src="/draft-page.tsx"></script>')
      .then(html => { response.setHeader('content-type', 'text/html'); response.end(html) })
  }) }
}] })
const browser = await chromium.launch()
try {
  await server.listen()
  const page = await browser.newPage()
  await page.goto(server.resolvedUrls!.local[0])
  const input = page.locator('textarea')
  await input.waitFor()
  const settle = () => page.waitForTimeout(150)
  const update = (change: object) => page.evaluate(change => { (window as any).update(change) }, change).then(settle)
  await settle()
  assert.equal(await input.inputValue(), '改过的问题', 'the moved text wins over the unanswered question')
  await input.fill('')
  await update({ error: '' })
  assert.equal(await input.inputValue(), '', 'an input someone cleared stays empty')
  await update({ draft: { id: 'd2', text: '第二次移动' } })
  assert.equal(await input.inputValue(), '第二次移动')
  await input.fill('')
  await update({ phase: 'failed', reply: { id: 'r2', question: '没答上的问题', text: '', order: [], tools: [], steps: [], found: [] } })
  assert.equal(await input.inputValue(), '没答上的问题', 'a question without an answer comes back into an empty input')
  console.log('Assistant draft checks passed')
} finally {
  await browser.close(); await server.close(); await rm(root, { recursive: true, force: true })
}
