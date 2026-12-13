// Real Library route + AssetComparison + WorkSetModal + workspace-drafts regression
// using synthetic client boundaries and the real validateWorkWrite contract.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { chromium, type Browser, type Page } from 'playwright'

function createEntry(repoRoot: string): string {
  const contractPath = `/@fs/${repoRoot}/src/shared/contracts/work-set.contract.ts`
  const routePath = `/@fs/${repoRoot}/src/renderer/routes/Library.tsx`
  const shellPath = `/@fs/${repoRoot}/src/renderer/components/layout/AppShell.tsx`
  const storePath = `/@fs/${repoRoot}/src/renderer/stores/asset.store.ts`
  const draftsPath = `/@fs/${repoRoot}/src/renderer/workspace-drafts.ts`

  return `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import '/@fs/${repoRoot}/src/renderer/styles/globals.css'
import '/@fs/${repoRoot}/src/renderer/components/gallery/tokens.css'
import '/@fs/${repoRoot}/src/renderer/styles/app-design.css'

const clone = <T,>(v: T): T => structuredClone(v)

const rows = [
  {
    id: 'poster-june', revision: 'r1', title: 'Tidal June', file_name: 'Tidal-June.png',
    file_path: '/media/active/poster-june.svg', thumbnail_path: '/media/active/poster-june.svg',
    source_site_id: 'fixture', source_site_name: 'Fixture', source_page_url: 'https://fixture.invalid/june',
    original_url: 'https://fixture.invalid/june.svg', width: 768, height: 1080, file_size: 100,
    file_type: 'png', dominant_color: '#143043', ai_caption: '潮汐 六月版',
    ai_caption_is_user_edited: 1, ai_analysis_json: '', tags: [], created_at: '2026-09-08T00:00:00.000Z'
  },
  {
    id: 'poster-july', revision: 'r1', title: 'Tidal July', file_name: 'Tidal-July.png',
    file_path: '/media/active/poster-july.svg', thumbnail_path: '/media/active/poster-july.svg',
    source_site_id: 'fixture', source_site_name: 'Fixture', source_page_url: 'https://fixture.invalid/july',
    original_url: 'https://fixture.invalid/july.svg', width: 768, height: 1080, file_size: 100,
    file_type: 'png', dominant_color: '#143043', ai_caption: '潮汐 七月版',
    ai_caption_is_user_edited: 1, ai_analysis_json: '', tags: [], created_at: '2026-09-07T00:00:00.000Z'
  },
  {
    id: 'poster-proof', revision: 'r1', title: 'Proof July', file_name: 'Proof-July.png',
    file_path: '/media/active/poster-proof.svg', thumbnail_path: '/media/active/poster-proof.svg',
    source_site_id: 'fixture', source_site_name: 'Fixture', source_page_url: 'https://fixture.invalid/proof',
    original_url: 'https://fixture.invalid/proof.svg', width: 768, height: 1080, file_size: 100,
    file_type: 'png', dominant_color: '#348c99', ai_caption: '校样 七月版',
    ai_caption_is_user_edited: 1, ai_analysis_json: '', tags: [], created_at: '2026-09-06T00:00:00.000Z'
  },
  {
    id: 'poster-extra', revision: 'r1', title: 'Extra Ref', file_name: 'Extra.png',
    file_path: '/media/active/poster-extra.svg', thumbnail_path: '/media/active/poster-extra.svg',
    source_site_id: 'fixture', source_site_name: 'Fixture', source_page_url: 'https://fixture.invalid/extra',
    original_url: 'https://fixture.invalid/extra.svg', width: 768, height: 1080, file_size: 100,
    file_type: 'png', dominant_color: '#ff654e', ai_caption: '补充参考',
    ai_caption_is_user_edited: 1, ai_analysis_json: '', tags: [], created_at: '2026-09-05T00:00:00.000Z'
  }
]

const backendRevisions = new Map<string, string>(rows.map(r => [r.id, r.revision]))
let workSets = [
  { id: 'work-set:existing', name: 'Existing Studio', assetIds: ['poster-june'], columns: 2, revision: 1, unavailableIds: [] as string[], layout: null },
  { id: 'work-set:recovery', name: 'Recovery Studio', assetIds: ['poster-june'], columns: 2, revision: 1, unavailableIds: [] as string[], layout: null }
]
const drafts = new Map<string, any>()
let draftSeq = 0
const draftKey = (s: any) => JSON.stringify([s.libraryIdentity, s.generation, s.kind, s.entityId])
const writes: Array<{ request: any; outcome: any }> = []
const subscribers = new Map<string, Set<(value: any) => unknown>>()
const listeners: Record<string, (value: any) => Promise<unknown>> = {}
const listen = (name: string) => (callback: (value: any) => unknown) => {
  const group = subscribers.get(name) ?? new Set()
  subscribers.set(name, group)
  group.add(callback)
  listeners[name] = (value: any) => Promise.all([...group].map(cb => cb(value)))
  return () => { group.delete(callback) }
}

const projections = () => rows.map(r => ({
  id: r.id, revision: r.revision, title: r.title, fileName: r.file_name, fileType: r.file_type,
  width: r.width, height: r.height, fileSize: r.file_size, thumbnailRef: r.id, createdAt: r.created_at,
  aiCaption: r.ai_caption, aiCaptionIsUserEdited: Boolean(r.ai_caption_is_user_edited), tags: r.tags,
  tagAliases: [], sourceSiteId: r.source_site_id
}))

const catalog = () => ({ sets: clone(workSets), sessionToken: 'test-session', requiresUpgrade: false })

const settings = {
  selectedPromptModelId: '', promptReverseTemplates: [], aiBackends: [],
  promptReverseSettings: {
    backendMode: 'llama-openai', selectedExternalModel: '', selectedExternalBackendId: '',
    maxNewTokens: 256, maxImageSize: 1024, temperature: 0.6, topP: 0.9
  }
}

let validateWorkWriteRef: ((v: unknown) => any) | undefined
;(window as any).damClient = {
  connectionState: () => ({ connected: true, reconciling: false }),
  onConnectionChanged: listen('connection'),
  onWorkspaceChanged: listen('workspace'),
  onSettingsChanged: listen('settings'),
  onNavigate: listen('navigate'),
  onDraftsChanged: listen('drafts'),
  onReconcile: () => () => {},
  transitions: { ready: async () => {}, pending: async () => null, onReview: () => () => {}, onState: () => () => {}, onFlush: () => () => {} },
  drafts: {
    list: async () => clone([...drafts.values()]),
    put: async (input: any) => {
      const record = { ...clone(input), id: 'draft:' + (++draftSeq), revision: draftSeq, updatedAt: Date.now(), clientKind: 'browser', owned: true, activeElsewhere: false }
      drafts.set(draftKey(input), record)
      return clone(record)
    },
    remove: async (input: any) => { drafts.delete(draftKey(input)) }
  },
  library: {
    organizationRead: async () => ({ success: true, value: { folders: [], revision: 0, sessionToken: 'fixture-session', requiresUpgrade: false } }),
    inspect: () => Promise.resolve({ state: 'ready', identity: 'qa-library', generation: 'qa-generation' }),
    close: async () => ({ success: true }),
    notebookRead: async () => ({ success: true, value: { book: { pages: [], active: null }, revision: 0, sessionToken: 'qa-session', sourceRef: 'preview:qa', requiresUpgrade: false } })
  },
  workSets: {
    onChanged: listen('workSets'),
    onLocate: listen('locate'),
    read: async () => ({ success: true, value: catalog() }),
    write: async (raw: any) => {
      let parsed: any
      try {
        parsed = validateWorkWriteRef!(raw)
      } catch (err) {
        const outcome = { success: false, error: err instanceof Error ? err.message : 'WORK_SET_INPUT_INVALID', code: 'WORK_SET_INPUT_INVALID' }
        writes.push({ request: clone(raw), outcome })
        return outcome
      }
      const cmd = parsed.command
      const previous = cmd.kind === 'create' ? undefined : workSets.find(s => s.id === cmd.id)
      if (cmd.kind !== 'create' && (!previous || previous.revision !== cmd.expectedRevision)) {
        const outcome = { success: false, error: '工作集已变化，请保留草稿并重新读取。', code: 'work-set-conflict' }
        writes.push({ request: clone(parsed), outcome })
        return outcome
      }
      if (cmd.kind !== 'delete') {
        const expected = new Map<string, string>((parsed.expectedSources ?? []).map((s: any) => [s.assetId, s.revision]))
        for (const id of cmd.value.assetIds) {
          const actualRev = backendRevisions.get(id)
          if (expected.has(id) && expected.get(id) !== actualRev) {
            const outcome = { success: false, error: '比较的素材不可用或来源版本已变化，请重新核对后再加入。', code: 'work-set-conflict' }
            writes.push({ request: clone(parsed), outcome })
            return outcome
          }
          if (!actualRev) {
            const outcome = { success: false, error: '部分素材不可用，请刷新选择。', code: 'library-operation-failed' }
            writes.push({ request: clone(parsed), outcome })
            return outcome
          }
        }
      }
      if (cmd.kind === 'create') {
        workSets.push({ id: 'work-set:created-' + workSets.length, ...clone(cmd.value), revision: 1, unavailableIds: [], layout: null })
      } else if (cmd.kind === 'save') {
        previous!.name = cmd.value.name
        previous!.assetIds = [...cmd.value.assetIds]
        previous!.columns = cmd.value.columns
        previous!.revision += 1
      } else if (cmd.kind === 'delete') {
        workSets = workSets.filter(s => s.id !== cmd.id)
      }
      const value = catalog()
      const outcome = { success: true, value }
      writes.push({ request: clone(parsed), outcome })
      void listeners.workSets?.(null)
      return outcome
    }
  },
  retrieval: { coverage: async () => null },
  retrievalModels: { read: async () => ({ entries: [] }) },
  imageTools: { onSaved: listen('tools') },
  assetOcr: { onChanged: listen('ocr'), read: async () => ({ ok: false, error: 'unavailable' }), status: async () => ({ ok: false, error: 'unavailable' }) },
  visualAi: { onChanged: listen('ai'), backends: async () => ({ ok: true, value: [] }), results: async () => ({ ok: true, value: [] }) },
  assetCard: { onChanged: listen('card'), onReturn: listen('return'), updateDraft: async () => ({ ok: true, state: null }) },
  listAssets: async () => clone(rows),
  mediaUrl: (url: string) => rows.find(row => url.includes(row.id))?.thumbnail_path || '',
  readSearchAssets: async ({ ids }: any) => projections().filter(row => ids.includes(row.id)),
  searchAssetsPage: async (request: any) => {
    const matches = projections()
      .filter(row => (row.title + ' ' + row.aiCaption).toLowerCase().includes((request.query || '').toLowerCase()))
      .map(asset => ({ asset, explanation: null }))
    return { matches, total: matches.length, nextCursor: null, index: { state: 'ready', indexed: rows.length, total: rows.length } }
  },
  tagList: async () => ({ success: true, tags: [] }),
  assetTagListByAsset: async () => ({ success: true, relations: [] }),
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

const { validateWorkWrite } = await import(${JSON.stringify(contractPath)})
validateWorkWriteRef = validateWorkWrite
const { flushWorkspaceDrafts } = await import(${JSON.stringify(draftsPath)})
const { useAssetStore } = await import(${JSON.stringify(storePath)})
const { default: Library } = await import(${JSON.stringify(routePath)})
const { default: AppShell } = await import(${JSON.stringify(shellPath)})

;(window as any).__workSetQA = {
  flushDrafts: () => flushWorkspaceDrafts(),
  inspect: () => clone({
    workSets,
    writes,
    drafts: [...drafts.values()],
    backendRevisions: Object.fromEntries(backendRevisions)
  }),
  clearWrites: () => { writes.length = 0 },
  bumpRemoteWorkSet: (id: string, patch: { name?: string; assetIds?: string[] }, notify = true) => {
    const target = workSets.find(s => s.id === id)
    if (!target) throw Error('Unknown work set ' + id)
    if (patch.name !== undefined) target.name = patch.name
    if (patch.assetIds !== undefined) target.assetIds = [...patch.assetIds]
    target.revision += 1
    return notify ? listeners.workSets?.(null) : Promise.resolve()
  },
  setBackendAssetRevision: (assetId: string, revision: string, syncStore = false) => {
    backendRevisions.set(assetId, revision)
    if (syncStore) {
      const row = rows.find(r => r.id === assetId)
      if (row) row.revision = revision
      useAssetStore.setState({
        assets: useAssetStore.getState().assets.map((a: any) => a.id === assetId ? { ...a, revision } : a)
      })
    }
  }
}

createRoot(document.getElementById('root')!).render(
  React.createElement(MemoryRouter, { initialEntries: ['/library'] },
    React.createElement(Routes, null,
      React.createElement(Route, { element: React.createElement(AppShell) },
        React.createElement(Route, { path: '/library', element: React.createElement(Library) })
      )
    )
  )
)
`
}

