import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { _electron, chromium, type Browser, type ElectronApplication } from 'playwright'
import { Host, type Infer } from './host.ts'
import { corpus } from './corpus.ts'

export async function openLab(
  opts: { infer?: Infer; local?: boolean; visible?: boolean; dir?: string; size?: 10000; home?: string } = {},
) {
  const home = opts.home ?? mkdtempSync(join(tmpdir(), 'dam-gallery-'))
  const local = opts.local ? await import('./local.ts') : null
  const examples = local ? await corpus() : []
  const stop = new AbortController()
  const host = await Host.open({
    size: opts.size,
    dir: opts.dir ?? home,
    infer: local?.infer ?? opts.infer,
    similarity: local
      ? async (query) => {
          const { scores } = await local.gemma(
            examples.map((a) => a.png),
            [query],
            stop.signal,
          )
          return new Map(examples.map((a, i) => [a.id, scores[0][i]]))
        }
      : undefined,
  })
  function session(name: string) {
    const client = host.connect(name, ['search', 'preview', 'analyze', 'propose', 'receipt', 'details'])
    const actions = {
      async search(query: string, folder: string, mode: 'text' | 'rrf' | 'guided', selection: string[]) {
        const page = await client.search({ query, folder, mode })
        const stale = []
        for (const ref of selection) {
          try {
            await client.preview(ref)
          } catch (e) {
            if (!(e instanceof Error) || e.message !== 'STALE') throw e
            stale.push(ref)
          }
        }
        return {
          stale,
          ...page,
          items: await Promise.all(
            page.items.map(async (a) => ({ ...a, png: (await client.preview(a.ref)).png })),
          ),
        }
      },
      model: () => {
        const limit = local ? local.assistantLimit() : opts.infer ? 2 : 0
        return { limit, name: !limit ? '未配置本机助手' : local ? 'Qwen4-35B-A3B · Splash' : '测试替身' }
      },
      start: client.start,
      status: client.status,
      cancel: client.cancel,
      propose: (refs: string[], draft: string, field: 'prompt' | 'revision') =>
        client.propose(refs[0], draft, refs[1], field),
      receipt: client.receipt,
      review: (id: string, accept: boolean) => {
        if (client.receipt(id).state === 'unknown') throw Error('DENIED')
        return host.review(id, accept)
      },
    }
    return new Map<string, Function>(Object.entries(actions))
  }
  const sessions = new Map([createSession('desktop'), createSession('web')])
  function createSession(id: string): [string, ReturnType<typeof session>] {
    return [randomUUID(), session(id)]
  }
  const files = new Map([
    ['/', 'index.html'],
    ['/ui.js', 'ui.js'],
    ['/plugin-host.js', 'plugin-host.js'],
    ['/plugin.js', 'plugin.js'],
    ['/style.css', 'style.css'],
  ])
  let origin = ''
  const server = createServer(async (req, res) => {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    )
    res.setHeader('Cache-Control', 'no-store')
    try {
      if ('http://' + req.headers.host !== origin) throw Error()
      const file = files.get(req.url ?? '')
      if (file && req.method === 'GET') {
        if (file === 'plugin.js') res.setHeader('Content-Security-Policy', "default-src 'none'")
        res.setHeader(
          'Content-Type',
          file.endsWith('.js')
            ? 'text/javascript'
            : file.endsWith('.css')
              ? 'text/css'
              : 'text/html; charset=utf-8',
        )
        return res.end(readFileSync(file))
      }
      if (req.url !== '/rpc' || req.method !== 'POST' || req.headers.origin !== origin) throw Error()
      const api = sessions.get(String(req.headers['x-gallery']))
      if (!api) throw Error()
      req.setEncoding('utf8')
      let raw = ''
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 16000) throw Error()
      }
      const { method, args } = JSON.parse(raw)
      const action = api.get(method)
      if (!action) throw Error()
      const value = await action(...args)
      res.end(JSON.stringify({ value }))
    } catch (e) {
      res.end(
        JSON.stringify({
          error: e instanceof Error && /^[A-Z_]+$/.test(e.message) ? e.message : 'UNAVAILABLE',
        }),
      )
    }
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('LISTEN')
  origin = 'http://127.0.0.1:' + address.port
  const urls = [...sessions.keys()].map((key) => origin + '/#' + key)
  let app: ElectronApplication | undefined,
    browser: Browser | undefined,
    closing = false
  async function close() {
    if (closing) return
    closing = true
    stop.abort()
    const closed = new Promise<void>((done) => server.close(() => done()))
    server.closeAllConnections()
    await Promise.allSettled([host.close(), closed, browser?.close(), app?.close()])
    if (!opts.home) rmSync(home, { recursive: true, force: true })
  }
  try {
    const env = {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      HOME: home,
      CFFIXED_USER_HOME: home,
      GALLERY_START: urls[0],
    }
    app = await _electron.launch({
      args: ['--user-data-dir=' + join(home, 'profile'), resolve('electron.cjs')],
      env,
    })
    const desktop = await app.firstWindow()
    browser = await chromium.launch({ channel: 'chrome', headless: !opts.visible })
    const web = await browser.newPage()
    await web.goto(urls[1])
    if (opts.visible) {
      app.on('close', close)
      browser.on('disconnected', close)
      process.once('SIGINT', close)
    }
    return { pages: [desktop, web], close, measure: host.connect('benchmark', ['search']) }
  } catch (e) {
    await close()
    throw e
  }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href)
  await openLab({ visible: true, local: process.argv.includes('--local') })
