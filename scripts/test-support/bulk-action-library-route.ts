import os from 'node:os'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { chromium, type Browser, type Page } from 'playwright'

export interface SyntheticAssetSeed {
  id: string
  title: string
  file_name: string
  ai_caption?: string
  ai_caption_is_user_edited?: number
  tags?: string[]
  revision?: string
  width?: number
  height?: number
  file_type?: string
  dominant_color?: string
}

export interface SyntheticTagSeed {
  id: string
  name: string
  type?: string
  aliases?: string[]
  usageCount?: number
}

export interface SyntheticFolderSeed {
  id: string
  name: string
  kind: 'assets' | 'palette'
  parentId: string | null
  assetIds: string[]
  colors?: Array<{ hex: string; sourceAssetId: string | null }>
}

export interface BulkLibraryFixture {
  libraryIdentity?: string
  generation?: string
  assets?: SyntheticAssetSeed[]
  tags?: SyntheticTagSeed[]
  folders?: SyntheticFolderSeed[]
  /** When set, first page returns assets.slice(0, pageSize) and cursor 'page-2' returns the rest. */
  pageSize?: number
  /** Asset IDs that readSearchAssets omits (simulating missing/incomplete metadata for off-page items). */
  omitFromReadSearchAssets?: string[]
  /** When true, readSearchAssets rejects when requested for any omitted ID. */
  rejectReadSearchAssetsForOmitted?: boolean
}