async function openHarnessPage(browser: Browser, url: string) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const pageErrors: string[] = []
  await context.route('**/*', (route) => {
    const requestUrl = new URL(route.request().url())
    if (requestUrl.origin === url) {
      if (requestUrl.pathname.startsWith('/media/active/')) {
        return route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="768" height="1080"><rect width="768" height="1080" fill="#f7f1df"/></svg>'
        })
      }
      return route.continue()
    }
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(6000)
  page.on('pageerror', (err) => pageErrors.push(err.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') pageErrors.push(`console: ${msg.text()}`)
  })
  const response = await page.goto(url)
  assert.ok(response?.ok(), `Vite harness index failed: ${response?.status()}`)
  await page.locator('#asset-card-select-poster-july').waitFor()
  return { context, page, pageErrors }
}

async function compareAndAddToExistingSet(page: Page, targetId: string) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.locator('#asset-card-select-poster-july').press('Space')
  await page.locator('#asset-card-select-poster-proof').press('Space')
  await button('比较已选素材').click()
  const compareDialog = page.getByRole('dialog', { name: '比较已选素材', exact: true })
  await compareDialog.waitFor()
  await button('按选择顺序加入工作集').click()
  const workSetDialog = page.getByRole('dialog', { name: '加入工作集', exact: true })
  await workSetDialog.waitFor()
  await workSetDialog.getByRole('combobox', { name: '目标工作集', exact: true }).selectOption(targetId)
  const switchAlert = page.getByRole('alertdialog', { name: '切换工作集', exact: true })
  await switchAlert.waitFor()
  await switchAlert.getByRole('button', { name: '放弃草稿并切换', exact: true }).click()
  await switchAlert.waitFor({ state: 'detached' })
  return workSetDialog
}

