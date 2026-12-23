import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { _electron, chromium, type Browser, type ElectronApplication } from 'playwright'
import { Host, type Infer } from './host.ts'
import { aborted } from 'node:util'
import { version, type Query } from './sdk.ts'

export async function openLab(
  opts: {
    readOnlySearch?: (q: string) => Promise<{
      items: { ref: string }[]
      total: number
      scope: number
      coverage: number
    }>
    readOnlyPreview?: (id: string) => Promise<Uint8Array>
    clock?: () => number
    tagger?: import('./tags.ts').Tagger
    /** The lab takes over this store and closes it after its last write. */
    tagStore?: import('./tags.ts').TagStore
    infer?: Infer
    local?: boolean
    visible?: boolean
    dir?: string
    size?: 101 | 10000
    home?: string
  } = {},
) {
  const home = opts.home ?? mkdtempSync(join(tmpdir(), 'dam-gallery-'))
  const local = opts.local ? await import('./local.ts') : null
  const stop = new AbortController()
  let gemma = local?.createLocalGemmaSession(opts.dir ?? home, stop.signal)
  let tags = local?.createTagSession()
  const startup = Promise.withResolvers<boolean>()
  const ready = startup.promise
  let warming = false
  const retiring: Promise<void>[] = []
  const modelName = 'Qwen4-35B-A3B · Splash'
  const host = await Host.open({
    tagger: local
      ? async (png, signal) => {
          await Promise.race([ready, aborted(signal, signal)])
          signal.throwIfAborted()
          return tags!.infer(png, signal)
        }
      : opts.tagger,
    tagStore: opts.tagStore,
    clock: opts.clock,
    size: opts.size,
    dir: opts.dir ?? home,
    model: local ? modelName : undefined,
    infer: local?.infer ?? opts.infer,
    similarity: local ? (query, assets) => gemma!.similarity(query, assets) : undefined,
  }).catch(async (error) => {
    await opts.tagStore?.close()
    throw error
  })
  function session(name: 'desktop' | 'web') {
    const client = host.workbench(name)
    const actions = {
      warming: () => warming,
      async search(criteria: Query, selection: string[]) {
        const page = await client.search(criteria)
        const stale = []
        for (const ref of selection) {
          try {
            await client.preview(ref)
          } catch (e) {
            if (!(e instanceof Error) || e.message !== 'STALE') throw e
            stale.push(ref)
          }
        }
        return { stale, ...page }
      },
      model: () => {
        if (!client.discover().length) throw Error('EXPIRED')
        const limit = local ? local.assistantLimit() : opts.infer ? 2 : 0
        return {
          limit,
          name: !limit ? '未配置本机助手' : local ? modelName : '测试替身',
        }
      },
      inbox: () => {
        if (!client.discover().includes('details')) throw Error('EXPIRED')
        return { items: host.inbox(), history: host.externalHistory() }
      },
      decide: (id: string, accept: boolean) => {
        if (!client.discover().includes('details')) throw Error('EXPIRED')
        if (!host.inbox().some((item) => item.id === id)) throw Error('STALE')
        return host.review(id, accept)
      },
      detail: (ref: string) => ({
        ...client.detail(ref),
        tagModel: local ? local.tagModel : opts.tagger ? '测试替身' : null,
      }),
      applyTags: (ref: string, action: import('./sdk.ts').TagAction) => client.editTags(ref, action),
      inferTags: client.inferTags,
      cancelTags: client.cancelTags,
      preview: client.preview,
      latest: client.latest,
      start: client.start,
      status: client.status,
      cancel: client.cancel,
      propose: (refs: string[], draft: string, field: 'prompt' | 'revision', id: string, analysis: string) =>
        client.propose(refs[0], draft, refs[1], field, id, analysis),
      receipt: client.receipt,
      review: (id: string, accept: boolean) => {
        if (client.receipt(id).state === 'unknown') throw Error('DENIED')
        return host.review(id, accept)
      },
    }
    const readOnly = opts.readOnlySearch
    const ids = new Map<string, string>()
    const refs = new Map<string, string>()
    function checkPreview() {
      if (!client.discover().includes('preview')) throw Error('EXPIRED')
    }
    async function search({ query }: Query) {
      checkPreview()
      const page = await readOnly!(query)
      checkPreview()
      return {
        ...page,
        readOnly: true,
        items: page.items.map((item) => {
          const ref = refs.get(item.ref) ?? randomUUID()
          refs.set(item.ref, ref)
          ids.set(ref, item.ref)
          return { ...item, ref }
        }),
      }
    }
    async function preview(ref: string) {
      checkPreview()
      if (!readOnly) return Buffer.from((await client.preview(ref)).png, 'base64')
      const id = ids.get(ref)
      if (!id || !opts.readOnlyPreview) throw Error('STALE')
      return opts.readOnlyPreview(id)
    }
    return {
      name,
      preview,
      fullImage: client.fullImage,
      checkPreview,
      actions: new Map<string, Function>(
        Object.entries(readOnly ? { search, model: actions.model } : actions),
      ),
    }
  }
  const sessions = new Map([createSession('desktop'), createSession('web')])
  function createSession(id: 'desktop' | 'web'): [string, ReturnType<typeof session>] {
    return [randomUUID(), session(id)]
  }
  let scope = randomUUID()
  const watchers = new Set<import('node:http').ServerResponse>()
  const unsubscribe = host.onSwitch(() => {
    if (tags) {
      retiring.push(tags.close())
      tags = local!.createTagSession()
    }
    if (gemma) {
      retiring.push(gemma.close())
      gemma = local!.createLocalGemmaSession(undefined, stop.signal)
      warming = false
    }
    scope = randomUUID()
    for (const [key, api] of sessions) sessions.set(key, session(api.name))
    for (const response of watchers) response.end('changed')
    watchers.clear()
  })
  const files = new Map([
    ['/', 'index.html'],
    ['/ui.js', 'ui.js'],
    ['/details.js', 'details.js'],
    ['/lightbox.js', 'lightbox.js'],
    ['/commands.js', 'commands.js'],
    ['/assistant.js', 'assistant.js'],
    ['/session.js', 'session.js'],
    ['/inspector.js', 'inspector.js'],
    ['/inbox.js', 'inbox.js'],
    ['/plugin-host.js', 'plugin-host.js'],
    ['/plugin.js', 'plugin.js'],
    ['/style.css', 'style.css'],
  ])
  let origin = ''
  const server = createServer(async (req, res) => {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' blob: data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    )
    res.setHeader('Cache-Control', 'no-store')
    try {
      if ('http://' + req.headers.host !== origin) throw Error()
      if (req.url?.startsWith('/preview/') || req.url?.startsWith('/asset/')) {
        const key = String(req.headers['x-gallery'])
        const api = sessions.get(key)
        const ref = req.url.split('/').slice(2).join('/')
        const current = () =>
          sessions.get(key) === api && req.headers['x-scope'] === scope && !stop.signal.aborted
        if (req.method !== 'GET' || !api || !current() || !/^[a-f0-9-]{36}$/.test(ref)) throw Error()
        const bytes = req.url.startsWith('/asset/') ? api.fullImage(ref) : await api.preview(ref)
        if (!current()) throw Error()
        api.checkPreview()
        res.setHeader('Content-Type', 'image/png')
        return res.end(bytes)
      }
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
        if (file === 'index.html')
          return res.end(
            readFileSync(file, 'utf8').replace(
              '<html ',
              '<html ' +
                (local ? 'data-local ' : '') +
                'data-api="' +
                version +
                '" data-scope="' +
                scope +
                '" ',
            ),
          )
        return res.end(readFileSync(file))
      }
      if (req.method !== 'POST' || req.headers.origin !== origin) throw Error()
      const api = sessions.get(String(req.headers['x-gallery']))
      if (!api) throw Error()
      if (req.url === '/changes') {
        if (req.headers['x-scope'] !== scope) return res.end('changed')
        watchers.add(res)
        res.on('close', () => watchers.delete(res))
        return
      }
      if (req.url !== '/rpc') throw Error()
      if (req.headers['x-scope'] !== scope) throw Error('STALE')
      req.setEncoding('utf8')
      let raw = ''
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 16000) throw Error()
      }
      const { method, args } = JSON.parse(raw)
      if (method === 'renew') {
        if (!host.canRenew(api.name) || sessions.get(String(req.headers['x-gallery'])) !== api)
          throw Error('DENIED')
        const [next] = args
        if (typeof next !== 'string' || !/^[a-f0-9-]{36}$/.test(next) || sessions.has(next))
          throw Error('INVALID')
        host.revoke(api.name)
        sessions.delete(String(req.headers['x-gallery']))
        sessions.set(next, session(api.name))
        return res.end(JSON.stringify({ value: true }))
      }
      if (sessions.get(String(req.headers['x-gallery'])) !== api) throw Error('EXPIRED')
      const action = api.actions.get(method)
      if (!action) throw Error()
      const value = await action(...args)
      if (sessions.get(String(req.headers['x-gallery'])) !== api) throw Error('STALE')
      res.end(JSON.stringify({ value }))
    } catch (e) {
      if (req.url?.startsWith('/preview/') || req.url?.startsWith('/asset/')) {
        res.statusCode = 403
        return res.end()
      }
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
    child: ReturnType<ElectronApplication['process']> | undefined,
    browser: Browser | undefined,
    closing: Promise<void> | undefined
  function close() {
    return (closing ??= shutdown())
  }
  let starting = true,
    interrupted = false
  function requestClose() {
    if (starting) interrupted = true
    else
      void close().catch((error) => {
        console.error(error)
        process.exitCode = 1
      })
  }
  function checkStart() {
    if (interrupted || child?.exitCode != null || child?.signalCode != null) throw Error('CLOSED')
  }
  async function shutdown() {
    process.off('SIGINT', requestClose)
    process.off('SIGTERM', requestClose)
    unsubscribe()
    stop.abort()
    startup.resolve(false)
    const closed = new Promise<void>((done) => server.close(() => done()))
    server.closeAllConnections()
    const outcomes = await Promise.allSettled([
      host.close().finally(() => opts.tagStore?.close()),
      tags?.close(),
      gemma?.close(),
      ...retiring,
      closed,
      browser?.isConnected() ? browser.close() : undefined,
      app && child?.exitCode === null ? app.close() : undefined,
    ])
    const errors = outcomes.filter((r) => r.status === 'rejected').map((r) => r.reason)
    if (errors.length) throw new AggregateError(errors, 'Gallery shutdown failed')
    if (browser?.isConnected() || (child && child.exitCode === null && child.signalCode === null))
      throw Error('Gallery process still running')
    if (!opts.home) rmSync(home, { recursive: true, force: true })
  }
  try {
    const env = {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      HOME: home,
      CFFIXED_USER_HOME: home,
      GALLERY_START: urls[0],
    }
    if (opts.visible) {
      process.once('SIGINT', requestClose)
      process.once('SIGTERM', requestClose)
    }
    app = await _electron.launch({
      args: ['--user-data-dir=' + join(home, 'profile'), resolve('electron.cjs')],
      env,
    })
    child = app.process()
    if (opts.visible) app.once('close', requestClose)
    checkStart()
    const desktop = await app.firstWindow()
    checkStart()
    browser = await chromium.launch({
      channel: 'chrome',
      headless: !opts.visible,
    })
    if (opts.visible) browser.once('disconnected', requestClose)
    checkStart()
    const web = await browser.newPage()
    await web.goto(urls[1])
    checkStart()
    starting = false
    warming = !!gemma
    startup.resolve(
      gemma
        ? host
            .warm(gemma.warm)
            .then(
              () => true,
              () => false,
            )
            .finally(() => {
              warming = false
            })
        : Promise.resolve(false),
    )
    return {
      host,
      ready,
      metrics: gemma?.metrics,
      pages: [desktop, web],
      close,
      measure: host.connect('benchmark', ['search']),
    }
  } catch (e) {
    await close()
    throw e
  }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href)
  await openLab({ visible: true, local: process.argv.includes('--local') })