function createBulkRouteEntry(repoRoot: string, fixture: BulkLibraryFixture): string {
  const routePath = `/@fs/${repoRoot}/src/renderer/routes/Library.tsx`
  const connErrorPath = `/@fs/${repoRoot}/src/shared/client/workspace-connection-error.ts`
  return `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import '/@fs/${repoRoot}/src/renderer/styles/globals.css'
import '/@fs/${repoRoot}/src/renderer/components/gallery/tokens.css'
import '/@fs/${repoRoot}/src/renderer/styles/app-design.css'
import { WorkspaceConnectionError } from ${JSON.stringify(connErrorPath)}

const init = ${JSON.stringify({
    libraryIdentity: fixture.libraryIdentity ?? 'qa-lib-a',
    generation: fixture.generation ?? 'qa-gen-a',
    assets: fixture.assets ?? [
      { id: 'poster-june', title: 'Tidal 六月版', file_name: 'tidal-june.png', ai_caption: '六月演出海报', tags: [] },
      { id: 'poster-july', title: 'Tidal 七月版', file_name: 'tidal-july.png', ai_caption: '七月演出海报', tags: [] },
      { id: 'poster-aug', title: 'Tidal 八月版', file_name: 'tidal-aug.png', ai_caption: '八月演出海报', tags: [] }
    ],
    tags: fixture.tags ?? [
      { id: 'tag-poster', name: '海报', type: 'custom', aliases: ['poster'], usageCount: 0 },
      { id: 'tag-key', name: '主视觉', type: 'custom', aliases: ['kv'], usageCount: 0 }
    ],
    folders: fixture.folders ?? [
      { id: 'folder-campaign', name: '夏季企划', kind: 'assets', parentId: null, assetIds: ['poster-june', 'poster-july', 'poster-aug'], colors: [] },
      { id: 'folder-archive', name: '交付归档', kind: 'assets', parentId: null, assetIds: [], colors: [] }
    ],
    pageSize: fixture.pageSize ?? null,
    omitFromReadSearchAssets: fixture.omitFromReadSearchAssets ?? [],
    rejectReadSearchAssetsForOmitted: Boolean(fixture.rejectReadSearchAssetsForOmitted)
  })}

const normalizeRow = (seed: any, index: number) => ({
  id: seed.id,
  revision: seed.revision ?? 'rev:1',
  title: seed.title,
  file_name: seed.file_name,
  file_path: 'https://fixture.invalid/' + seed.id + '.svg',
  thumbnail_path: 'https://fixture.invalid/' + seed.id + '.svg',
  source_site_id: 'fixture',
  source_site_name: 'Fixture',
  source_page_url: 'https://fixture.invalid/' + seed.id,
  original_url: 'https://fixture.invalid/' + seed.id + '.svg',
  width: seed.width ?? 640,
  height: seed.height ?? 400,
  file_size: 1024,
  file_type: seed.file_type ?? 'PNG',
  dominant_color: seed.dominant_color ?? '#336699',
  ai_caption: seed.ai_caption ?? '',
  ai_caption_is_user_edited: seed.ai_caption_is_user_edited ?? 1,
  ai_analysis_json: '',
  tags: [...(seed.tags ?? [])],
  created_at: '2026-09-0' + Math.max(1, 9 - index) + 'T00:00:00.000Z'
})

const qa: any = {
  WorkspaceConnectionError,
  projection: { state: 'ready', identity: init.libraryIdentity, generation: init.generation },
  rows: init.assets.map(normalizeRow),
  tags: init.tags.map((t: any) => ({
    id: t.id,
    name: t.name,
    normalized_name: t.name.toLowerCase(),
    slug: t.id,
    type: t.type ?? 'custom',
    color: null,
    aliases: t.aliases ?? [],
    parentId: null,
    isSystem: false,
    usageCount: t.usageCount ?? 0,
    created_at: '2026-09-01T00:00:00.000Z',
    updated_at: '2026-09-01T00:00:00.000Z'
  })),
  folders: init.folders.map((f: any) => ({
    id: f.id,
    name: f.name,
    kind: f.kind,
    parentId: f.parentId ?? null,
    assetIds: [...(f.assetIds ?? [])],
    colors: [...(f.colors ?? [])]
  })),
  orgRevision: 0,
  orgSessionToken: 'org-session-1',
  pageSize: init.pageSize,
  omitFromReadSearchAssets: new Set<string>(init.omitFromReadSearchAssets),
  rejectReadSearchAssetsForOmitted: init.rejectReadSearchAssetsForOmitted,
  writes: [] as any[],
  trashCalls: [] as any[],
  listeners: {} as Record<string, (value?: any) => Promise<unknown>>,
  // Optional overrides configured by tests for fault injection / deferred settlement:
  onTagBatchAdd: null as null | ((assetIds: string[], tagIds: string[], options?: any) => Promise<any>),
  onTagBatchRemove: null as null | ((assetIds: string[], tagIds: string[]) => Promise<any>),
  onTagAdd: null as null | ((assetId: string, tagId: string, options?: any) => Promise<any>),
  onTagRemove: null as null | ((assetId: string, tagId: string) => Promise<any>),
  onOrgWrite: null as null | ((request: any) => Promise<any>),
  pending: {} as Record<string, { resolve: (v: any) => void; reject: (e: any) => void }>,
  applyTagsLocally(mode: 'add' | 'remove', assetIds: string[], tagIds: string[]) {
    const tagNames = tagIds.map((tid) => qa.tags.find((t: any) => t.id === tid)?.name ?? tid)
    for (const row of qa.rows) {
      if (!assetIds.includes(row.id)) continue
      if (mode === 'add') {
        row.tags = [...new Set([...row.tags, ...tagNames])]
      } else {
        row.tags = row.tags.filter((name: string) => !tagNames.includes(name))
      }
    }
  },
  applyOrgCommandLocally(command: any) {
    qa.orgRevision += 1
    if (command.kind === 'add-assets') {
      const folder = qa.folders.find((f: any) => f.id === command.folderId)
      if (!folder) throw new Error('FOLDER_NOT_FOUND')
      folder.assetIds = [...new Set([...folder.assetIds, ...command.assetIds])]
    } else if (command.kind === 'remove-assets') {
      const folder = qa.folders.find((f: any) => f.id === command.folderId)
      if (!folder) throw new Error('FOLDER_NOT_FOUND')
      const removeSet = new Set(command.assetIds)
      folder.assetIds = folder.assetIds.filter((id: string) => !removeSet.has(id))
    } else if (command.kind === 'create') {
      qa.folders.push({
        id: 'folder-' + (qa.folders.length + 1),
        name: command.name,
        kind: command.folderKind,
        parentId: command.parentId ?? null,
        assetIds: [...new Set(command.assetIds ?? [])],
        colors: command.color ? [command.color] : []
      })
    }
    return {
      folders: qa.folders.map((f: any) => ({ ...f, assetIds: [...f.assetIds], colors: [...f.colors] })),
      revision: qa.orgRevision,
      sessionToken: qa.orgSessionToken,
      requiresUpgrade: false
    }
  },
  switchLibrary(next: { identity: string; generation: string; assets: any[]; tags?: any[]; folders?: any[] }) {
    qa.projection = { state: 'ready', identity: next.identity, generation: next.generation }
    qa.rows = next.assets.map(normalizeRow)
    qa.tags = (next.tags ?? []).map((t: any) => ({
      id: t.id,
      name: t.name,
      normalized_name: t.name.toLowerCase(),
      slug: t.id,
      type: t.type ?? 'custom',
      color: null,
      aliases: t.aliases ?? [],
      parentId: null,
      isSystem: false,
      usageCount: 0,
      created_at: '2026-09-01T00:00:00.000Z',
      updated_at: '2026-09-01T00:00:00.000Z'
    }))
    qa.folders = (next.folders ?? []).map((f: any) => ({
      id: f.id,
      name: f.name,
      kind: f.kind,
      parentId: f.parentId ?? null,
      assetIds: [...(f.assetIds ?? [])],
      colors: [...(f.colors ?? [])]
    }))
    qa.orgRevision = 0
    qa.orgSessionToken = 'org-session-' + next.generation
    return qa.listeners.workspace?.()
  }
}

const projections = () =>
  qa.rows.map((r: any) => ({
    id: r.id,
    revision: r.revision ?? 'rev:1',
    title: r.title,
    fileName: r.file_name,
    fileType: r.file_type,
    width: r.width,
    height: r.height,
    fileSize: r.file_size,
    thumbnailRef: r.id,
    createdAt: r.created_at,
    aiCaption: r.ai_caption,
    aiCaptionIsUserEdited: Boolean(r.ai_caption_is_user_edited),
    tags: [...r.tags],
    tagAliases: [],
    sourceSiteId: r.source_site_id
  }))

const subscribers = new Map<string, Set<(value: any) => unknown>>()
const listen = (name: string) => (callback: (value: any) => unknown) => {
  const group = subscribers.get(name) ?? new Set()
  subscribers.set(name, group)
  group.add(callback)
  qa.listeners[name] = (value?: any) => Promise.all([...group].map((cb) => cb(value)))
  return () => {
    group.delete(callback)
  }
}

const settings = {
  selectedPromptModelId: '',
  promptReverseTemplates: [],
  aiBackends: [],
  promptReverseSettings: {
    backendMode: 'llama-openai',
    selectedExternalModel: '',
    selectedExternalBackendId: '',
    maxNewTokens: 256,
    maxImageSize: 1024,
    temperature: 0.6,
    topP: 0.9
  }
}

;(window as any).damClient = {
  connectionState: () => ({ connected: true, reconciling: false }),
  onConnectionChanged: listen('connection'),
  onWorkspaceChanged: listen('workspace'),
  onSettingsChanged: listen('settings'),
  onNavigate: listen('navigate'),
  onDraftsChanged: listen('drafts'),
  drafts: { list: async () => [], put: async () => ({}), remove: async () => {} },
  onReconcile: () => () => {},
  library: {
    inspect: async () => ({ ...qa.projection }),
    close: async () => {
      qa.projection = { state: 'closed', identity: null, generation: null }
      return { success: true }
    },
    organizationRead: async () => ({
      success: true,
      value: {
        folders: qa.folders.map((f: any) => ({ ...f, assetIds: [...f.assetIds], colors: [...f.colors] })),
        revision: qa.orgRevision,
        sessionToken: qa.orgSessionToken,
        requiresUpgrade: false
      }
    }),
    organizationWrite: async (request: any) => {
      qa.writes.push({
        op: 'org-write',
        libraryIdentity: request.libraryIdentity,
        generation: request.generation,
        command: JSON.parse(JSON.stringify(request.command)),
        expectedRevision: request.expectedRevision
      })
      if (qa.onOrgWrite) {
        return qa.onOrgWrite(request)
      }
      const value = qa.applyOrgCommandLocally(request.command)
      return { success: true, value }
    },
    notebookRead: async () => ({
      success: true,
      value: { book: { pages: [], active: null }, revision: 0, sessionToken: 'qa-session', sourceRef: 'preview:qa', requiresUpgrade: false }
    }),
    trashInspect: async (id: string) => {
      qa.trashCalls.push({ op: 'inspect', id })
      return { revision: 'rev:1' }
    },
    trashPrepare: async (req: any) => {
      qa.trashCalls.push({ op: 'prepare', req })
      return { plan: { receipt: 'unexpected-trash' } }
    },
    trashDispatch: async (req: any) => {
      qa.trashCalls.push({ op: 'dispatch', req })
      return { state: 'trash' }
    },
    trashList: async () => []
  },
  retrieval: { coverage: async () => null },
  retrievalModels: { read: async () => ({ entries: [] }) },
  imageTools: { onSaved: listen('tools') },
  assetOcr: {
    onChanged: listen('ocr'),
    read: async () => ({ ok: false, error: 'Synthetic OCR unavailable' }),
    status: async () => ({ ok: false, error: 'Synthetic OCR unavailable' })
  },
  visualAi: {
    onChanged: listen('ai'),
    backends: async () => ({ ok: true, value: [] }),
    results: async () => ({ ok: true, value: [] })
  },
  assetCard: { onChanged: listen('card'), onReturn: listen('return'), updateDraft: async () => ({ ok: true, state: null }) },
  listAssets: async () => qa.rows.map((r: any) => ({ ...r, tags: [...r.tags] })),
  mediaUrl: (url: string) => qa.rows.find((row: any) => url.includes(row.id))?.thumbnail_path || '',
  readSearchAssets: async ({ ids }: { ids: string[] }) => {
    if (qa.rejectReadSearchAssetsForOmitted && ids.some((id) => qa.omitFromReadSearchAssets.has(id))) {
      throw new Error('READ_SEARCH_ASSETS_PARTIAL_FAILURE')
    }
    return projections().filter((row: any) => ids.includes(row.id) && !qa.omitFromReadSearchAssets.has(row.id))
  },
  searchAssetsPage: async (request: any) => {
    let items = projections()
    if (request.folderId) {
      const folder = qa.folders.find((f: any) => f.id === request.folderId)
      const memberSet = new Set(folder?.assetIds ?? [])
      items = items.filter((row: any) => memberSet.has(row.id))
    }
    if (request.query && request.query.trim()) {
      const q = request.query.trim().toLowerCase()
      items = items.filter((row: any) =>
        (row.title + ' ' + row.aiCaption + ' ' + row.fileName + ' ' + row.tags.join(' ')).toLowerCase().includes(q)
      )
    }
    const total = items.length
    let pageItems = items
    let nextCursor: string | null = null
    if (qa.pageSize && !request.query?.trim() && !request.folderId) {
      if (request.cursor === 'page-2') {
        pageItems = items.slice(qa.pageSize)
        nextCursor = null
      } else {
        pageItems = items.slice(0, qa.pageSize)
        nextCursor = items.length > qa.pageSize ? 'page-2' : null
      }
    }
    return {
      matches: pageItems.map((asset: any) => ({ asset, explanation: null })),
      total,
      nextCursor,
      index: { state: 'ready', indexed: qa.rows.length, total: qa.rows.length }
    }
  },
  tagList: async () => ({ success: true, tags: qa.tags.map((t: any) => ({ ...t })) }),
  assetTagListByAsset: async (assetId: string) => {
    const row = qa.rows.find((r: any) => r.id === assetId)
    const relations = (row?.tags ?? []).map((tagName: string) => {
      const tag = qa.tags.find((t: any) => t.name === tagName)
      return {
        id: assetId + '_' + (tag?.id ?? tagName) + '_manual',
        asset_id: assetId,
        tag_id: tag?.id ?? tagName,
        source: 'manual',
        confidence: 1,
        status: 'confirmed',
        created_by: 'user',
        created_at: '2026-09-01T00:00:00.000Z',
        tag_name: tag?.name ?? tagName,
        tag_type: tag?.type ?? 'custom',
        tag_color: ''
      }
    })
    return { success: true, relations }
  },
  assetTagBatchAdd: async (assetIds: string[], tagIds: string[], options?: any) => {
    qa.writes.push({
      op: 'tag-batch-add',
      libraryIdentity: qa.projection.identity,
      generation: qa.projection.generation,
      assetIds: [...assetIds],
      tagIds: [...tagIds],
      options
    })
    if (qa.onTagBatchAdd) {
      return qa.onTagBatchAdd(assetIds, tagIds, options)
    }
    qa.applyTagsLocally('add', assetIds, tagIds)
    return { success: true }
  },
  assetTagBatchRemove: async (assetIds: string[], tagIds: string[]) => {
    qa.writes.push({
      op: 'tag-batch-remove',
      libraryIdentity: qa.projection.identity,
      generation: qa.projection.generation,
      assetIds: [...assetIds],
      tagIds: [...tagIds]
    })
    if (qa.onTagBatchRemove) {
      return qa.onTagBatchRemove(assetIds, tagIds)
    }
    qa.applyTagsLocally('remove', assetIds, tagIds)
    return { success: true }
  },
  assetTagAdd: async (assetId: string, tagId: string, options?: any) => {
    qa.writes.push({
      op: 'tag-add',
      libraryIdentity: qa.projection.identity,
      generation: qa.projection.generation,
      assetIds: [assetId],
      tagIds: [tagId],
      options
    })
    if (qa.onTagAdd) {
      return qa.onTagAdd(assetId, tagId, options)
    }
    qa.applyTagsLocally('add', [assetId], [tagId])
    return { success: true }
  },
  assetTagRemove: async (assetId: string, tagId: string) => {
    qa.writes.push({
      op: 'tag-remove',
      libraryIdentity: qa.projection.identity,
      generation: qa.projection.generation,
      assetIds: [assetId],
      tagIds: [tagId]
    })
    if (qa.onTagRemove) {
      return qa.onTagRemove(assetId, tagId)
    }
    qa.applyTagsLocally('remove', [assetId], [tagId])
    return { success: true }
  },
  onAiTaskSynced: () => () => {},
  settingsLoad: async () => settings,
  aiModelList: async () => [],
  llamaRuntimeListLocalModels: async () => [],
  assetsGetCustomCategory: async () => ({ success: false }),
  aiRoutingPreview: async () => ({ success: false }),
  updateAssetCaption: async () => ({ success: true }),
  resetAssetCaptionEdited: async () => ({ success: true }),
  assetsSaveCustomCategory: async () => ({ success: true }),
  showItemInFolder: () => {}
}

const { useAssetStore } = await import(${JSON.stringify(`/@fs/${repoRoot}/src/renderer/stores/asset.store.ts`)})
const { default: Library } = await import(${JSON.stringify(routePath)})
const { default: AppShell } = await import(${JSON.stringify(`/@fs/${repoRoot}/src/renderer/components/layout/AppShell.tsx`)})
const { useLibraryViewStore } = await import(${JSON.stringify(`/@fs/${repoRoot}/src/renderer/stores/library-view.store.ts`)})
;(window as any).__bulkQA = { store: useAssetStore, view: useLibraryViewStore, qa }

createRoot(document.getElementById('root')!).render(
  React.createElement(
    MemoryRouter,
    { initialEntries: ['/library'] },
    React.createElement(
      Routes,
      null,
      React.createElement(
        Route,
        { element: React.createElement(AppShell) },
        React.createElement(Route, { path: '/library', element: React.createElement(Library) })
      )
    )
  )
)
`
}