async function assertSourceR2RejectedOrFrozen(
  page: Page,
  dialog: ReturnType<Page['getByRole']>,
  setId: string,
  expectedRevision: number,
  label: string
) {
  const inspect = () => page.evaluate(() => (window as any).__workSetQA.inspect())
  const saveBtn = dialog.getByRole('button', { name: '保存工作集', exact: true })
  const disabled = await saveBtn.isDisabled()
  if (!disabled) {
    await saveBtn.click()
    await page.waitForTimeout(150)
  }
  const state = await inspect()
  const saved = state.workSets.find((s: any) => s.id === setId)
  assert.equal(
    saved.assetIds.includes('poster-july'),
    false,
    `${label}: approving the work-set baseline must NOT approve replacing poster-july from r1 to r2 (saved=${JSON.stringify(saved)})`
  )
  assert.equal(saved.revision, expectedRevision, `${label}: rejected write must not advance work-set revision`)
  assert.equal(await dialog.isVisible(), true, `${label}: modal must stay open after source-revision conflict/rejection`)

  const postAdoptSaves = state.writes.filter(
    (w: any) => w.request.command?.kind === 'save' && w.request.command.id === setId && w.request.command.expectedRevision === expectedRevision
  )
  if (postAdoptSaves.length > 0) {
    const last = postAdoptSaves.at(-1)
    const frozenJuly = last.request.expectedSources?.find((s: any) => s.assetId === 'poster-july')
    assert.deepEqual(
      frozenJuly,
      { assetId: 'poster-july', revision: 'r1' },
      `${label}: save request after adopting work-set baseline must still freeze poster-july at r1 (got expectedSources=${JSON.stringify(last.request.expectedSources)})`
    )
    assert.equal(last.outcome.success, false, `${label}: backend must reject stale expectedSources r1 when actual revision is r2`)
    await dialog.getByRole('alert').waitFor()
  } else {
    const hasAlertOrStatus = (await dialog.getByRole('alert').count()) > 0 || disabled
    assert.equal(hasAlertOrStatus, true, `${label}: explicit UI rejection must surface an alert or block submission`)
  }
}