export async function withBulkLibraryRoute(
  exercise: (page: Page) => Promise<void>,
  fixture: BulkLibraryFixture = {}
) {
  const repoRoot = process.cwd()
  const tempRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dam-bulk-review-route-')))
  await fs.writeFile(
    path.join(tempRoot, 'index.html'),
    '<!doctype html><html lang="zh-CN" class="app-design"><body><div id="root" style="height:100vh"></div><script type="module" src="/entry.tsx"></script></body></html>'
  )
  await fs.writeFile(path.join(tempRoot, 'entry.tsx'), createBulkRouteEntry(repoRoot, fixture))
  await fs.symlink(
    path.join(repoRoot, 'node_modules'),
    path.join(tempRoot, 'node_modules'),
    process.platform === 'win32' ? 'junction' : 'dir'
  )

  const require = createRequire(path.join(repoRoot, 'package.json'))
  const vitePackage = require.resolve('vite/package.json')
  const { createServer } = await import(pathToFileURL(path.join(path.dirname(vitePackage), 'dist/node/index.js')).href)
  const server = await createServer({
    configFile: false,
    root: tempRoot,
    cacheDir: path.join(tempRoot, 'vite-cache'),
    logLevel: 'error',
    resolve: { dedupe: ['react', 'react-dom'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [tempRoot, repoRoot] } }
  })
  await server.listen()
  const address = server.httpServer.address()
  assert.ok(address && typeof address !== 'string')
  const url = `http://127.0.0.1:${address.port}`
  let browser: Browser | undefined
  const pageErrors: string[] = []
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] })
    const context = await browser.newContext({ viewport: { width: 1280, height: 960 } })
    await context.route('**/*', (route) => {
      const requestUrl = new URL(route.request().url())
      if (requestUrl.origin === url) return route.continue()
      if (requestUrl.hostname === 'fixture.invalid') {
        return route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#94a3b8"/></svg>'
        })
      }
      return route.abort()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(5000)
    page.on('pageerror', (error) => pageErrors.push(error.message))
    const response = await page.goto(url)
    assert.ok(response?.ok(), `Vite harness index did not load: ${response?.status()}`)
    // The first page of a run also compiles the app, which may take longer than any step the test itself times.
    await page.locator('#root > *').first().waitFor({ state: 'attached', timeout: 30000 })

    await exercise(page)
    assert.deepEqual(pageErrors, [], `Real Library route emitted uncaught page errors: ${pageErrors.join(' | ')}`)
    await context.close()
  } finally {
    await browser?.close().catch(() => undefined)
    await server.close()
    await fs.rm(tempRoot, { recursive: true, force: true })
  }
}