async function removeMemberByTitle(dialog: ReturnType<Page['getByRole']>, title: string) {
  const row = dialog.locator('.work-set-members > div', { hasText: title })
  assert.equal(await row.count(), 1, `Expected member row for ${title}`)
  await row.locator('button[aria-label^="移除参考"]').click()
}

async function run() {
  const repoRoot = process.cwd()
  const tempRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dam-workset-source-guard-')))
  await fs.writeFile(
    path.join(tempRoot, 'index.html'),
    '<!doctype html><html lang="zh-CN" class="app-design"><body><div id="root" style="height:100vh"></div><script type="module" src="/entry.tsx"></script></body></html>'
  )
  await fs.writeFile(path.join(tempRoot, 'entry.tsx'), createEntry(repoRoot))
  await fs.symlink(path.join(repoRoot, 'node_modules'), path.join(tempRoot, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')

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
  const failures: string[] = []
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] })

    // =========================================================================
    // Scenario 1: Compare -> Add to existing work set -> work-set CAS conflict
    // (save fails -> refresh -> review & adopt current work set baseline) while
    // backend source revision changed r1 -> r2 -> save MUST still freeze r1 or
    // reject; removing changed member poster-july allows saving poster-proof@r1.
    // =========================================================================
    {
      const { context, page, pageErrors } = await openHarnessPage(browser, url)
      try {
        const inspect = () => page.evaluate(() => (window as any).__workSetQA.inspect())
        const dialog = await compareAndAddToExistingSet(page, 'work-set:existing')
        await page.evaluate(async () => {
          const qa = (window as any).__workSetQA
          qa.clearWrites()
          await qa.bumpRemoteWorkSet('work-set:existing', {
            name: 'Existing Studio (Remote)',
            assetIds: ['poster-june', 'poster-extra']
          }, false)
          qa.setBackendAssetRevision('poster-july', 'r2', false)
        })

        // First save hits work-set CAS conflict at expectedRevision=1; refresh loads rev 2.
        await dialog.getByRole('button', { name: '保存工作集', exact: true }).click()
        await dialog.getByRole('alert').getByText('工作集已变化，请保留草稿并重新读取。', { exact: true }).waitFor()
        await dialog.getByRole('button', { name: '刷新已保存工作集', exact: true }).click()
        await dialog.getByText('工作集已在另一界面变化。当前输入及原保存基准保留。', { exact: true }).waitFor()
        await dialog.getByText('核对当前已保存的工作集', { exact: true }).click()
        await dialog.getByText('Existing Studio (Remote) · 2 份参考', { exact: true }).waitFor()
        await dialog.getByRole('button', { name: '核对后采用当前工作集为基准', exact: true }).click()

        await assertSourceR2RejectedOrFrozen(page, dialog, 'work-set:existing', 2, 'Scenario 1 (baseline adoption)')

        // Deleted member does not need verification; remaining compared member still freezes r1.
        await removeMemberByTitle(dialog, 'Tidal July')
        await dialog.getByRole('button', { name: '保存工作集', exact: true }).click()
        await dialog.waitFor({ state: 'detached' })

        const afterRemoval = await inspect()
        const savedSet = afterRemoval.workSets.find((s: any) => s.id === 'work-set:existing')
        assert.equal(savedSet.revision, 3, 'Scenario 1: save succeeds once changed member is removed')
        assert.deepEqual(savedSet.assetIds, ['poster-june', 'poster-proof'])
        const winningWrite = afterRemoval.writes.at(-1)
        assert.equal(winningWrite.outcome.success, true)
        assert.equal(
          (winningWrite.request.expectedSources ?? []).some((s: any) => s.assetId === 'poster-july'),
          false,
          'Scenario 1: deleted member must not be sent in expectedSources'
        )
        assert.deepEqual(
          winningWrite.request.expectedSources,
          [{ assetId: 'poster-proof', revision: 'r1' }],
          'Scenario 1: remaining compared member must still freeze r1'
        )
        assert.deepEqual(pageErrors, [], 'Scenario 1 emitted page errors')
      } catch (error) {
        failures.push(`Scenario 1: ${error instanceof Error ? error.message : String(error)}`)
      } finally {
        await context.close()
      }
    }

    // =========================================================================
    // Scenario 2: Compare -> Add to existing set -> close X to preserve draft ->
    // work-set CAS conflict + source r1 -> r2 (backend & store) -> reopen draft
    // from Work mode -> adopt current work set baseline -> close X & reopen
    // again -> save MUST still freeze r1 or explicitly reject; removing changed
    // member saves cleanly without validating removed member.
    // =========================================================================
    {
      const { context, page, pageErrors } = await openHarnessPage(browser, url)
      try {
        const inspect = () => page.evaluate(() => (window as any).__workSetQA.inspect())
        const flushDrafts = () => page.evaluate(() => (window as any).__workSetQA.flushDrafts())
        const button = (name: string) => page.getByRole('button', { name, exact: true })

        const dialog = await compareAndAddToExistingSet(page, 'work-set:recovery')
        await dialog.getByRole('button', { name: '关闭并保留工作集草稿', exact: true }).click()
        await dialog.waitFor({ state: 'detached' })
        await flushDrafts()

        await page.evaluate(async () => {
          const qa = (window as any).__workSetQA
          qa.clearWrites()
          await qa.bumpRemoteWorkSet('work-set:recovery', {
            name: 'Recovery Studio (Remote)',
            assetIds: ['poster-june', 'poster-extra']
          }, true)
          qa.setBackendAssetRevision('poster-july', 'r2', true)
        })

        // Reopen recovered draft from Work mode.
        await button('工作模式').click()
        await button('编辑工作集 Recovery Studio (Remote)').click()
        const recoveredDialog = page.getByRole('dialog', { name: '编辑工作集', exact: true })
        await recoveredDialog.waitFor()
        await recoveredDialog.getByText('工作集已在另一界面变化。当前输入及原保存基准保留。', { exact: true }).waitFor()
        await recoveredDialog.getByText('核对当前已保存的工作集', { exact: true }).click()
        await recoveredDialog.getByRole('button', { name: '核对后采用当前工作集为基准', exact: true }).click()

        await assertSourceR2RejectedOrFrozen(page, recoveredDialog, 'work-set:recovery', 2, 'Scenario 2a (recovered draft after baseline adoption)')

        // Close with X again after adopting baseline, then reopen from Work mode to verify
        // draft recovery still preserves source revision protection.
        await recoveredDialog.getByRole('button', { name: '关闭并保留工作集草稿', exact: true }).click()
        await recoveredDialog.waitFor({ state: 'detached' })
        await flushDrafts()

        await button('编辑工作集 Recovery Studio (Remote)').click()
        const reopenedDialog = page.getByRole('dialog', { name: '编辑工作集', exact: true })
        await reopenedDialog.waitFor()

        await assertSourceR2RejectedOrFrozen(page, reopenedDialog, 'work-set:recovery', 2, 'Scenario 2b (reopened draft after baseline adoption)')

        // Removing the changed member poster-july allows saving the remaining member poster-proof@r1.
        await removeMemberByTitle(reopenedDialog, 'Tidal July')
        await reopenedDialog.getByRole('button', { name: '保存工作集', exact: true }).click()
        await reopenedDialog.waitFor({ state: 'detached' })

        const afterRemoval = await inspect()
        const savedSet = afterRemoval.workSets.find((s: any) => s.id === 'work-set:recovery')
        assert.equal(savedSet.revision, 3, 'Scenario 2: save succeeds after removing changed member')
        assert.deepEqual(savedSet.assetIds, ['poster-june', 'poster-proof'])
        const winningWrite = afterRemoval.writes.at(-1)
        assert.equal(winningWrite.outcome.success, true)
        assert.equal(
          (winningWrite.request.expectedSources ?? []).some((s: any) => s.assetId === 'poster-july'),
          false,
          'Scenario 2: deleted member must not require verification'
        )
        assert.deepEqual(
          winningWrite.request.expectedSources,
          [{ assetId: 'poster-proof', revision: 'r1' }],
          'Scenario 2: remaining compared member stays frozen at r1'
        )
        assert.deepEqual(pageErrors, [], 'Scenario 2 emitted page errors')
      } catch (error) {
        failures.push(`Scenario 2: ${error instanceof Error ? error.message : String(error)}`)
      } finally {
        await context.close()
      }
    }

    assert.deepEqual(failures, [], `WorkSet source-revision guard failures:\n${failures.join('\n\n')}`)
    console.log('PASS work-set-source-revision-conflict: baseline adoption and draft recovery preserve expectedSources, reject r1->r2 replacement, and skip verification for deleted members')
  } finally {
    await browser?.close().catch(() => undefined)
    await server.close()
    await fs.rm(tempRoot, { recursive: true, force: true })
  }
}

await run()
